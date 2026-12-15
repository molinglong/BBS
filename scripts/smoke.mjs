import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
for (const line of fs.readFileSync(path.join(root, '.env.local'), 'utf8').split(/\r?\n/)) {
  const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
  if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2];
}

const BASE = process.env.SMOKE_BASE || 'http://127.0.0.1:3457';
let pass = 0;
let failed = 0;
let passCookie = '';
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
  const res = await fetch(BASE + p, {
    method,
    headers: {
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(cookie ? { Cookie: cookie } : {}),
      ...headers,
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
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
  const cat = (await db.query("SELECT id FROM categories WHERE slug = 'general'")).rows[0];

  // 1. health & pages
  let r = await api('/api/health');
  check('health 200 db up', r.status === 200 && r.data?.ok === true && r.data?.db === 'up');
  let h = await page('/');
  check('home 200 with boards', h.status === 200 && h.text.includes('综合') && h.text.includes('技术'));
  check('new page 200', (await page('/new')).status === 200);
  check('admin page 200 login form', (await page('/admin')).text.includes('管理口令'));

  // 2. passcode gate
  r = await api('/api/topics', { method: 'POST', body: { categoryId: cat.id, authorName: '甲', title: '正常标题', body: 'x' } });
  check('create without passcode 403', r.status === 403 && !r.data?.ok, JSON.stringify(r.data));
  r = await api('/api/topics', { method: 'POST', body: { categoryId: cat.id, authorName: '甲', title: '正常标题', body: 'x', passcode: 'wrong-passcode' } });
  check('create with wrong passcode 403', r.status === 403);
  r = await api('/api/topics', {
    method: 'POST',
    body: { categoryId: cat.id, authorName: '甲', title: '正常标题', body: 'x', passcode: process.env.POST_PASSCODE },
    headers: { Origin: 'https://evil.example' },
  });
  check('cross-origin rejected 403', r.status === 403 && r.data?.error === '请求来源不合法', JSON.stringify(r.data));

  // 3. validation
  r = await api('/api/topics', { method: 'POST', body: { categoryId: cat.id, authorName: '甲', title: 'a', body: 'x', passcode: process.env.POST_PASSCODE } });
  check('short title rejected 400', r.status === 400 && r.data?.ok === false, JSON.stringify(r.data));
  r = await api('/api/topics', { method: 'POST', body: { categoryId: cat.id, authorName: '', title: '正常标题', body: 'x', passcode: process.env.POST_PASSCODE } });
  check('empty username rejected 400', r.status === 400);
  r = await api('/api/topics', { method: 'POST', body: { categoryId: 999999, authorName: '甲', title: '正常标题', body: 'x', passcode: process.env.POST_PASSCODE } });
  check('bad category rejected 400', r.status === 400);

  // 4. create topic with passcode -> cookie
  r = await api('/api/topics', {
    method: 'POST',
    body: { categoryId: cat.id, authorName: '测试员甲', title: '冒烟测试帖A', body: '第一行\n第二行 <b>粗体不解析</b>', passcode: process.env.POST_PASSCODE },
  });
  check('create topic 201', r.status === 201 && r.data?.ok && r.data?.id && r.data?.editToken, JSON.stringify(r.data));
  const topicA = r.data.id;
  const tokenA = r.data.editToken;
  const passSet = r.res.headers.getSetCookie().find((c) => c.startsWith('luntan_pass='));
  check('create topic sets pass cookie', !!passSet);
  if (passSet) passCookie = passSet.split(';')[0];

  let p = await page(`/t/${topicA}`);
  check('topic page 200 renders', p.status === 200 && p.text.includes('冒烟测试帖A') && p.text.includes('测试员甲'));
  check('html escaped in body', p.text.includes('&lt;b&gt;粗体不解析&lt;/b&gt;') && !p.text.includes('<b>粗体不解析</b>'));
  check('pass cookie hides passcode field', (await page('/new', passCookie)).text.includes('发新帖') && !(await page('/new', passCookie)).text.includes('发帖口令'));

  // 5. reply with pass cookie (no passcode in body)
  r = await api(`/api/topics/${topicA}/replies`, {
    method: 'POST',
    body: { authorName: '测试员乙', body: '这是第一条回复' },
    cookie: passCookie,
  });
  check('create reply 201 count=1', r.status === 201 && r.data?.ok && r.data?.replyCount === 1, JSON.stringify(r.data));
  const reply1 = r.data.id;
  const reply1Token = r.data.editToken;
  r = await api(`/api/topics/${topicA}/replies`, { method: 'POST', body: { authorName: '乙', body: '无口令回复' } });
  check('reply without pass 403', r.status === 403);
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

  // 7. xss
  r = await api('/api/topics', {
    method: 'POST',
    body: { categoryId: cat.id, authorName: 'xss', title: 'xss <img src=x onerror=alert(1)>', body: '<script>alert(1)</script>' },
    cookie: passCookie,
  });
  check('create topic via pass cookie 201', r.status === 201);
  const topicB = r.data.id;
  const tokenB = r.data.editToken;
  p = await page(`/t/${topicB}`);
  check('xss escaped', p.text.includes('&lt;script&gt;alert(1)&lt;/script&gt;') && !p.text.includes('<img src=x onerror=alert(1)>'));

  // 8. admin login
  r = await api('/api/admin/login', { method: 'POST', body: { password: 'definitely-wrong' } });
  check('admin wrong password 401', r.status === 401);
  r = await api('/api/admin/login', { method: 'POST', body: { password: process.env.ADMIN_PASSWORD } });
  check('admin login 200 with cookie', r.status === 200 && r.res.headers.getSetCookie().some((c) => c.startsWith('luntan_admin=')));
  const adminCookie = r.res.headers.getSetCookie()[0].split(';')[0];
  const adminPage = await page('/admin', adminCookie);
  check('admin page lists topics', adminPage.status === 200 && adminPage.text.includes('冒烟测试帖A'));

  // 9. admin actions
  r = await api(`/api/topics/${topicA}`, { method: 'PATCH', body: { action: 'lock' }, cookie: adminCookie });
  check('admin lock 200', r.status === 200);
  r = await api(`/api/topics/${topicA}/replies`, { method: 'POST', body: { authorName: '乙', body: '锁后回复' }, cookie: passCookie });
  check('reply to locked 403', r.status === 403);
  r = await api(`/api/topics/${topicA}`, { method: 'PATCH', body: { action: 'unlock' }, cookie: adminCookie });
  check('admin unlock 200', r.status === 200);
  r = await api(`/api/topics/${topicA}`, { method: 'PATCH', body: { action: 'pin' }, cookie: adminCookie });
  check('admin pin 200', r.status === 200);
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

  // 11. author delete own reply
  r = await api(`/api/topics/${topicA}/replies`, { method: 'POST', body: { authorName: '测试员丙', body: '待删除的回复' }, cookie: passCookie });
  const reply2 = r.data.id;
  const reply2Token = r.data.editToken;
  r = await api(`/api/replies/${reply2}`, { method: 'PATCH', body: { action: 'delete', editToken: reply2Token } });
  check('author delete reply 200', r.status === 200);
  dbRow = (await db.query('SELECT reply_count FROM topics WHERE id = $1', [topicA])).rows[0];
  check('reply_count back to 0 after author delete', dbRow.reply_count === 0);

  // 12. edit window expiry
  r = await api(`/api/topics/${topicA}/replies`, { method: 'POST', body: { authorName: '测试员丁', body: '过期编辑测试' }, cookie: passCookie });
  const reply3 = r.data.id;
  const reply3Token = r.data.editToken;
  await db.query("UPDATE replies SET created_at = now() - interval '16 minutes' WHERE id = $1", [reply3]);
  r = await api(`/api/replies/${reply3}`, { method: 'PATCH', body: { editToken: reply3Token, body: '过期还想改' } });
  check('expired edit rejected 403', r.status === 403);
  r = await api(`/api/replies/${reply3}`, { method: 'PATCH', body: { action: 'delete', editToken: reply3Token } });
  check('expired delete rejected 403', r.status === 403);
  r = await api(`/api/replies/${reply3}`, { method: 'PATCH', body: { action: 'delete' }, cookie: adminCookie });
  check('admin can delete expired reply', r.status === 200);

  // 13. author delete topic & admin restore
  r = await api(`/api/topics/${topicB}`, { method: 'PATCH', body: { action: 'delete', editToken: tokenB } });
  check('author delete topic 200', r.status === 200);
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
  for (let i = 0; i < 31; i++) {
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

  // cleanup test topics
  for (const id of [topicA, topicB]) {
    await api(`/api/topics/${id}`, { method: 'PATCH', body: { action: 'delete' }, cookie: adminCookie });
  }
} finally {
  await db.end();
}

console.log(`\n${pass} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
