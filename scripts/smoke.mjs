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
  r = await api('/api/admin/login', { method: 'POST', body: { password: process.env.ADMIN_PASSWORD } });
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
  r = await api('/api/topics', { method: 'POST', body: { categoryId: cat.id, authorName: '自定义词测试', title: '自定义词测试帖2', body: '含有 测试脏词甲乙丙 哦' } });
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
  r = await api('/api/admin/login', { method: 'POST', body: { password: process.env.ADMIN_PASSWORD } });
  const adminCookie2 = r.res.headers.getSetCookie()[0].split(';')[0];
  check('second admin session created', r.status === 200 && adminCookie2 && adminCookie2 !== adminCookie);
  r = await api('/api/admin/logout', { method: 'POST', body: { all: true }, cookie: adminCookie2 });
  check('logout all 200', r.status === 200);
  r = await api(`/api/topics/${topicB}`, { method: 'PATCH', body: { action: 'pin' }, cookie: adminCookie });
  check('old session revoked after logout-all 403', r.status === 403, JSON.stringify(r.data));
  r = await api(`/api/topics/${topicB}`, { method: 'PATCH', body: { action: 'pin' }, cookie: adminCookie2 });
  check('second session also revoked 403', r.status === 403);
  r = await api('/api/admin/login', { method: 'POST', body: { password: process.env.ADMIN_PASSWORD } });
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
} finally {
  await db.end();
}

console.log(`\n${pass} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
