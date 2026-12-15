import fs from 'node:fs';

const ENV_FILE = process.env.ENV_FILE || '/opt/luntan/.env';
const env = {};
for (const line of fs.readFileSync(ENV_FILE, 'utf8').split(/\r?\n/)) {
  const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)=(.*)$/);
  if (m) env[m[1]] = m[2];
}
const BASE = process.env.SMOKE_BASE || 'http://127.0.0.1:3458';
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
function cookieFrom(res, name) {
  if (typeof res.headers.getSetCookie === 'function') {
    const c = res.headers.getSetCookie().find((x) => x.startsWith(name + '='));
    return c ? c.split(';')[0] : '';
  }
  const single = res.headers.get('set-cookie') || '';
  return single.includes(name + '=') ? single.split(';')[0] : '';
}

const r1 = await api('/api/health');
check('health 200 db up', r1.status === 200 && r1.data?.db === 'up');
check('home 200', (await page('/')).status === 200);

let r = await api('/api/topics', { method: 'POST', body: { categoryId: 1, authorName: 't', title: '标题测试', body: 'x' } });
check('create without passcode 403', r.status === 403);
r = await api('/api/topics', { method: 'POST', body: { categoryId: 1, authorName: 't', title: '标题测试', body: 'x', passcode: 'bad' } });
check('wrong passcode 403', r.status === 403);
r = await api('/api/topics', {
  method: 'POST',
  body: { categoryId: 1, authorName: 't', title: '标题测试', body: 'x', passcode: env.POST_PASSCODE },
  headers: { Origin: 'https://evil.example' },
});
check('cross-origin 403', r.status === 403);

r = await api('/api/topics', {
  method: 'POST',
  body: { categoryId: 1, authorName: '生产冒烟', title: '生产冒烟测试帖', body: '正文内容', passcode: env.POST_PASSCODE },
});
check('create topic 201', r.status === 201 && r.data?.id, JSON.stringify(r.data));
const topicId = r.data?.id;
const passCookie = cookieFrom(r.res, 'luntan_pass');
check('pass cookie set', !!passCookie);
check('topic page shows content', (await page(`/t/${topicId}`)).text.includes('生产冒烟测试帖'));

r = await api(`/api/topics/${topicId}/replies`, { method: 'POST', body: { authorName: '冒烟乙', body: '生产冒烟回复' }, cookie: passCookie });
check('reply 201 count=1', r.status === 201 && r.data?.replyCount === 1);
const replyId = r.data?.id;
r = await api(`/api/topics/${topicId}/replies`, { method: 'POST', body: { authorName: '冒烟丙', body: '无口令' } });
check('reply without pass 403', r.status === 403);

r = await api('/api/admin/login', { method: 'POST', body: { password: 'wrong' } });
check('admin wrong pw 401', r.status === 401);
r = await api('/api/admin/login', { method: 'POST', body: { password: env.ADMIN_PASSWORD } });
const adminCookie = cookieFrom(r.res, 'luntan_admin');
check('admin login 200', r.status === 200 && !!adminCookie);
check('admin page lists topic', (await page('/admin', adminCookie)).text.includes('生产冒烟测试帖'));

r = await api(`/api/topics/${topicId}`, { method: 'PATCH', body: { action: 'lock' }, cookie: adminCookie });
check('admin lock 200', r.status === 200);
r = await api(`/api/topics/${topicId}/replies`, { method: 'POST', body: { authorName: '乙', body: '锁后' }, cookie: passCookie });
check('locked reply 403', r.status === 403);
r = await api(`/api/topics/${topicId}`, { method: 'PATCH', body: { action: 'unlock' }, cookie: adminCookie });
check('admin unlock 200', r.status === 200);
r = await api(`/api/replies/${replyId}`, { method: 'PATCH', body: { action: 'delete' }, cookie: adminCookie });
check('admin delete reply 200', r.status === 200);
r = await api(`/api/topics/${topicId}`, { method: 'PATCH', body: { action: 'delete' }, cookie: adminCookie });
check('admin delete topic 200', r.status === 200);
check('deleted topic 404', (await page(`/t/${topicId}`)).status === 404);

console.log(`\n${pass} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
