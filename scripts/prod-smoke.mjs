import fs from 'node:fs';

const ENV_FILE = process.env.ENV_FILE || '/opt/luntan/.env';
const env = {};
for (const line of fs.readFileSync(ENV_FILE, 'utf8').split(/\r?\n/)) {
  const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)=(.*)$/);
  if (m) env[m[1]] = m[2];
}
const BASE = process.env.SMOKE_BASE || 'http://127.0.0.1:3458';
const SMOKE_TOKEN = env.CAP_SMOKE_TOKEN || process.env.CAP_SMOKE_TOKEN || '';
if (!SMOKE_TOKEN) {
  console.error('CAP_SMOKE_TOKEN missing in', ENV_FILE);
  process.exit(1);
}
const RUN = 'smk' + Math.random().toString(36).slice(2, 8);
const TITLE = `生产冒烟测试帖-${RUN}`;
const REPLY = `生产冒烟回复-${RUN}`;
const SENS_REPLY = `敏感回复 0000-qq.cn ${RUN}`;
console.log(`SMOKE_MARKER=${RUN}`);
console.log(`SMOKE_CLEANUP_SQL=DELETE FROM topics WHERE title = '${TITLE}'; DELETE FROM replies WHERE body LIKE '%${RUN}%';`);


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
async function adminLogin(password, secretRaw = env.ADMIN_TOTP_SECRET) {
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
    payload = { hp: '', elapsedMs: 1500, ...body };
  }
  const res = await fetch(BASE + p, {
    method,
    headers: {
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(cookie ? { Cookie: cookie } : {}),
      'x-luntan-smoke': SMOKE_TOKEN,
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
function cookieFrom(res, name) {
  if (typeof res.headers.getSetCookie === 'function') {
    const c = res.headers.getSetCookie().find((x) => x.startsWith(name + '='));
    return c ? c.split(';')[0] : '';
  }
  const single = res.headers.get('set-cookie') || '';
  return single.includes(name + '=') ? single.split(';')[0] : '';
}
function rawCookieFrom(res, name) {
  if (typeof res.headers.getSetCookie === 'function') {
    return res.headers.getSetCookie().find((x) => x.startsWith(name + '=')) || '';
  }
  return res.headers.get('set-cookie') || '';
}

const r1 = await api('/api/health');
check('health 200 db up', r1.status === 200 && r1.data?.db === 'up');

const home = await fetch(BASE + '/');
check('home 200', home.status === 200);
const hdr = (k) => home.headers.get(k.toLowerCase()) || '';
check('CSP header present', hdr('content-security-policy').includes("default-src 'self'"));
check('HSTS header present', hdr('strict-transport-security').includes('max-age='));
check('Permissions-Policy present', hdr('permissions-policy').includes('camera=()'));
check('X-Frame-Options DENY', hdr('x-frame-options') === 'DENY');
const homeText = await home.text();
check('home sort tabs present', ['最新回复', '最新发布', '回复最多', '浏览最多'].every((s) => homeText.includes(s)));
check('home search box present', homeText.includes('class="search-box') && homeText.includes('action="/search"'));
const searchRes = await fetch(BASE + '/search?q=' + encodeURIComponent('测试'));
check('search page 200', searchRes.status === 200 && (await searchRes.text()).includes('搜索'));

let r = await api('/api/topics', {
  method: 'POST',
  body: { categoryId: 1, authorName: 't', title: '标题测试', body: 'x' },
  headers: { Origin: 'https://evil.example' },
});
check('cross-origin 403', r.status === 403);

const noCap = await fetch(BASE + '/api/topics', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ categoryId: 1, authorName: 't', title: '标题测试', body: 'x', hp: '', elapsedMs: 1500 }),
});
check('post without cap token rejected 400', noCap.status === 400);
const capChal = await fetch(BASE + '/api/cap/challenge', { method: 'POST' });
const capChalJson = await capChal.json().catch(() => ({}));
check(
  'cap challenge endpoint ok',
  capChal.status === 200 && typeof capChalJson.token === 'string' && capChalJson.format === 2 && Array.isArray(capChalJson.challenges)
);

r = await api('/api/topics', {
  method: 'POST',
  body: { categoryId: 1, authorName: 't', title: '标题测试', body: 'x', hp: 'spam' },
  headers: { 'x-forwarded-for': '198.51.100.201' },
});
check('honeypot 400', r.status === 400);

r = await api('/api/topics', {
  method: 'POST',
  body: { categoryId: 1, authorName: `冒烟测试员-${RUN}`, title: TITLE, body: `正文内容 ${RUN}` },
});
check('create topic 201', r.status === 201 && r.data?.id, JSON.stringify(r.data));
const topicId = r.data?.id;
const authorTopicToken = r.data?.editToken;
check('topic page shows content', (await page(`/t/${topicId}`)).text.includes(TITLE));

r = await api(`/api/topics/${topicId}/replies`, { method: 'POST', body: { authorName: `冒烟乙-${RUN}`, body: REPLY } });
check('reply 201 count=1', r.status === 201 && r.data?.replyCount === 1);
const replyId = r.data?.id;
const authorReplyToken = r.data?.editToken;

r = await api(`/api/topics/${topicId}`, { method: 'PATCH', body: { action: 'delete', editToken: authorTopicToken } });
check('author delete topic 403', r.status === 403 && r.data?.error === '仅管理员可删除', JSON.stringify(r.data));
r = await api(`/api/replies/${replyId}`, { method: 'PATCH', body: { action: 'delete', editToken: authorReplyToken } });
check('author delete reply 403', r.status === 403 && r.data?.error === '仅管理员可删除', JSON.stringify(r.data));
check('topic still visible after rejected delete', (await page(`/t/${topicId}`)).status === 200);

r = await api('/api/admin/login', { method: 'POST', body: { password: 'wrong' } });
check('admin wrong pw 401', r.status === 401);
r = await adminLogin(env.ADMIN_PASSWORD);
const adminCookie = cookieFrom(r.res, 'luntan_admin');
check('admin login 200', r.status === 200 && !!adminCookie);
if (BASE.startsWith('https://')) {
  check('admin cookie has Secure flag', /;\s*Secure/i.test(rawCookieFrom(r.res, 'luntan_admin')), rawCookieFrom(r.res, 'luntan_admin'));
}
check('admin page lists topic', (await page('/admin', adminCookie)).text.includes(TITLE));

r = await api(`/api/topics/${topicId}`, { method: 'PATCH', body: { action: 'lock' }, cookie: adminCookie });
check('admin lock 200', r.status === 200);
r = await api(`/api/topics/${topicId}/replies`, { method: 'POST', body: { authorName: '乙', body: '锁后' } });
check('locked reply 403', r.status === 403);
r = await api(`/api/topics/${topicId}`, { method: 'PATCH', body: { action: 'unlock' }, cookie: adminCookie });
check('admin unlock 200', r.status === 200);

// lexicon pending flow
r = await api(`/api/topics/${topicId}`, { method: 'PATCH', body: { editToken: authorTopicToken, title: TITLE, body: `编辑含 0000-qq.cn ${RUN}` } });
check('sensitive edit returns pending', r.status === 200 && r.data?.pending === true, JSON.stringify(r.data));
check('pending topic hidden from visitors', (await page(`/t/${topicId}`)).text.includes('正在审核中'));
check('admin pending queue lists topic', (await page('/admin', adminCookie)).text.includes('待审帖'));
r = await api(`/api/topics/${topicId}`, { method: 'PATCH', body: { action: 'approve' }, cookie: adminCookie });
check('admin approve topic 200', r.status === 200);
check('approved topic visible again', (await page(`/t/${topicId}`)).text.includes(`编辑含 0000-qq.cn`));

r = await api(`/api/topics/${topicId}/replies`, { method: 'POST', body: { authorName: `乙-${RUN}`, body: SENS_REPLY } });
check('sensitive reply pending', r.status === 201 && r.data?.pending === true, JSON.stringify(r.data));
const pendingReply = r.data?.id;
r = await api(`/api/replies/${pendingReply}`, { method: 'PATCH', body: { action: 'approve' }, cookie: adminCookie });
check('admin approve reply 200', r.status === 200);
check('approved reply visible', (await page(`/t/${topicId}`)).text.includes('敏感回复'));
r = await api(`/api/replies/${pendingReply}`, { method: 'PATCH', body: { action: 'delete' }, cookie: adminCookie });
check('admin delete approved reply 200', r.status === 200);

r = await api(`/api/replies/${replyId}`, { method: 'PATCH', body: { action: 'delete' }, cookie: adminCookie });
check('admin delete reply 200', r.status === 200);
r = await api(`/api/topics/${topicId}`, { method: 'PATCH', body: { action: 'delete' }, cookie: adminCookie });
check('admin delete topic 200', r.status === 200);
check('deleted topic 404', (await page(`/t/${topicId}`)).status === 404);

console.log(`\n${pass} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
