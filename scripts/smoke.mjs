import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
for (const line of fs.readFileSync(path.join(root, '.env.local'), 'utf8').split(/\r?\n/)) {
  const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
  if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2];
}

const BASE = process.env.SMOKE_BASE || 'http://127.0.0.1:3457';
const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
async function issueCapToken() {
  const id = crypto.randomBytes(8).toString('hex');
  const secret = crypto.randomBytes(15).toString('hex');
  const tokenKey = `${id}:${sha256(secret)}`;
  await db.query(
    `INSERT INTO cap_tokens (token_key, expires_at) VALUES ($1, now() + interval '10 minutes')`,
    [tokenKey]
  );
  return `${id}:${secret}`;
}
function cookieFrom(res, name) {
  const all = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
  const c = all.find((x) => x.startsWith(name + '='));
  return c ? c.split(';')[0] : '';
}
let pass = 0;
let failed = 0;
function check(name, cond, extra = '') {
  if (cond) {
    pass++;
    console.log('PASS', name);
  } else {
    failed++;
    console.log('FAIL', name, extra);
  }
}

async function api(p, { method = 'GET', body, cookie, headers = {} } = {}) {
  let payload = body;
  if (body !== undefined && typeof body === 'object' && !Array.isArray(body)) {
    const { __skipCap, ...rest } = body;
    payload = { hp: '', elapsedMs: 1500, ...rest };
    const needsCap = method === 'POST' && (/^\/api\/topics$/.test(p) || /^\/api\/topics\/\d+\/replies$/.test(p) || /^\/api\/auth\/register$/.test(p));
    if (needsCap && payload.capToken === undefined && !__skipCap) {
      payload = { ...payload, capToken: await issueCapToken() };
    }
  }
  const res = await fetch(BASE + p, {
    method,
    headers: {
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(cookie ? { Cookie: cookie } : {}),
      ...headers,
    },
    body: body !== undefined ? JSON.stringify(payload) : undefined,
    redirect: 'manual',
  });
  const ct = res.headers.get('content-type') || '';
  const data = ct.includes('application/json') ? await res.json().catch(() => null) : null;
  return { status: res.status, data, res };
}

async function page(p, cookie) {
  const res = await fetch(BASE + p, { headers: cookie ? { Cookie: cookie } : {} });
  return { status: res.status, text: await res.text() };
}


// TOTP helpers (mirror src/lib/totp.ts) — only used when ADMIN_TOTP_SECRET is configured
const TOTP_B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
function totpDecode(input) {
  const clean = input.toUpperCase().replace(/[\s-]/g, '').replace(/=+$/, '');
  let bits = 0, value = 0; const out = [];
  for (const ch of clean) {
    value = (value << 5) | TOTP_B32.indexOf(ch); bits += 5;
    if (bits >= 8) { out.push((value >>> (bits - 8)) & 0xff); bits -= 8; }
  }
  return Buffer.from(out);
}
function totpAt(secret, step) {
  const msg = Buffer.alloc(8); msg.writeBigUInt64BE(BigInt(step));
  const h = crypto.createHmac('sha1', secret).update(msg).digest();
  const o = h[h.length - 1] & 0x0f;
  const bin = ((h[o] & 0x7f) << 24) | ((h[o + 1] & 0xff) << 16) | ((h[o + 2] & 0xff) << 8) | (h[o + 3] & 0xff);
  return String(bin % 1000000).padStart(6, '0');
}

let lastAdminTotpStep = -1;
async function adminLogin(password, secretRaw = process.env.ADMIN_TOTP_SECRET) {
  const mk = async (extra = {}) => {
    const body = { password, ...extra };
    if (secretRaw) {
      const cur = Math.floor(Date.now() / 30000);
      if (cur <= lastAdminTotpStep) await new Promise((res) => setTimeout(res, (lastAdminTotpStep + 1) * 30000 - Date.now() + 1500));
      lastAdminTotpStep = Math.floor(Date.now() / 30000);
      body.code = totpAt(totpDecode(secretRaw), lastAdminTotpStep);
    }
    return api('/api/admin/login', { method: 'POST', body });
  };
  let r = await mk();
  if (secretRaw && r.status === 401 && r.data?.needTotp) {
    await new Promise((res) => setTimeout(res, 30000 - (Date.now() % 30000) + 1500));
    r = await mk();
  }
  return r;
}

const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();

try {
  await db.query('DELETE FROM rate_limits');
  const cat = (await db.query("SELECT id FROM categories WHERE slug = 'general'")).rows[0];

  // 1. health & pages
  let r = await api('/api/health');
  check('health 200 db up', r.status === 200 && r.data?.ok === true && r.data?.db === 'up');
  let h = await page('/');
  check('home 200 with boards', h.status === 200 && h.text.includes('综合') && h.text.includes('技术'));
  check('new page 200', (await page('/new')).status === 200);
  check('admin page 200 login form', (await page('/admin')).text.includes('管理口令'));

  // 2. cross-origin & bot signals
  r = await api('/api/topics', {
    method: 'POST',
    body: { categoryId: cat.id, authorName: '甲', title: '正常标题', body: 'x' },
    headers: { Origin: 'https://evil.example' },
  });
  check('cross-origin rejected 403', r.status === 403 && r.data?.error === '请求来源不合法', JSON.stringify(r.data));

  r = await api('/api/topics', {
    method: 'POST',
    body: { categoryId: cat.id, authorName: '甲', title: '正常标题', body: 'x', hp: 'http://spam.example' },
    headers: { 'x-forwarded-for': '198.51.100.11' },
  });
  check('honeypot rejected 400', r.status === 400, JSON.stringify(r.data));
  r = await api('/api/topics', {
    method: 'POST',
    body: { categoryId: cat.id, authorName: '甲', title: '正常标题', body: 'x', elapsedMs: 100 },
    headers: { 'x-forwarded-for': '198.51.100.12' },
  });
  check('too-fast submit rejected 400', r.status === 400, JSON.stringify(r.data));

  // 3. validation (distinct IPs so they do not consume default bucket)
  const bad = async (label, over, ip) => {
    const res = await api('/api/topics', {
      method: 'POST',
      body: { categoryId: cat.id, authorName: '甲', title: '正常标题', body: 'x', ...over },
      headers: { 'x-forwarded-for': ip },
    });
    check(label, res.status === 400, JSON.stringify(res.data));
  };
  await bad('short title rejected 400', { title: 'a' }, '198.51.100.1');
  await bad('empty username rejected 400', { authorName: '' }, '198.51.100.2');
  await bad('bad category rejected 400', { categoryId: 999999 }, '198.51.100.3');
  await bad('reserved username 管理员 rejected', { authorName: '管理员' }, '198.51.100.4');
  await bad('reserved username admin rejected', { authorName: 'admin' }, '198.51.100.5');
  await bad('reserved username 版主小王 rejected', { authorName: '版主小王' }, '198.51.100.6');

  // 4. create topic
  r = await api('/api/topics', {
    method: 'POST',
    body: { categoryId: cat.id, authorName: '测试员甲', title: '冒烟测试帖A', body: '第一行\n第二行 <b>粗体不解析</b>' },
  });
  check('create topic 201', r.status === 201 && r.data?.ok && r.data?.id && r.data?.editToken, JSON.stringify(r.data));
  const topicA = r.data.id;
  const tokenA = r.data.editToken;

  // 4b. cooldown right after creating
  r = await api('/api/topics', {
    method: 'POST',
    body: { categoryId: cat.id, authorName: '测试员甲', title: '冷却测试帖', body: 'x' },
  });
  check('cooldown blocks immediate second post 429', r.status === 429 && String(r.data?.error).includes('太快'), JSON.stringify(r.data));
  await db.query("DELETE FROM rate_limits WHERE key LIKE 'cd:topic:%'");

  let p = await page(`/t/${topicA}`);
  check('topic page 200 renders', p.status === 200 && p.text.includes('冒烟测试帖A') && p.text.includes('测试员甲'));
  check('html escaped in body', p.text.includes('&lt;b&gt;粗体不解析&lt;/b&gt;') && !p.text.includes('<b>粗体不解析</b>'));

  // 5. reply
  r = await api(`/api/topics/${topicA}/replies`, {
    method: 'POST',
    body: { authorName: '测试员乙', body: '这是第一条回复' },
  });
  check('create reply 201 count=1', r.status === 201 && r.data?.ok && r.data?.replyCount === 1, JSON.stringify(r.data));
  const reply1 = r.data.id;
  const reply1Token = r.data.editToken;
  p = await page(`/t/${topicA}`);
  check('reply shown on topic page', p.text.includes('这是第一条回复') && p.text.includes('测试员乙'));

  // 6. author edit/delete permissions
  r = await api(`/api/topics/${topicA}`, { method: 'PATCH', body: { editToken: 'wrong', title: '改坏标题', body: 'x' } });
  check('wrong edit token 403', r.status === 403);
  r = await api(`/api/topics/${topicA}`, { method: 'PATCH', body: { editToken: tokenA, title: '冒烟测试帖A（已编辑）', body: '编辑后的正文' } });
  check('author edit topic 200', r.status === 200 && r.data?.ok);
  p = await page(`/t/${topicA}`);
  check('edited topic rendered', p.text.includes('冒烟测试帖A（已编辑）') && p.text.includes('编辑后的正文') && p.text.includes('已编辑'));
  r = await api(`/api/replies/${reply1}`, { method: 'PATCH', body: { editToken: reply1Token, body: '这是编辑后的回复' } });
  check('author edit reply 200', r.status === 200);
  p = await page(`/t/${topicA}`);
  check('edited reply rendered', p.text.includes('这是编辑后的回复'));

  // 7. xss topic (cooldown cleared above)
  r = await api('/api/topics', {
    method: 'POST',
    body: { categoryId: cat.id, authorName: 'xss', title: 'xss <img src=x onerror=alert(1)>', body: '<script>alert(1)</script>' },
  });
  check('create topicB 201', r.status === 201, JSON.stringify(r.data));
  const topicB = r.data.id;
  const tokenB = r.data.editToken;
  await db.query("DELETE FROM rate_limits WHERE key LIKE 'cd:topic:%'");
  p = await page(`/t/${topicB}`);
  check('xss escaped', p.text.includes('&lt;script&gt;alert(1)&lt;/script&gt;') && !p.text.includes('<img src=x onerror=alert(1)>'));

  // 8. admin failure backoff (distinct IP)
  for (let i = 0; i < 5; i++) {
    r = await api('/api/admin/login', { method: 'POST', body: { password: 'wrong-' + i }, headers: { 'x-forwarded-for': '198.51.100.99' } });
  }
  check('5 wrong admin logins return 401', r.status === 401);
  r = await api('/api/admin/login', { method: 'POST', body: { password: 'wrong-6' }, headers: { 'x-forwarded-for': '198.51.100.99' } });
  check('6th attempt locked 429', r.status === 429, JSON.stringify(r.data));

  // 8b. admin login
  r = await api('/api/admin/login', { method: 'POST', body: { password: 'definitely-wrong' } });
  check('admin wrong password 401', r.status === 401);
  r = await adminLogin(process.env.ADMIN_PASSWORD);
  check('admin login 200 with cookie', r.status === 200 && r.res.headers.getSetCookie().some((c) => c.startsWith('luntan_admin=')));
  const adminCookie = r.res.headers.getSetCookie()[0].split(';')[0];
  const adminPage = await page('/admin', adminCookie);
  check('admin page lists topics', adminPage.status === 200 && adminPage.text.includes('冒烟测试帖A'));
  check('admin page shows audit section', adminPage.text.includes('最近管理操作'));

  // 9. admin actions
  r = await api(`/api/topics/${topicA}`, { method: 'PATCH', body: { action: 'lock' }, cookie: adminCookie });
  check('admin lock 200', r.status === 200);
  r = await api(`/api/topics/${topicA}/replies`, { method: 'POST', body: { authorName: '乙', body: '锁后回复' } });
  check('reply to locked 403', r.status === 403);
  r = await api(`/api/topics/${topicA}`, { method: 'PATCH', body: { action: 'unlock' }, cookie: adminCookie });
  check('admin unlock 200', r.status === 200);
  r = await api(`/api/topics/${topicA}`, { method: 'PATCH', body: { action: 'pin' }, cookie: adminCookie });
  check('admin pin 200', r.status === 200);
  const auditAfter = await page('/admin', adminCookie);
  check('admin action written to audit log', auditAfter.text.includes('最近管理操作') && auditAfter.text.includes('pin') && auditAfter.text.includes('topic'));
  h = await page('/');
  check('pinned topic first on home', h.text.indexOf('冒烟测试帖A（已编辑）') > -1 && h.text.indexOf('冒烟测试帖A（已编辑）') < h.text.indexOf('xss'));
  r = await api(`/api/topics/${topicA}`, { method: 'PATCH', body: { action: 'pin' } });
  check('admin action without cookie 403', r.status === 403);

  // 10. admin delete reply -> count fix
  r = await api(`/api/replies/${reply1}`, { method: 'PATCH', body: { action: 'delete' }, cookie: adminCookie });
  check('admin delete reply 200', r.status === 200);
  let dbRow = (await db.query('SELECT reply_count FROM topics WHERE id = $1', [topicA])).rows[0];
  check('reply_count decremented to 0', dbRow.reply_count === 0, JSON.stringify(dbRow));
  p = await page(`/t/${topicA}`);
  check('deleted reply hidden', !p.text.includes('这是编辑后的回复'));

  // 11. author delete forbidden (admin only)
  r = await api(`/api/topics/${topicA}/replies`, { method: 'POST', body: { authorName: '测试员丙', body: '待删除的回复' } });
  const reply2 = r.data.id;
  const reply2Token = r.data.editToken;
  r = await api(`/api/replies/${reply2}`, { method: 'PATCH', body: { action: 'delete', editToken: reply2Token } });
  check('author delete reply 403', r.status === 403 && r.data?.error === '仅管理员可删除', JSON.stringify(r.data));
  dbRow = (await db.query('SELECT reply_count FROM topics WHERE id = $1', [topicA])).rows[0];
  check('reply still counted after rejected delete', dbRow.reply_count === 1, JSON.stringify(dbRow));
  p = await page(`/t/${topicA}`);
  check('reply still visible after rejected delete', p.text.includes('待删除的回复'));
  r = await api(`/api/replies/${reply2}`, { method: 'PATCH', body: { action: 'delete' }, cookie: adminCookie });
  check('admin delete reply2 200', r.status === 200);
  dbRow = (await db.query('SELECT reply_count FROM topics WHERE id = $1', [topicA])).rows[0];
  check('reply_count back to 0 after admin delete', dbRow.reply_count === 0);

  // 12. edit window expiry
  r = await api(`/api/topics/${topicA}/replies`, { method: 'POST', body: { authorName: '测试员丁', body: '过期编辑测试' } });
  const reply3 = r.data.id;
  const reply3Token = r.data.editToken;
  await db.query("UPDATE replies SET created_at = now() - interval '16 minutes' WHERE id = $1", [reply3]);
  r = await api(`/api/replies/${reply3}`, { method: 'PATCH', body: { editToken: reply3Token, body: '过期还想改' } });
  check('expired edit rejected 403', r.status === 403);
  r = await api(`/api/replies/${reply3}`, { method: 'PATCH', body: { action: 'delete', editToken: reply3Token } });
  check('expired delete rejected 403', r.status === 403);
  r = await api(`/api/replies/${reply3}`, { method: 'PATCH', body: { action: 'delete' }, cookie: adminCookie });
  check('admin can delete expired reply', r.status === 200);

  // 13. author delete topic forbidden; admin delete & restore
  r = await api(`/api/topics/${topicB}`, { method: 'PATCH', body: { action: 'delete', editToken: tokenB } });
  check('author delete topic 403', r.status === 403 && r.data?.error === '仅管理员可删除', JSON.stringify(r.data));
  check('topic still visible after rejected delete', (await page(`/t/${topicB}`)).status === 200);
  r = await api(`/api/topics/${topicB}`, { method: 'PATCH', body: { action: 'delete' }, cookie: adminCookie });
  check('admin delete topic 200', r.status === 200);
  check('deleted topic 404 for visitors', (await page(`/t/${topicB}`)).status === 404);
  check('deleted topic visible to admin', (await page(`/t/${topicB}`, adminCookie)).status === 200);
  r = await api(`/api/topics/${topicB}`, { method: 'PATCH', body: { action: 'restore' }, cookie: adminCookie });
  check('admin restore topic 200', r.status === 200);
  check('restored topic 200 for visitors', (await page(`/t/${topicB}`)).status === 200);

  // 14. 404s
  check('missing topic 404', (await page('/t/999999999')).status === 404);
  check('non-numeric topic 404', (await page('/t/abc')).status === 404);
  check('missing category 404', (await page('/c/nope')).status === 404);
  r = await api('/api/topics/abc', { method: 'PATCH', body: { action: 'delete', editToken: 'x' } });
  check('invalid id api 404', r.status === 404);

  // 15. rate limit (validation still consumed)
  let got429 = false;
  for (let i = 0; i < 8; i++) {
    r = await api('/api/topics', {
      method: 'POST',
      body: { categoryId: cat.id, authorName: 'rl', title: 'a', body: 'b' },
      headers: { 'x-forwarded-for': '203.0.113.77' },
    });
    if (r.status === 429) {
      got429 = true;
      break;
    }
  }
  check('rate limit triggers 429', got429);

  // 16. sensitive lexicon: pending flow, custom words, source toggle
  await db.query('DELETE FROM rate_limits');

  r = await api('/api/topics', {
    method: 'POST',
    body: { categoryId: cat.id, authorName: '0000-qq.cn', title: '正常标题', body: '正常内容' },
    headers: { 'x-forwarded-for': '198.51.100.21' },
  });
  check('sensitive username rejected 400', r.status === 400 && r.data?.error === '该用户名不可用，请换一个', JSON.stringify(r.data));

  r = await api('/api/topics', {
    method: 'POST',
    body: { categoryId: cat.id, authorName: '敏感测试员', title: '敏感词待审帖', body: '联系 0000-qq.cn 获取' },
  });
  check('sensitive topic created pending', r.status === 201 && r.data?.pending === true, JSON.stringify(r.data));
  const topicC = r.data?.id;
  const tokenC = r.data?.editToken;
  check('pending topic hidden from home', !(await page('/')).text.includes('敏感词待审帖'));
  const pendingPage = await page(`/t/${topicC}`);
  check('pending topic shown as under review', pendingPage.status === 200 && pendingPage.text.includes('正在审核中') && !pendingPage.text.includes('0000-qq.cn'));

  await db.query('DELETE FROM rate_limits');
  r = await api('/api/topics', {
    method: 'POST',
    body: { categoryId: cat.id, authorName: '敏感测试员2', title: '混淆测试帖', body: '0000 qq cn' },
  });
  check('obfuscated sensitive text also pending', r.status === 201 && r.data?.pending === true, JSON.stringify(r.data));
  const topicD = r.data?.id;

  const adminPendingPage = await page('/admin', adminCookie);
  check('admin pending queue lists topic', adminPendingPage.text.includes('敏感词待审帖') && adminPendingPage.text.includes('待审帖'));
  r = await api(`/api/topics/${topicC}`, { method: 'PATCH', body: { action: 'approve' }, cookie: adminCookie });
  check('admin approve topic 200', r.status === 200);
  check('approved topic now public on home', (await page('/')).text.includes('敏感词待审帖'));
  const approvedPage = await page(`/t/${topicC}`);
  check('approved topic detail visible', approvedPage.status === 200 && approvedPage.text.includes('0000-qq.cn') && !approvedPage.text.includes('正在审核中'));

  r = await api(`/api/topics/${topicC}`, { method: 'PATCH', body: { editToken: tokenC, title: '敏感词待审帖', body: '编辑后含 0000-qq.cn' } });
  check('sensitive edit returns pending', r.status === 200 && r.data?.pending === true, JSON.stringify(r.data));
  check('edited topic hidden again', (await page(`/t/${topicC}`)).text.includes('正在审核中'));
  await api(`/api/topics/${topicC}`, { method: 'PATCH', body: { action: 'approve' }, cookie: adminCookie });

  const beforeCount = (await db.query('SELECT reply_count FROM topics WHERE id=$1', [topicC])).rows[0].reply_count;
  await db.query('DELETE FROM rate_limits');
  r = await api(`/api/topics/${topicC}/replies`, { method: 'POST', body: { authorName: '回复者', body: '带网址 0000-qq.cn' } });
  check('sensitive reply created pending', r.status === 201 && r.data?.pending === true, JSON.stringify(r.data));
  const pendingReplyId = r.data?.id;
  let rcRow = (await db.query('SELECT reply_count FROM topics WHERE id=$1', [topicC])).rows[0];
  check('pending reply not counted', rcRow.reply_count === beforeCount, JSON.stringify(rcRow));
  check('pending reply hidden on topic page', !(await page(`/t/${topicC}`)).text.includes('带网址'));
  check('admin pending queue lists reply', (await page('/admin', adminCookie)).text.includes('待审回复'));
  r = await api(`/api/replies/${pendingReplyId}`, { method: 'PATCH', body: { action: 'approve' }, cookie: adminCookie });
  check('admin approve reply 200', r.status === 200);
  rcRow = (await db.query('SELECT reply_count FROM topics WHERE id=$1', [topicC])).rows[0];
  check('approved reply counted', rcRow.reply_count === beforeCount + 1, JSON.stringify(rcRow));
  check('approved reply visible', (await page(`/t/${topicC}`)).text.includes('带网址'));

  r = await api('/api/admin/lexicon', { method: 'POST', body: { word: '测试脏词甲乙丙' } });
  check('lexicon api without admin 403', r.status === 403);
  r = await api('/api/admin/lexicon', { method: 'POST', body: { word: '测试脏词甲乙丙' }, cookie: adminCookie });
  check('add custom word 200', r.status === 200 && r.data?.ok, JSON.stringify(r.data));
  const customNorm = r.data?.word;
  await db.query('DELETE FROM rate_limits');
  r = await api('/api/topics', { method: 'POST', body: { categoryId: cat.id, authorName: '自定义词测试', title: '自定义词测试帖', body: '含有 测试脏词甲乙丙 哦' } });
  check('custom word triggers pending', r.status === 201 && r.data?.pending === true, JSON.stringify(r.data));
  const topicE = r.data?.id;
  r = await api('/api/admin/lexicon', { method: 'DELETE', body: { word: customNorm }, cookie: adminCookie });
  check('remove custom word 200', r.status === 200);
  await db.query('DELETE FROM rate_limits');
  r = await api('/api/topics', { method: 'POST', body: { categoryId: cat.id, authorName: '自定义词测试', title: '自定义词测试帖2', body: '含有 测试脏词甲乙丙 哦，第二次' } });
  check('removed custom word no longer pending', r.status === 201 && r.data?.pending === false, JSON.stringify(r.data));
  const topicF = r.data?.id;

  r = await api('/api/admin/lexicon', { method: 'PATCH', body: { sourceId: 'illegal_urls', enabled: false }, cookie: adminCookie });
  check('disable source 200', r.status === 200);
  await db.query('DELETE FROM rate_limits');
  r = await api('/api/topics', { method: 'POST', body: { categoryId: cat.id, authorName: '开关测试', title: '关闭词库测试帖', body: '0000-qq.cn 仍出现' } });
  check('disabled source no longer pending', r.status === 201 && r.data?.pending === false, JSON.stringify(r.data));
  const topicG = r.data?.id;
  r = await api('/api/admin/lexicon', { method: 'PATCH', body: { sourceId: 'illegal_urls', enabled: true }, cookie: adminCookie });
  check('re-enable source 200', r.status === 200);
  const adminFinal = await page('/admin', adminCookie);
  check('admin page shows lexicon stats', adminFinal.text.includes('敏感词库') && adminFinal.text.includes('非法网址'));

  // 17. pagination & sorting
  const bulk = await db.query(
    `INSERT INTO topics (category_id, title, body, author_name, edit_token_hash, created_at, last_reply_at, reply_count, view_count)
     SELECT $1, '排序分页测试帖' || lpad(g::text, 2, '0'), 'x', '排序分页测试', 'x',
            now() - ((22 - g) || ' hours')::interval,
            now() - (g || ' minutes')::interval,
            g,
            CASE WHEN g = 5 THEN 9999 ELSE g END
     FROM generate_series(1, 21) g`,
    [cat.id]
  );
  check('bulk inserted 21 topics', bulk.rowCount === 21);

  const h1 = await page('/');
  check('home has sort tabs', ['最新回复', '最新发布', '回复最多', '浏览最多'].every((s) => h1.text.includes(s)));
  check('default sort = last reply time (g01 on page1, g21 not)', h1.text.includes('排序分页测试帖01') && !h1.text.includes('排序分页测试帖21'));
  check('topic list page2 link present', h1.text.includes('page=2') && h1.text.includes('下一页'));
  const h2 = await page('/?page=2');
  check('topic list page2 shows oldest g21', h2.status === 200 && h2.text.includes('排序分页测试帖21'));

  const hNew = await page('/?sort=new');
  check('sort=new orders by created_at desc', hNew.text.includes('排序分页测试帖21') && hNew.text.indexOf('排序分页测试帖21') < hNew.text.indexOf('排序分页测试帖20') && !hNew.text.includes('排序分页测试帖01'));
  check('sort=new preserved in page link', hNew.text.includes('sort=new&amp;page=2') || hNew.text.includes('sort=new&page=2'));

  const hRep = await page('/?sort=replies');
  check('sort=replies orders by reply_count desc', hRep.text.includes('排序分页测试帖21') && hRep.text.indexOf('排序分页测试帖21') < hRep.text.indexOf('排序分页测试帖20'));

  const hViews = await page('/?sort=views');
  check('sort=views puts 9999-view post first among test rows', hViews.text.includes('排序分页测试帖05') && hViews.text.includes('排序分页测试帖21') && hViews.text.indexOf('排序分页测试帖05') < hViews.text.indexOf('排序分页测试帖21'));

  const cSort = await page('/c/general?sort=replies');
  check('category page supports sort', cSort.status === 200 && cSort.text.includes('排序分页测试帖21') && cSort.text.includes('回复最多'));

  // replies pagination (20/page) + order asc/desc
  const bulkTopicRes = await db.query(
    `INSERT INTO topics (category_id, title, body, author_name, edit_token_hash, reply_count)
     VALUES ($1, '分页回复测试帖', 'x', '分页回复测试', 'x', 21) RETURNING id`,
    [cat.id]
  );
  const bulkTopicId = bulkTopicRes.rows[0].id;
  await db.query(
    `INSERT INTO replies (topic_id, body, author_name, edit_token_hash, created_at)
     SELECT $1, '分页测试回复' || lpad(g::text, 2, '0'), '回复者' || g, 'x', now() - ((22 - g) || ' minutes')::interval
     FROM generate_series(1, 21) g`,
    [bulkTopicId]
  );

  const rp1 = await page(`/t/${bulkTopicId}`);
  check('replies page1 shows 01.. not 21', rp1.status === 200 && rp1.text.includes('分页测试回复01') && !rp1.text.includes('分页测试回复21') && rp1.text.includes('page=2'));
  const rp2 = await page(`/t/${bulkTopicId}?page=2`);
  const hasFloor = (h, n) => new RegExp(`>${n}(?:<!-- -->)?楼<`).test(h);
  check('replies page2 shows 21 with floor 22楼', rp2.status === 200 && rp2.text.includes('分页测试回复21') && hasFloor(rp2.text, 22));

  const rd1 = await page(`/t/${bulkTopicId}?order=desc`);
  check('replies desc page1 newest first', rd1.status === 200 && rd1.text.includes('分页测试回复21') && !rd1.text.includes('分页测试回复01') && hasFloor(rd1.text, 22) && rd1.text.includes('最新在前'));
  check('replies desc preserved in page link', rd1.text.includes('order=desc&amp;page=2') || rd1.text.includes('order=desc&page=2'));
  const rd2 = await page(`/t/${bulkTopicId}?order=desc&page=2`);
  check('replies desc page2 oldest first floor 2楼', rd2.status === 200 && rd2.text.includes('分页测试回复01') && hasFloor(rd2.text, 2));

  await db.query('DELETE FROM replies WHERE topic_id = $1', [bulkTopicId]);
  await db.query('DELETE FROM topics WHERE id = $1', [bulkTopicId]);
  await db.query("DELETE FROM topics WHERE author_name = '排序分页测试'");

  // cleanup test topics
  for (const id of [topicA, topicB, topicC, topicD, topicE, topicF, topicG]) {
    await api(`/api/topics/${id}`, { method: 'PATCH', body: { action: 'delete' }, cookie: adminCookie });
  }

  // 18. security A: Cap / readonly / ipban+ip-clean / admin session revoke
  r = await api('/api/topics', {
    method: 'POST',
    body: { categoryId: cat.id, authorName: 'captest', title: '无验证测试帖', body: 'x', __skipCap: true },
    headers: { 'x-forwarded-for': '198.51.100.31' },
  });
  check('missing cap token rejected 400', r.status === 400 && String(r.data?.error).includes('人机验证'), JSON.stringify(r.data));

  const chalRes = await (await fetch(BASE + '/api/cap/challenge', { method: 'POST' })).json();
  check(
    'cap challenge endpoint returns v2 puzzle',
    typeof chalRes.token === 'string' &&
      chalRes.format === 2 &&
      Array.isArray(chalRes.challenges) &&
      chalRes.challenges.some((c) => c.protocol === 'hashwx') &&
      chalRes.challenges.some((c) => c.protocol === 'instrumentation'),
    JSON.stringify(chalRes).slice(0, 200)
  );
  const redeemBad = await (
    await fetch(BASE + '/api/cap/redeem', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: chalRes.token, solutions: [1, 2, 3, 4] }),
    })
  ).json();
  check('cap redeem rejects wrong solution', redeemBad.success === false, JSON.stringify(redeemBad));

  r = await api('/api/topics', {
    method: 'POST',
    body: { categoryId: cat.id, authorName: 'captest', title: '错验证测试帖', body: 'x', hp: '', elapsedMs: 1500, capToken: '0000000000000000:000000000000000000000000000000', __skipCap: true },
    headers: { 'x-forwarded-for': '198.51.100.32' },
  });
  check('invalid cap token rejected 400', r.status === 400 && String(r.data?.error).includes('人机验证'), JSON.stringify(r.data));

  const goodCap = await issueCapToken();
  r = await api('/api/topics', {
    method: 'POST',
    body: { categoryId: cat.id, authorName: 'captest', title: '重放验证测试帖', body: 'x', hp: '', elapsedMs: 1500, capToken: goodCap, __skipCap: true },
    headers: { 'x-forwarded-for': '198.51.100.33' },
  });
  check('valid cap token creates topic 201', r.status === 201, JSON.stringify(r.data));
  const capTopicId = r.data?.id;
  r = await api('/api/topics', {
    method: 'POST',
    body: { categoryId: cat.id, authorName: 'captest', title: '重放验证测试帖2', body: 'x', hp: '', elapsedMs: 1500, capToken: goodCap, __skipCap: true },
    headers: { 'x-forwarded-for': '198.51.100.35' },
  });
  check('replayed cap token rejected 400', r.status === 400 && String(r.data?.error).includes('人机验证'), JSON.stringify(r.data));

  const capRegName = `captest_${Math.random().toString(36).slice(2, 8)}`;
  r = await api('/api/auth/register', {
    method: 'POST',
    body: { username: capRegName, password: 'smoke-pass-1234' },
    headers: { 'x-forwarded-for': '198.51.100.36' },
  });
  check('register with cap token 200 ok', r.status === 200 && r.data?.ok === true, JSON.stringify(r.data));
  const capUserCookie = cookieFrom(r.res, 'luntan_user');
  check('register sets user cookie', !!capUserCookie);
  r = await api('/api/topics', {
    method: 'POST',
    body: { categoryId: cat.id, title: '登录用户无验证测试帖', body: 'x', __skipCap: true },
    cookie: capUserCookie,
    headers: { 'x-forwarded-for': '198.51.100.37' },
  });
  check('logged-in post without cap token rejected 400', r.status === 400 && String(r.data?.error).includes('人机验证'), JSON.stringify(r.data));
  r = await api('/api/topics', {
    method: 'POST',
    body: { categoryId: cat.id, title: '登录用户带验证测试帖', body: 'x' },
    cookie: capUserCookie,
    headers: { 'x-forwarded-for': '198.51.100.38' },
  });
  check('logged-in post with cap token 201', r.status === 201, JSON.stringify(r.data));
  const capUserTopicId = r.data?.id;

  r = await api('/api/admin/settings', { method: 'PATCH', body: { readonly: true }, cookie: adminCookie });
  check('enable readonly 200', r.status === 200, JSON.stringify(r.data));
  check('new page shows readonly notice', (await page('/new')).text.includes('站点维护中'));
  r = await api('/api/topics', {
    method: 'POST',
    body: { categoryId: cat.id, authorName: 'rotest', title: '只读测试帖', body: 'x' },
    headers: { 'x-forwarded-for': '198.51.100.41' },
  });
  check('posting blocked in readonly 403', r.status === 403 && String(r.data?.error).includes('维护'), JSON.stringify(r.data));
  r = await api(`/api/topics/${topicA}`, { method: 'PATCH', body: { editToken: tokenA, title: '只读编辑', body: 'x' } });
  check('editing blocked in readonly 403', r.status === 403 && String(r.data?.error).includes('维护'), JSON.stringify(r.data));
  r = await api('/api/admin/settings', { method: 'PATCH', body: { readonly: false }, cookie: adminCookie });
  check('disable readonly 200', r.status === 200);
  r = await api('/api/admin/settings', { method: 'PATCH', body: { readonly: true } });
  check('settings without admin 403', r.status === 403);

  r = await api('/api/admin/ipban', { method: 'POST', body: { ip: '203.0.113.60', reason: 'smoke' }, cookie: adminCookie });
  check('ipban add 200', r.status === 200, JSON.stringify(r.data));
  r = await api('/api/topics', {
    method: 'POST',
    body: { categoryId: cat.id, authorName: 'banuser', title: '封禁测试帖', body: 'x' },
    headers: { 'x-forwarded-for': '203.0.113.60' },
  });
  check('banned ip posting 403', r.status === 403 && String(r.data?.error).includes('禁止'), JSON.stringify(r.data));
  check('admin page shows banned ip', (await page('/admin', adminCookie)).text.includes('203.0.113.60'));
  r = await api('/api/admin/ipban', { method: 'DELETE', body: { ip: '203.0.113.60' }, cookie: adminCookie });
  check('ipban remove 200', r.status === 200);

  r = await api('/api/topics', {
    method: 'POST',
    body: { categoryId: cat.id, authorName: '清内容测试', title: 'IP清理测试帖', body: 'x' },
    headers: { 'x-forwarded-for': '203.0.113.61' },
  });
  check('topic for ip-clean created', r.status === 201 && r.data?.id, JSON.stringify(r.data));
  const ipCleanTopic = r.data?.id;
  r = await api(`/api/topics/${ipCleanTopic}/replies`, {
    method: 'POST',
    body: { authorName: '清内容测试', body: '将被清理的回复' },
    headers: { 'x-forwarded-for': '203.0.113.61' },
  });
  check('reply for ip-clean created', r.status === 201, JSON.stringify(r.data));
  const ipRow = (await db.query('SELECT author_ip FROM topics WHERE id=$1', [ipCleanTopic])).rows[0];
  check('author_ip stored on topic', ipRow.author_ip === '203.0.113.61', JSON.stringify(ipRow));
  const replyIpRow = (await db.query('SELECT author_ip FROM replies WHERE topic_id=$1 LIMIT 1', [ipCleanTopic])).rows[0];
  check('author_ip stored on reply', replyIpRow && replyIpRow.author_ip === '203.0.113.61', JSON.stringify(replyIpRow));
  r = await api('/api/admin/ip-clean', { method: 'POST', body: { ip: '203.0.113.61' }, cookie: adminCookie });
  check('ip-clean 200', r.status === 200 && r.data?.topics === 1 && r.data?.replies === 1, JSON.stringify(r.data));
  const ipt = (await db.query('SELECT is_deleted, reply_count FROM topics WHERE id=$1', [ipCleanTopic])).rows[0];
  check('ip-clean soft-deleted topic and fixed count', ipt.is_deleted === true && ipt.reply_count === 0, JSON.stringify(ipt));
  check('ip-clean topic hidden from home', !(await page('/')).text.includes('IP清理测试帖'));
  r = await api('/api/admin/ip-clean', { method: 'POST', body: { ip: 'bad-ip' }, cookie: adminCookie });
  check('ip-clean invalid ip 400', r.status === 400);
  r = await api('/api/admin/ipban', { method: 'POST', body: { ip: '1.2.3.4' } });
  check('ipban api without admin 403', r.status === 403);

  const adminPageB = await page('/admin', adminCookie);
  check('admin page shows security sections', adminPageB.text.includes('封禁 IP') && adminPageB.text.includes('正常发帖'));

  await db.query("DELETE FROM replies WHERE body = '将被清理的回复'");
  await db.query("DELETE FROM topics WHERE author_name = 'captest' OR id = ANY($1::bigint[])", [
    [capTopicId, capUserTopicId].filter(Boolean),
  ]);
  await db.query('DELETE FROM users WHERE username = $1', [capRegName]);

  // 18d admin session revoke (logout all)
  r = await adminLogin(process.env.ADMIN_PASSWORD);
  const adminCookie2 = r.res.headers.getSetCookie()[0].split(';')[0];
  check('second admin session created', r.status === 200 && adminCookie2 && adminCookie2 !== adminCookie);
  r = await api('/api/admin/logout', { method: 'POST', body: { all: true }, cookie: adminCookie2 });
  check('logout all 200', r.status === 200);
  r = await api(`/api/topics/${topicB}`, { method: 'PATCH', body: { action: 'pin' }, cookie: adminCookie });
  check('old session revoked after logout-all 403', r.status === 403, JSON.stringify(r.data));
  r = await api(`/api/topics/${topicB}`, { method: 'PATCH', body: { action: 'pin' }, cookie: adminCookie2 });
  check('second session also revoked 403', r.status === 403);
  r = await adminLogin(process.env.ADMIN_PASSWORD);
  check('re-login after logout-all works', r.status === 200 && !!r.res.headers.getSetCookie()[0]);

  // 19. search: title/body/author/reply, highlight, wildcard escape, pagination, box on lists
  await db.query('DELETE FROM rate_limits');
  r = await api('/api/topics', {
    method: 'POST',
    body: { categoryId: cat.id, authorName: '搜索测试员', title: '搜索功能测试帖', body: '这里包含独特关键词鲸鱼火箭用于搜索' },
  });
  check('search fixture topic created', r.status === 201 && r.data?.id, JSON.stringify(r.data));
  const searchTopicId = r.data?.id;
  r = await api(`/api/topics/${searchTopicId}/replies`, {
    method: 'POST',
    body: { authorName: '回复者甲', body: '回复里的独特词海豚飞船' },
  });
  check('search fixture reply created', r.status === 201, JSON.stringify(r.data));

  let sq = await page('/search?q=' + encodeURIComponent('鲸鱼火箭'));
  check('search finds topic by body with highlight', sq.status === 200 && sq.text.includes('搜索功能测试帖') && sq.text.includes('<mark>鲸鱼火箭</mark>') && sq.text.includes('找到'));
  sq = await page('/search?q=' + encodeURIComponent('海豚飞船'));
  check('search finds topic via reply with reply tag', sq.status === 200 && sq.text.includes('搜索功能测试帖') && sq.text.includes('回复中命中') && sq.text.includes('<mark>海豚飞船</mark>'));
  sq = await page('/search?q=' + encodeURIComponent('搜索测试员'));
  check('search matches author', sq.status === 200 && sq.text.includes('搜索功能测试帖') && sq.text.includes('<mark>搜索测试员</mark>'));
  sq = await page('/search?q=' + encodeURIComponent('不存在的关键词xyz'));
  check('search no result state', sq.status === 200 && sq.text.includes('没有找到'));
  sq = await page('/search');
  check('search empty prompt', sq.status === 200 && sq.text.includes('输入关键词'));
  sq = await page('/search?q=' + encodeURIComponent('%'));
  check('search escapes wildcard %', sq.status === 200 && !sq.text.includes('搜索功能测试帖'));
  sq = await page('/search?q=' + encodeURIComponent('鲸鱼火箭') + '&page=999999');
  check('search out of range page 404', sq.status === 404);
  const homeSearch = await page('/');
  check('home has search box', homeSearch.text.includes('class="search-box') && homeSearch.text.includes('action="/search"'));
  const catSearch = await page('/c/general');
  check('category page has search box', catSearch.text.includes('class="search-box') && catSearch.text.includes('action="/search"'));

  await db.query('DELETE FROM replies WHERE topic_id = $1', [searchTopicId]);
  await db.query('DELETE FROM topics WHERE id = $1', [searchTopicId]);

  // 20. direct messages (1v1 chat)
  await db.query('DELETE FROM rate_limits');
  r = await api('/api/messages/conversations');
  check('dm conversations without login 401', r.status === 401);
  const guestMsgPage = await page('/messages');
  check('guest /messages redirects to login', guestMsgPage.status === 200 && guestMsgPage.text.includes('登录'));

  const dmRand = Math.random().toString(36).slice(2, 8);
  const dmUserA = `dma_${dmRand}`;
  const dmUserB = `dmb_${dmRand}`;
  r = await api('/api/auth/register', {
    method: 'POST',
    body: { username: dmUserA, password: 'smoke-pass-1234' },
    headers: { 'x-forwarded-for': '198.51.100.71' },
  });
  check('dm register user A 200', r.status === 200 && r.data?.ok === true, JSON.stringify(r.data));
  const dmCookieA = cookieFrom(r.res, 'luntan_user');
  r = await api('/api/auth/register', {
    method: 'POST',
    body: { username: dmUserB, password: 'smoke-pass-1234' },
    headers: { 'x-forwarded-for': '198.51.100.72' },
  });
  check('dm register user B 200', r.status === 200 && r.data?.ok === true, JSON.stringify(r.data));
  const dmCookieB = cookieFrom(r.res, 'luntan_user');
  const dmUserC = `dmc_${dmRand}`;
  const dmUserD = `dmd_${dmRand}`;
  r = await api('/api/auth/register', {
    method: 'POST',
    body: { username: dmUserC, password: 'smoke-pass-1234' },
    headers: { 'x-forwarded-for': '198.51.100.74' },
  });
  check('dm register user C 200', r.status === 200 && r.data?.ok === true, JSON.stringify(r.data));
  const dmCookieC = cookieFrom(r.res, 'luntan_user');
  r = await api('/api/auth/register', {
    method: 'POST',
    body: { username: dmUserD, password: 'smoke-pass-1234' },
    headers: { 'x-forwarded-for': '198.51.100.75' },
  });
  check('dm register user D 200', r.status === 200 && r.data?.ok === true, JSON.stringify(r.data));
  const dmCookieD = cookieFrom(r.res, 'luntan_user');

  // unauthenticated / cross-origin guards across all dm endpoints
  r = await api('/api/messages', { method: 'POST', body: { to: dmUserB, body: 'x' } });
  check('dm send without login 401', r.status === 401);
  r = await api(`/api/messages/with/${dmUserB}`);
  check('dm thread API without login 401', r.status === 401);
  r = await api('/api/messages/read', { method: 'POST', body: { username: dmUserB } });
  check('dm read without login 401', r.status === 401);
  r = await api('/api/users/block', { method: 'POST', body: { username: dmUserB, blocked: true } });
  check('dm block without login 401', r.status === 401);
  r = await api('/api/messages', { method: 'POST', body: { to: dmUserB, body: '跨站' }, cookie: dmCookieA, headers: { Origin: 'http://evil.example' } });
  check('dm send cross-origin rejected 403', r.status === 403 && String(r.data?.error).includes('来源不合法'), JSON.stringify(r.data));
  r = await api('/api/messages/read', { method: 'POST', body: { username: dmUserB }, cookie: dmCookieA, headers: { Origin: 'http://evil.example' } });
  check('dm read cross-origin rejected 403', r.status === 403);
  r = await api('/api/users/block', { method: 'POST', body: { username: dmUserB, blocked: true }, cookie: dmCookieA, headers: { Origin: 'http://evil.example' } });
  check('dm block cross-origin rejected 403', r.status === 403);

  r = await api('/api/messages', { method: 'POST', body: { to: dmUserB, body: '你好私信测试' }, cookie: dmCookieA });
  check('dm send 201', r.status === 201 && r.data?.ok === true && r.data?.message?.id, JSON.stringify(r.data));
  const dmFirstId = r.data?.message?.id;

  r = await api('/api/messages/conversations', { cookie: dmCookieB });
  const dmConvB = r.data?.conversations?.[0];
  check(
    'dm conversation list for B shows unread 1',
    r.status === 200 && dmConvB && dmConvB.username === dmUserA && dmConvB.unread === 1 && dmConvB.lastBody === '你好私信测试',
    JSON.stringify(r.data)
  );
  const dmNavSeg = (html) => {
    const i = html.indexOf('href="/messages"');
    return i < 0 ? '' : html.slice(i, html.indexOf('</a>', i) + 4);
  };
  const dmHomeUnread = await page('/', dmCookieB);
  check('dm nav unread badge shows count', /nav-count[^>]*>\s*1\s*</.test(dmNavSeg(dmHomeUnread.text)), dmNavSeg(dmHomeUnread.text).slice(0, 300));
  const dmHomeOwnSend = await page('/', dmCookieA);
  check(
    'dm own sent message does not raise sender nav badge',
    !/nav-count/.test(dmNavSeg(dmHomeOwnSend.text)),
    dmNavSeg(dmHomeOwnSend.text).slice(-200)
  );
  const dmSsrOnlyPage = await page(`/messages/${dmUserA}`, dmCookieB);
  r = await api('/api/messages/conversations', { cookie: dmCookieB });
  check(
    'dm SSR page render does not mark read',
    dmSsrOnlyPage.status === 200 && r.data?.conversations?.[0]?.unread === 1,
    JSON.stringify(r.data?.conversations?.[0])
  );

  r = await api(`/api/messages/with/${dmUserA}`, { cookie: dmCookieB });
  const dmThreadB = r.data?.thread;
  check(
    'dm thread GET returns message and canSend',
    r.status === 200 && dmThreadB && dmThreadB.messages.length === 1 && dmThreadB.messages[0].body === '你好私信测试' && dmThreadB.messages[0].fromMe === false && dmThreadB.canSend === true,
    JSON.stringify(r.data)
  );
  r = await api('/api/messages/conversations', { cookie: dmCookieB });
  check('dm unread cleared after opening thread', r.data?.conversations?.[0]?.unread === 0, JSON.stringify(r.data));
  const dmHomeRead = await page('/', dmCookieB);
  check(
    'dm nav unread badge clears after read',
    !/nav-count/.test(dmNavSeg(dmHomeRead.text)) && dmNavSeg(dmHomeRead.text).includes('私信'),
    dmNavSeg(dmHomeRead.text).slice(0, 300)
  );

  r = await api(`/api/messages/with/${dmUserB}`, { cookie: dmCookieA });
  check(
    'dm own message shows read after peer opened',
    r.status === 200 && r.data?.thread?.messages?.[0]?.fromMe === true && r.data?.thread?.messages?.[0]?.read === true,
    JSON.stringify(r.data)
  );

  // 非好友陌生人规则：B 回复一条即解锁会话（之后双方可连续发送）
  r = await api('/api/messages', { method: 'POST', body: { to: dmUserA, body: 'B的回复：解锁会话' }, cookie: dmCookieB });
  check('dm B reply unlocks stranger conversation 201', r.status === 201, JSON.stringify(r.data));

  const dmPageB = await page(`/messages/${dmUserA}`, dmCookieB);
  check(
    'dm thread page renders shell with history',
    dmPageB.status === 200 && dmPageB.text.includes('dm-shell') && dmPageB.text.includes('你好私信测试') && dmPageB.text.includes('发消息给'),
    String(dmPageB.status)
  );
  const dmListPage = await page('/messages', dmCookieB);
  check('dm list page renders conversation', dmListPage.status === 200 && dmListPage.text.includes(dmUserA) && dmListPage.text.includes('私信'));
  const dmProfile = await page(`/u/${dmUserA}`, dmCookieB);
  check('profile shows send message button for logged-in viewer', dmProfile.text.includes(`/messages/${dmUserA}`) && dmProfile.text.includes('发私信'));
  const dmProfileGuest = await page(`/u/${dmUserA}`);
  check('profile shows login hint for guest', dmProfileGuest.text.includes('登录后发私信'));
  const dmHomeB = await page('/', dmCookieB);
  check('nav shows messages entry for logged-in user', dmHomeB.text.includes('href="/messages"'));
  const dmSelfProfile = await page(`/u/${dmUserA}`, dmCookieA);
  check('own profile hides send message button', !dmSelfProfile.text.includes('发私信'));
  const dmCasePage = await page(`/messages/${dmUserA.toUpperCase()}`, dmCookieB);
  check('dm thread page username case-insensitive', dmCasePage.status === 200 && dmCasePage.text.includes(dmUserA));
  let dm404 = await page(`/messages/${dmUserA}/${dmUserB}`, dmCookieA);
  check('dm page extra path segment 404', dm404.status === 404);
  dm404 = await page(`/messages/${dmUserA}`, dmCookieA);
  check('dm page to self 404', dm404.status === 404);
  dm404 = await page('/messages/no_such_user_zzz', dmCookieA);
  check('dm page unknown user 404', dm404.status === 404);

  r = await api('/api/messages', { method: 'POST', body: { to: dmUserA, body: 'x' }, cookie: dmCookieA });
  check('dm cannot send to self 400', r.status === 400, JSON.stringify(r.data));
  r = await api('/api/messages', { method: 'POST', body: { to: 'no_such_user_zzz', body: 'x' }, cookie: dmCookieA });
  check('dm unknown recipient 404', r.status === 404, JSON.stringify(r.data));
  r = await api('/api/messages', { method: 'POST', body: { to: dmUserB, body: '' }, cookie: dmCookieA });
  check('dm empty body 400', r.status === 400, JSON.stringify(r.data));
  r = await api('/api/messages', { method: 'POST', body: { to: dmUserB, body: 'a'.repeat(1001) }, cookie: dmCookieA });
  check('dm message over 1000 chars rejected 400', r.status === 400, JSON.stringify(r.data));
  r = await api('/api/messages', { method: 'POST', body: { to: dmUserB, body: '第一行\n第二行' }, cookie: dmCookieA });
  check('dm multiline body preserved 201', r.status === 201 && r.data?.message?.body === '第一行\n第二行', JSON.stringify(r.data));
  r = await api('/api/messages', { method: 'POST', body: { to: dmUserB, body: '<img src=x onerror=alert(1)>' }, cookie: dmCookieA });
  check('dm html payload fixture 201', r.status === 201, JSON.stringify(r.data));
  const dmEscPage = await page(`/messages/${dmUserA}`, dmCookieB);
  check(
    'dm page escapes html payload',
    dmEscPage.status === 200 &&
      dmEscPage.text.includes('&lt;img src=x onerror=alert(1)&gt;') &&
      !dmEscPage.text.includes('<img src=x onerror=alert(1)>')
  );
  r = await api('/api/messages/read', { method: 'POST', body: { username: 'no_such_user_zzz' }, cookie: dmCookieA });
  check('dm read unknown user 404', r.status === 404);

  const swRow = await db.query(
    `SELECT w.word FROM sensitive_words w JOIN sensitive_sources s ON s.id = w.source_id WHERE s.enabled AND length(w.word) >= 2 LIMIT 1`
  );
  const swWord = swRow.rows[0]?.word ?? null;
  if (swWord) {
    r = await api('/api/messages', { method: 'POST', body: { to: dmUserB, body: `测试 ${swWord} 词语` }, cookie: dmCookieA });
    const swCnt = await db.query('SELECT count(*)::int AS n FROM direct_messages WHERE body LIKE $1', [`%${swWord}%`]);
    check('dm sensitive word rejected and not stored', r.status === 400 && swCnt.rows[0].n === 0, JSON.stringify(r.data));
  }

  // mark-read endpoint
  r = await api('/api/messages', { method: 'POST', body: { to: dmUserB, body: '第二条消息' }, cookie: dmCookieA });
  check('dm second message 201', r.status === 201, JSON.stringify(r.data));
  r = await api('/api/messages/read', { method: 'POST', body: { username: dmUserA }, cookie: dmCookieB });
  check('dm mark read endpoint 200', r.status === 200 && r.data?.ok === true, JSON.stringify(r.data));
  const dmUnreadCnt = await db.query(
    `SELECT count(*)::int AS n FROM direct_messages dm JOIN conversations c ON c.id = dm.conversation_id
     JOIN users u ON u.id = dm.sender_id
     WHERE u.username_lower = $1 AND dm.read_at IS NULL`,
    [dmUserA.toLowerCase()]
  );
  check('dm all messages from A marked read', dmUnreadCnt.rows[0].n === 0, JSON.stringify(dmUnreadCnt.rows[0]));

  // privacy: dmVisibility none / following
  r = await api('/api/auth/privacy', { method: 'POST', body: { dmVisibility: 'none' }, cookie: dmCookieB });
  check('dm privacy set none 200', r.status === 200 && r.data?.dmVisibility === 'none', JSON.stringify(r.data));
  r = await api('/api/messages', { method: 'POST', body: { to: dmUserB, body: '不该送达' }, cookie: dmCookieA });
  check('dm blocked by privacy none 403', r.status === 403, JSON.stringify(r.data));
  r = await api('/api/auth/privacy', { method: 'POST', body: { dmVisibility: 'following' }, cookie: dmCookieB });
  check('dm privacy set following 200', r.status === 200 && r.data?.dmVisibility === 'following', JSON.stringify(r.data));
  r = await api('/api/messages', { method: 'POST', body: { to: dmUserB, body: '不该送达2' }, cookie: dmCookieA });
  check('dm following rejects non-followed sender 403', r.status === 403, JSON.stringify(r.data));
  r = await api(`/api/users/${dmUserB}/follow`, { method: 'POST', body: {}, cookie: dmCookieA, headers: { 'x-forwarded-for': '198.51.100.73' } });
  check('dm A follows B (reverse edge) 200', r.status === 200, JSON.stringify(r.data));
  r = await api('/api/messages', { method: 'POST', body: { to: dmUserB, body: '仅发件人关注不算数' }, cookie: dmCookieA });
  check('dm following requires recipient follow sender 403', r.status === 403, JSON.stringify(r.data));
  r = await api(`/api/users/${dmUserA}/follow`, { method: 'POST', body: {}, cookie: dmCookieB, headers: { 'x-forwarded-for': '198.51.100.73' } });
  check('dm B follows A for privacy test', r.status === 200, JSON.stringify(r.data));
  r = await api('/api/messages', { method: 'POST', body: { to: dmUserB, body: '关注后可发' }, cookie: dmCookieA });
  check('dm following allows followed user 201', r.status === 201, JSON.stringify(r.data));
  r = await api('/api/auth/privacy', { method: 'POST', body: { dmVisibility: 'all' }, cookie: dmCookieB });
  check('dm privacy reset all 200', r.status === 200 && r.data?.dmVisibility === 'all', JSON.stringify(r.data));
  r = await api('/api/auth/privacy', { method: 'POST', body: { followListVisibility: 'users' }, cookie: dmCookieB });
  check(
    'privacy follow-only update keeps dm visibility',
    r.status === 200 && r.data?.followListVisibility === 'users' && r.data?.dmVisibility === 'all',
    JSON.stringify(r.data)
  );
  r = await api('/api/auth/privacy', { method: 'POST', body: { followListVisibility: 'public', dmVisibility: 'bogus' }, cookie: dmCookieB });
  check('privacy invalid dmVisibility 400', r.status === 400);
  r = await api('/api/auth/privacy', { method: 'POST', body: { followListVisibility: 'public' }, cookie: dmCookieB });
  check('privacy restore follow visibility 200', r.status === 200 && r.data?.followListVisibility === 'public', JSON.stringify(r.data));
  const dmSettingsPage = await page('/account/settings', dmCookieB);
  check(
    'settings page shows dm privacy control',
    dmSettingsPage.status === 200 && dmSettingsPage.text.includes('谁可以给我发私信') && dmSettingsPage.text.includes('id="privacy-dm"')
  );

  // block / unblock
  r = await api('/api/users/block', { method: 'POST', body: { username: dmUserB, blocked: true }, cookie: dmCookieA });
  check('dm block user 200', r.status === 200 && r.data?.blocked === true, JSON.stringify(r.data));
  r = await api('/api/messages', { method: 'POST', body: { to: dmUserB, body: '被拉黑后' }, cookie: dmCookieA });
  check('dm blocker cannot send 403', r.status === 403 && String(r.data?.error).includes('拉黑'), JSON.stringify(r.data));
  r = await api('/api/messages', { method: 'POST', body: { to: dmUserA, body: '反向被拉黑' }, cookie: dmCookieB });
  check('dm blocked user cannot send 403', r.status === 403, JSON.stringify(r.data));
  r = await api(`/api/messages/with/${dmUserB}`, { cookie: dmCookieA });
  check('dm thread reports blocked state', r.status === 200 && r.data?.thread?.canSend === false && r.data?.thread?.iBlocked === true, JSON.stringify(r.data));
  r = await api('/api/users/block', { method: 'POST', body: { username: dmUserB, blocked: false }, cookie: dmCookieA });
  check('dm unblock user 200', r.status === 200 && r.data?.blocked === false, JSON.stringify(r.data));
  r = await api('/api/messages', { method: 'POST', body: { to: dmUserB, body: '取消拉黑后可以发' }, cookie: dmCookieA });
  check('dm send works after unblock 201', r.status === 201, JSON.stringify(r.data));
  r = await api('/api/users/block', { method: 'POST', body: { username: dmUserA, blocked: true }, cookie: dmCookieA });
  check('dm block self 400', r.status === 400);
  r = await api('/api/users/block', { method: 'POST', body: { username: 'no_such_user_zzz', blocked: true }, cookie: dmCookieA });
  check('dm block unknown user 404', r.status === 404);
  r = await api('/api/users/block', { method: 'POST', body: { username: dmUserB, blocked: 'yes' }, cookie: dmCookieA });
  check('dm block invalid payload 400', r.status === 400);
  await api('/api/users/block', { method: 'POST', body: { username: dmUserB, blocked: true }, cookie: dmCookieA });
  r = await api('/api/users/block', { method: 'POST', body: { username: dmUserB, blocked: true }, cookie: dmCookieA });
  check('dm block twice idempotent 200', r.status === 200 && r.data?.blocked === true, JSON.stringify(r.data));
  await api('/api/users/block', { method: 'POST', body: { username: dmUserB, blocked: false }, cookie: dmCookieA });
  r = await api('/api/users/block', { method: 'POST', body: { username: dmUserB, blocked: false }, cookie: dmCookieA });
  check('dm unblock again 200', r.status === 200 && r.data?.blocked === false, JSON.stringify(r.data));

  // rate limit 20/min
  await db.query("DELETE FROM rate_limits WHERE key LIKE 'dm:%'");
  r = await api('/api/messages', { method: 'POST', body: { to: dmUserA, body: '限流测试' }, cookie: dmCookieB });
  check('dm rate limit fixture 201', r.status === 201, JSON.stringify(r.data));
  let dmLastStatus = 0;
  let dmLastData = null;
  for (let i = 0; i < 20; i++) {
    const rr = await api('/api/messages', { method: 'POST', body: { to: dmUserA, body: `刷屏${i}` }, cookie: dmCookieB });
    dmLastStatus = rr.status;
    dmLastData = rr.data;
  }
  check('dm rate limit 429 after 20/min', dmLastStatus === 429, `${dmLastStatus} ${JSON.stringify(dmLastData)}`);
  await db.query("DELETE FROM rate_limits WHERE key LIKE 'dm:%'");
  const dmBIdRow = await db.query('SELECT id FROM users WHERE username_lower = $1', [dmUserB.toLowerCase()]);
  const dmBId = Number(dmBIdRow.rows[0].id);
  await db.query(
    "INSERT INTO rate_limits (key, count, reset_at) VALUES ($1, 200, now() + interval '1 hour') ON CONFLICT (key) DO UPDATE SET count = 200, reset_at = now() + interval '1 hour'",
    [`dm:hour:${dmBId}`]
  );
  r = await api('/api/messages', { method: 'POST', body: { to: dmUserA, body: '小时限流测试' }, cookie: dmCookieB });
  check('dm hourly rate limit 429', r.status === 429 && String(r.data?.error).includes('频繁'), JSON.stringify(r.data));
  await db.query('DELETE FROM rate_limits WHERE key = $1', [`dm:hour:${dmBId}`]);
  await db.query("DELETE FROM rate_limits WHERE key LIKE 'dm:%'");

  // SSE stream delivers new message to the other user's connection
  const curRow = await db.query(
    `SELECT COALESCE(max(id), 0) AS max_id FROM direct_messages`
  );
  const dmAfter = Number(curRow.rows[0].max_id);
  r = await api('/api/messages', { method: 'POST', body: { to: dmUserB, body: 'SSE实时消息测试' }, cookie: dmCookieA });
  check('dm sse fixture 201', r.status === 201 && r.data?.message?.id > dmAfter, JSON.stringify(r.data));
  const dmSse = await (async () => {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), 8000);
    try {
      const res = await fetch(`${BASE}/api/messages/stream?after=${dmAfter}`, {
        headers: { Cookie: dmCookieB },
        signal: ac.signal,
      });
      const ct = res.headers.get('content-type') || '';
      if (res.status !== 200 || !ct.includes('text/event-stream')) {
        return { status: res.status, ct, payload: null };
      }
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = '';
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        const idx = buf.indexOf('data: ');
        if (idx >= 0 && buf.indexOf('\n\n', idx) >= 0) break;
      }
      const m = buf.match(/^data: (.+)$/m);
      return { status: res.status, ct, payload: m ? JSON.parse(m[1]) : null };
    } catch (e) {
      return { status: 0, ct: '', payload: null, err: String(e) };
    } finally {
      clearTimeout(timer);
      ac.abort();
    }
  })();
  check(
    'dm SSE stream pushes new message event',
    dmSse.status === 200 && dmSse.ct.includes('text/event-stream') && dmSse.payload && dmSse.payload.body === 'SSE实时消息测试' && dmSse.payload.conversationWith === dmUserA && dmSse.payload.fromMe === false,
    JSON.stringify({ status: dmSse.status, ct: dmSse.ct, payload: dmSse.payload, err: dmSse.err })
  );
  r = await api('/api/messages/stream');
  check('dm SSE without login 401', r.status === 401);

  // SSE Last-Event-ID precedence + own-message event (multi-tab/device sync)
  const dmPreRow = await db.query('SELECT COALESCE(max(id), 0) AS max_id FROM direct_messages');
  const dmPreId = Number(dmPreRow.rows[0].max_id);
  r = await api('/api/messages', { method: 'POST', body: { to: dmUserB, body: 'SSE游标旧消息' }, cookie: dmCookieA });
  const dmOldEventId = r.data?.message?.id;
  r = await api('/api/messages', { method: 'POST', body: { to: dmUserA, body: 'SSE游标新消息' }, cookie: dmCookieB });
  const dmNewEventId = r.data?.message?.id;
  check('dm sse cursor fixtures 201', dmOldEventId > dmPreId && dmNewEventId > dmOldEventId, `${dmPreId} ${dmOldEventId} ${dmNewEventId}`);
  const dmSse2 = await (async () => {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), 8000);
    try {
      const res = await fetch(`${BASE}/api/messages/stream?after=0`, {
        headers: { Cookie: dmCookieB, 'Last-Event-ID': String(dmOldEventId) },
        signal: ac.signal,
      });
      const ct = res.headers.get('content-type') || '';
      if (res.status !== 200 || !ct.includes('text/event-stream')) return { status: res.status, ct, payload: null };
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = '';
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        const idx = buf.indexOf('data: ');
        if (idx >= 0 && buf.indexOf('\n\n', idx) >= 0) break;
      }
      const m = buf.match(/^data: (.+)$/m);
      return { status: res.status, ct, payload: m ? JSON.parse(m[1]) : null };
    } catch (e) {
      return { status: 0, ct: '', payload: null, err: String(e) };
    } finally {
      clearTimeout(timer);
      ac.abort();
    }
  })();
  check(
    'dm SSE honors Last-Event-ID and pushes own message',
    dmSse2.status === 200 && dmSse2.payload && dmSse2.payload.id === dmNewEventId && dmSse2.payload.fromMe === true && dmSse2.payload.conversationWith === dmUserA,
    JSON.stringify({ status: dmSse2.status, payload: dmSse2.payload, err: dmSse2.err })
  );

  // isolation: a third user cannot see A-B messages
  r = await api('/api/messages/conversations', { cookie: dmCookieC });
  check('dm isolation: C conversation list empty', r.status === 200 && (r.data?.conversations?.length ?? -1) === 0, JSON.stringify(r.data));
  r = await api(`/api/messages/with/${dmUserA}`, { cookie: dmCookieC });
  check('dm isolation: C sees empty thread with A', r.status === 200 && r.data?.thread?.messages?.length === 0, JSON.stringify(r.data));
  const dmCPage = await page('/messages', dmCookieC);
  check('dm isolation: C page does not leak A-B content', dmCPage.status === 200 && !dmCPage.text.includes('你好私信测试'));

  // ordering: new conversation with C goes to top of A's list
  r = await api('/api/messages', { method: 'POST', body: { to: dmUserC, body: '给C的新会话' }, cookie: dmCookieA });
  check('dm A to C new conversation 201', r.status === 201, JSON.stringify(r.data));
  r = await api('/api/messages/conversations', { cookie: dmCookieA });
  const dmConvNames = (r.data?.conversations || []).map((c) => c.username);
  check('dm conversation list orders by latest message', dmConvNames[0] === dmUserC && dmConvNames.includes(dmUserB), JSON.stringify(dmConvNames));

  // concurrent first messages both directions create a single conversation
  const dmConc = await Promise.all([
    api('/api/messages', { method: 'POST', body: { to: dmUserD, body: '并发C到D' }, cookie: dmCookieC }),
    api('/api/messages', { method: 'POST', body: { to: dmUserC, body: '并发D到C' }, cookie: dmCookieD }),
  ]);
  check('dm concurrent cross sends both 201', dmConc[0].status === 201 && dmConc[1].status === 201, JSON.stringify(dmConc.map((x) => x.status)));
  const dmConcDb = await db.query(
    `SELECT
       (SELECT count(*)::int FROM conversations c JOIN users a ON a.id = c.user_low JOIN users b ON b.id = c.user_high
        WHERE a.username_lower = ANY($1::text[]) AND b.username_lower = ANY($1::text[])) AS convs,
       (SELECT count(*)::int FROM direct_messages m JOIN conversations c ON c.id = m.conversation_id
        JOIN users a ON a.id = c.user_low JOIN users b ON b.id = c.user_high
        WHERE a.username_lower = ANY($1::text[]) AND b.username_lower = ANY($1::text[])) AS msgs`,
    [[dmUserC.toLowerCase(), dmUserD.toLowerCase()]]
  );
  check(
    'dm concurrent sends share one conversation and both messages',
    dmConcDb.rows[0].convs === 1 && dmConcDb.rows[0].msgs === 2,
    JSON.stringify(dmConcDb.rows[0])
  );

  // banned counterpart: hidden from list, unread badge excluded, thread/send 404
  const dmHomeBeforeBan = await page('/', dmCookieA);
  check('dm nav badge present before ban', /nav-count/.test(dmNavSeg(dmHomeBeforeBan.text)), dmNavSeg(dmHomeBeforeBan.text).slice(0, 200));
  await db.query('UPDATE users SET is_banned = true WHERE username_lower = $1', [dmUserB.toLowerCase()]);
  r = await api(`/api/messages/with/${dmUserB}`, { cookie: dmCookieA });
  check('dm thread with banned user 404', r.status === 404, JSON.stringify(r.data));
  r = await api('/api/messages', { method: 'POST', body: { to: dmUserB, body: 'x' }, cookie: dmCookieA });
  check('dm send to banned user 404', r.status === 404, JSON.stringify(r.data));
  r = await api('/api/messages/conversations', { cookie: dmCookieA });
  check(
    'dm banned conversation hidden from list',
    r.status === 200 && !(r.data?.conversations || []).some((c) => c.username === dmUserB),
    JSON.stringify((r.data?.conversations || []).map((c) => c.username))
  );
  const dmHomeBan = await page('/', dmCookieA);
  check('dm nav unread badge excludes banned sender', !/nav-count/.test(dmNavSeg(dmHomeBan.text)), dmNavSeg(dmHomeBan.text).slice(-260));

  // cleanup dm fixture data
  const dmAllLow = [dmUserA, dmUserB, dmUserC, dmUserD].map((x) => x.toLowerCase());
  await db.query(
    `DELETE FROM conversations WHERE user_low IN (SELECT id FROM users WHERE username_lower = ANY($1::text[]))
        OR user_high IN (SELECT id FROM users WHERE username_lower = ANY($1::text[]))`,
    [dmAllLow]
  );
  await db.query(
    `DELETE FROM user_blocks WHERE blocker_id IN (SELECT id FROM users WHERE username_lower = ANY($1::text[]))`,
    [dmAllLow]
  );
  await db.query('DELETE FROM users WHERE username_lower = ANY($1::text[])', [dmAllLow]);
  await db.query("DELETE FROM rate_limits WHERE key LIKE 'dm:%' OR key LIKE 'block:%' OR key LIKE 'follow:%'");

  // 21. friends (mutual-follow = friend) + stranger greeting limit + dm privacy friends
  await db.query("DELETE FROM rate_limits WHERE key LIKE 'friend%' OR key LIKE 'dm:%'");
  const frRand = Math.random().toString(36).slice(2, 8);
  const frA = `fra_${frRand}`;
  const frB = `frb_${frRand}`;
  const frC = `frc_${frRand}`;
  const frD = `frd_${frRand}`;
  const frRegister = async (name, ip) => {
    const rr = await api('/api/auth/register', {
      method: 'POST',
      body: { username: name, password: 'smoke-pass-1234' },
      headers: { 'x-forwarded-for': ip },
    });
    check(`friend register ${name} 200`, rr.status === 200 && rr.data?.ok === true, JSON.stringify(rr.data));
    return cookieFrom(rr.res, 'luntan_user');
  };
  const frCookieA = await frRegister(frA, '198.51.100.91');
  const frCookieB = await frRegister(frB, '198.51.100.92');
  const frCookieC = await frRegister(frC, '198.51.100.93');
  const frCookieD = await frRegister(frD, '198.51.100.94');
  const frApi = (name, action, cookie, headers = {}) =>
    api(`/api/friends/${name}`, { method: 'POST', body: { action }, cookie, headers });

  // guards
  r = await frApi(frB, 'request', undefined);
  check('friend request without login 401', r.status === 401);
  r = await frApi(frB, 'request', frCookieA, { Origin: 'http://evil.example' });
  check('friend request cross-origin 403', r.status === 403);
  r = await frApi(frB, 'poke', frCookieA);
  check('friend invalid action 400', r.status === 400);
  r = await frApi(frA, 'request', frCookieA);
  check('friend request self 400', r.status === 400);
  r = await frApi('no_such_user_zzz', 'request', frCookieA);
  check('friend request unknown user 404', r.status === 404);

  // profile states before any relation
  const frProfileAB = await page(`/u/${frB}`, frCookieA);
  check('profile shows add friend button', frProfileAB.status === 200 && frProfileAB.text.includes('加好友'));
  const frProfileGuest = await page(`/u/${frB}`);
  check('guest profile shows login add friend', frProfileGuest.text.includes('加好友') && frProfileGuest.text.includes('/login'));

  // A requests B
  r = await frApi(frB, 'request', frCookieA);
  check(
    'friend request sets outgoing pending and follows',
    r.status === 200 && r.data?.state?.outgoingPending === true && r.data?.state?.following === true && r.data?.state?.friend === false,
    JSON.stringify(r.data)
  );
  const frReqDb = await db.query(
    `SELECT count(*)::int AS n FROM friend_requests fr JOIN users a ON a.id=fr.from_id JOIN users b ON b.id=fr.to_id
     WHERE a.username_lower=$1 AND b.username_lower=$2`,
    [frA.toLowerCase(), frB.toLowerCase()]
  );
  check('friend request row stored', frReqDb.rows[0].n === 1);
  r = await frApi(frB, 'request', frCookieA);
  check('friend request twice idempotent pending', r.status === 200 && r.data?.state?.outgoingPending === true, JSON.stringify(r.data));
  const frReqDb2 = await db.query(
    `SELECT count(*)::int AS n FROM friend_requests fr JOIN users a ON a.id=fr.from_id JOIN users b ON b.id=fr.to_id
     WHERE a.username_lower=$1 AND b.username_lower=$2`,
    [frA.toLowerCase(), frB.toLowerCase()]
  );
  check('friend request still single row after repeat', frReqDb2.rows[0].n === 1);
  const frNotifB = await db.query(
    `SELECT count(*)::int AS n FROM notifications n JOIN users u ON u.id=n.user_id
     WHERE u.username_lower=$1 AND n.type='friend_request' AND NOT n.is_read`,
    [frB.toLowerCase()]
  );
  check('friend_request notification created deduped', frNotifB.rows[0].n === 1, JSON.stringify(frNotifB.rows[0]));

  const frProfilePending = await page(`/u/${frB}`, frCookieA);
  check('profile shows applied pending state', frProfilePending.text.includes('已申请'));
  const frProfileIncoming = await page(`/u/${frA}`, frCookieB);
  check(
    'profile shows accept/ignore for incoming request',
    frProfileIncoming.text.includes('同意') && frProfileIncoming.text.includes('忽略') && frProfileIncoming.text.includes('请求加你为好友')
  );
  const frNotifPageB = await page('/notifications', frCookieB);
  check(
    'notifications page shows friend request with actions',
    frNotifPageB.status === 200 && frNotifPageB.text.includes('请求加你为好友') && frNotifPageB.text.includes('同意') && frNotifPageB.text.includes('忽略')
  );

  // B accepts A
  r = await frApi(frA, 'accept', frCookieB);
  check(
    'friend accept makes mutual friend',
    r.status === 200 && r.data?.state?.friend === true && r.data?.state?.following === true && r.data?.state?.followsYou === true,
    JSON.stringify(r.data)
  );
  const frEdges = await db.query(
    `SELECT
       (SELECT count(*)::int FROM follows f JOIN users a ON a.id=f.follower_id JOIN users b ON b.id=f.followee_id
        WHERE a.username_lower=ANY($1::text[]) AND b.username_lower=ANY($1::text[])) AS edges,
       (SELECT count(*)::int FROM friend_requests fr JOIN users a ON a.id=fr.from_id JOIN users b ON b.id=fr.to_id
        WHERE a.username_lower=ANY($1::text[]) AND b.username_lower=ANY($1::text[])) AS reqs`,
    [[frA.toLowerCase(), frB.toLowerCase()]]
  );
  check('friend accept stores mutual follows and clears requests', frEdges.rows[0].edges === 2 && frEdges.rows[0].reqs === 0, JSON.stringify(frEdges.rows[0]));
  const frNotifA = await page('/notifications', frCookieA);
  check('requester gets friend_accept notification', frNotifA.text.includes('和你成为了好友'));
  r = await api('/api/friends');
  check('friends list API without login 401', r.status === 401);
  r = await api('/api/friends', { cookie: frCookieA });
  check(
    'friends list API returns accepted friend',
    r.status === 200 && (r.data?.friends || []).some((f) => f.username === frB),
    JSON.stringify(r.data)
  );
  const frNotifBRead = await db.query(
    `SELECT count(*)::int AS n FROM notifications n JOIN users u ON u.id=n.user_id
     WHERE u.username_lower=$1 AND n.type='friend_request' AND NOT n.is_read`,
    [frB.toLowerCase()]
  );
  check('friend_request notification marked read after accept', frNotifBRead.rows[0].n === 0, JSON.stringify(frNotifBRead.rows[0]));

  const frPageB = await page(`/u/${frA}/friends`);
  check('friends page lists mutual friend', frPageB.status === 200 && frPageB.text.includes(frB) && frPageB.text.includes('好友'));
  const frProfileCount = await page(`/u/${frA}`, frCookieB);
  check(
    'profile shows friend count link',
    frProfileCount.text.includes(`/u/${frA}/friends`) && /好友\s*(<!-- -->\s*)?1/.test(frProfileCount.text),
    frProfileCount.text.slice(Math.max(0, frProfileCount.text.indexOf('/friends') - 80), frProfileCount.text.indexOf('/friends') + 120)
  );
  r = await api('/api/auth/privacy', { method: 'POST', body: { followListVisibility: 'private' }, cookie: frCookieA });
  const frPagePrivate = await page(`/u/${frA}/friends`);
  check('private visibility hides friends list from guest', frPagePrivate.status === 200 && frPagePrivate.text.includes('没有公开好友列表'));
  await api('/api/auth/privacy', { method: 'POST', body: { followListVisibility: 'public' }, cookie: frCookieA });

  // friends can send multiple dm right away
  r = await api('/api/messages', { method: 'POST', body: { to: frB, body: '好友消息1' }, cookie: frCookieA });
  check('friend dm send 1 201 with isFriend', r.status === 201 && r.data?.isFriend === true, JSON.stringify(r.data));
  r = await api('/api/messages', { method: 'POST', body: { to: frB, body: '好友消息2' }, cookie: frCookieA });
  check('friend dm send 2 allowed 201', r.status === 201, JSON.stringify(r.data));
  r = await api('/api/messages/conversations', { cookie: frCookieA });
  check('conversation item reports isFriend true', r.data?.conversations?.[0]?.isFriend === true, JSON.stringify(r.data?.conversations?.[0]));
  r = await api(`/api/messages/with/${frB}`, { cookie: frCookieA });
  check('thread reports isFriend true', r.data?.thread?.isFriend === true && r.data?.thread?.canSend === true, JSON.stringify(r.data?.thread?.canSend));

  // B removes A: bilateral解除
  r = await frApi(frA, 'remove', frCookieB);
  check(
    'remove friend bilateral',
    r.status === 200 && r.data?.state?.friend === false && r.data?.state?.following === false && r.data?.state?.followsYou === false,
    JSON.stringify(r.data)
  );
  const frEdgesAfter = await db.query(
    `SELECT count(*)::int AS n FROM follows f JOIN users a ON a.id=f.follower_id JOIN users b ON b.id=f.followee_id
     WHERE a.username_lower=ANY($1::text[]) AND b.username_lower=ANY($1::text[])`,
    [[frA.toLowerCase(), frB.toLowerCase()]]
  );
  check('remove friend deletes both follow edges', frEdgesAfter.rows[0].n === 0, JSON.stringify(frEdgesAfter.rows[0]));
  const frPageEmpty = await page(`/u/${frA}/friends`);
  check(
    'friends page empty after remove',
    frPageEmpty.status === 200 && frPageEmpty.text.includes('还没有好友') && !frPageEmpty.text.includes(frB),
    frPageEmpty.text.slice(0, 200)
  );

  // stranger limit on existing conversation (A sent 2, B never replied)
  r = await api('/api/messages', { method: 'POST', body: { to: frB, body: '非好友继续发' }, cookie: frCookieA });
  check('stranger limit blocks second message before reply 403', r.status === 403 && String(r.data?.error).includes('好友'), JSON.stringify(r.data));
  r = await api(`/api/messages/with/${frB}`, { cookie: frCookieA });
  check(
    'thread shows stranger limit reason',
    r.status === 200 && r.data?.thread?.canSend === false && r.data?.thread?.isFriend === false && String(r.data?.thread?.reason).includes('1 条'),
    JSON.stringify(r.data?.thread)
  );
  r = await api('/api/messages', { method: 'POST', body: { to: frA, body: 'B回复解锁' }, cookie: frCookieB });
  check('stranger recipient reply allowed 201', r.status === 201, JSON.stringify(r.data));
  r = await api('/api/messages', { method: 'POST', body: { to: frB, body: '解锁后继续聊' }, cookie: frCookieA });
  check('conversation unlocked after reply 201', r.status === 201, JSON.stringify(r.data));
  r = await api('/api/messages/conversations', { cookie: frCookieA });
  const frConvB = (r.data?.conversations || []).find((c) => c.username === frB);
  check('non-friend conversation reports isFriend false', frConvB && frConvB.isFriend === false, JSON.stringify(frConvB));

  // fresh stranger C: first greeting allowed, second blocked, reply unlocks
  r = await api('/api/messages', { method: 'POST', body: { to: frC, body: '第一条打招呼' }, cookie: frCookieA });
  check('stranger first greeting 201', r.status === 201, JSON.stringify(r.data));
  r = await api('/api/messages', { method: 'POST', body: { to: frC, body: '第二条应被拦' }, cookie: frCookieA });
  check('stranger second message before reply 403', r.status === 403, JSON.stringify(r.data));
  r = await api(`/api/messages/with/${frA}`, { cookie: frCookieC });
  check('recipient can still reply to greeting', r.status === 200 && r.data?.thread?.canSend === true, JSON.stringify(r.data?.thread?.canSend));
  r = await api('/api/messages', { method: 'POST', body: { to: frA, body: 'C回复' }, cookie: frCookieC });
  check('stranger C reply 201', r.status === 201, JSON.stringify(r.data));
  r = await api('/api/messages', { method: 'POST', body: { to: frC, body: '解锁第二条' }, cookie: frCookieA });
  check('stranger unlocked after reply 201', r.status === 201, JSON.stringify(r.data));

  // auto friend when target already follows me
  r = await api(`/api/users/${frA}/follow`, { method: 'POST', body: {}, cookie: frCookieC, headers: { 'x-forwarded-for': '198.51.100.95' } });
  check('C follows A fixture 200', r.status === 200, JSON.stringify(r.data));
  r = await frApi(frC, 'request', frCookieA);
  check('request auto-accepts when target follows me', r.status === 200 && r.data?.state?.friend === true, JSON.stringify(r.data));
  const frPendAfterAuto = await db.query(
    `SELECT count(*)::int AS n FROM friend_requests fr JOIN users a ON a.id=fr.from_id JOIN users b ON b.id=fr.to_id
     WHERE a.username_lower=ANY($1::text[]) AND b.username_lower=ANY($1::text[])`,
    [[frA.toLowerCase(), frC.toLowerCase()]]
  );
  check('no pending request left after auto friend', frPendAfterAuto.rows[0].n === 0);

  // ignore & cancel & 回关 flow with fresh D
  r = await frApi(frA, 'request', frCookieD);
  check('D requests A pending 200', r.status === 200 && r.data?.state?.outgoingPending === true, JSON.stringify(r.data));
  r = await api('/api/friends', { cookie: frCookieA });
  check(
    'friends list API returns incoming request',
    r.status === 200 && (r.data?.incoming || []).some((f) => f.username === frD),
    JSON.stringify(r.data)
  );
  const frMsgPageA = await page('/messages', frCookieA);
  const frMsgTabs = frMsgPageA.text.slice(frMsgPageA.text.indexOf('dm-side-tabs'), frMsgPageA.text.indexOf('dm-side-tabs') + 900);
  check(
    'messages page shows friends tab with pending badge',
    frMsgPageA.status === 200 && frMsgPageA.text.includes('dm-side-tabs') && frMsgTabs.includes('好友') && /nav-count[^>]*>\s*1\s*</.test(frMsgTabs),
    frMsgTabs.slice(0, 300)
  );
  r = await frApi(frD, 'ignore', frCookieA);
  check(
    'ignore clears incoming pending keeps follow',
    r.status === 200 && r.data?.state?.incomingPending === false && r.data?.state?.friend === false && r.data?.state?.followsYou === true,
    JSON.stringify(r.data)
  );
  const frReqGone = await db.query(
    `SELECT count(*)::int AS n FROM friend_requests fr JOIN users a ON a.id=fr.from_id JOIN users b ON b.id=fr.to_id
     WHERE a.username_lower=$1 AND b.username_lower=$2`,
    [frD.toLowerCase(), frA.toLowerCase()]
  );
  check('ignore deletes friend request row', frReqGone.rows[0].n === 0);
  const frProfileBack = await page(`/u/${frD}`, frCookieA);
  check('profile shows follow-back button after ignore', frProfileBack.text.includes('回关'));
  r = await frApi(frD, 'request', frCookieA);
  check('follow-back makes friend immediately', r.status === 200 && r.data?.state?.friend === true, JSON.stringify(r.data));
  r = await frApi(frD, 'remove', frCookieA);
  check('remove D/A friend 200', r.status === 200 && r.data?.state?.friend === false, JSON.stringify(r.data));

  // cancel outgoing pending keeps follow
  r = await frApi(frB, 'request', frCookieD);
  check('D requests B pending fixture', r.status === 200 && r.data?.state?.outgoingPending === true, JSON.stringify(r.data));
  r = await frApi(frB, 'cancel', frCookieD);
  check(
    'cancel outgoing request keeps follow',
    r.status === 200 && r.data?.state?.outgoingPending === false && r.data?.state?.following === true && r.data?.state?.friend === false,
    JSON.stringify(r.data)
  );

  // dm privacy friends option
  r = await api('/api/auth/privacy', { method: 'POST', body: { dmVisibility: 'friends' }, cookie: frCookieC });
  check('dm privacy friends accepted', r.status === 200 && r.data?.dmVisibility === 'friends', JSON.stringify(r.data));
  r = await api('/api/auth/privacy', { method: 'POST', body: { dmVisibility: 'bogus' }, cookie: frCookieC });
  check('dm privacy invalid value 400', r.status === 400);
  r = await api('/api/messages', { method: 'POST', body: { to: frC, body: '非好友不该送达' }, cookie: frCookieB });
  check('dm privacy friends rejects non-friend 403', r.status === 403, JSON.stringify(r.data));
  r = await api('/api/messages', { method: 'POST', body: { to: frC, body: '好友可以送达' }, cookie: frCookieA });
  check('dm privacy friends allows friend 201', r.status === 201, JSON.stringify(r.data));
  const frSettings = await page('/account/settings', frCookieC);
  check('settings page shows friends dm option', frSettings.status === 200 && frSettings.text.includes('仅好友'));
  await api('/api/auth/privacy', { method: 'POST', body: { dmVisibility: 'all' }, cookie: frCookieC });

  // cleanup friends fixtures
  const frLows = [frA, frB, frC, frD].map((x) => x.toLowerCase());
  await db.query(
    `DELETE FROM conversations WHERE user_low IN (SELECT id FROM users WHERE username_lower = ANY($1::text[]))
        OR user_high IN (SELECT id FROM users WHERE username_lower = ANY($1::text[]))`,
    [frLows]
  );
  await db.query('DELETE FROM users WHERE username_lower = ANY($1::text[])', [frLows]);
  await db.query("DELETE FROM rate_limits WHERE key LIKE 'friend%' OR key LIKE 'dm:%' OR key LIKE 'follow:%'");
} finally {
  await db.end();
}

console.log(`\n${pass} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
