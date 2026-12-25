// Walks through templates/nest-next while its demo runs:  node test/template-flow.ts http://localhost:3000
import assert from 'node:assert/strict';

const base = process.argv[2] ?? 'http://localhost:3000';

/** A browser with its own cookies. */
function browser() {
  const jar = new Map<string, string>();
  return async (path: string, init: RequestInit = {}) => {
    const cookie = [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
    const res = await fetch(new URL(path, base), { ...init, redirect: 'manual', headers: { ...init.headers, cookie } });
    for (const c of res.headers.getSetCookie()) {
      const [, name = '', value = ''] = /^([^=]+)=([^;]*)/.exec(c) ?? [];
      assert.match(c, /httponly/i, `${name} can be read by scripts`);
      if (value) jar.set(name, value);
      else jar.delete(name);
    }
    return { status: res.status, to: res.headers.get('location') ?? '', body: (await res.text()).replaceAll('<!-- -->', '') };
  };
}
const send = (body: object) => ({ method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
const REQUEST = { address: 'บ้าน', subject: 'ไฟดับ', detail: 'หน้าบ้านไฟดับ' };

/** Login, then the QR page of the mock, then consent on "the phone". Returns the callback URL. */
async function throughThaID(go: ReturnType<typeof browser>, person: string) {
  const { to } = await go('/api/login');
  const id = /mock\/app\?id=(\w+)/.exec(await (await fetch(to)).text())![1];
  const mock = new URL(to).origin;
  await fetch(`${mock}/mock/app?id=${id}`, { method: 'POST', body: new URLSearchParams({ person }) });
  return (await fetch(`${mock}/mock/done?id=${id}`, { redirect: 'manual' })).headers.get('location')!;
}

const tokenOf = async (go: ReturnType<typeof browser>) => (JSON.parse((await go('/api/me')).body) as { formToken: string }).formToken;

const go = browser();
assert.match((await go('/request')).body, /ยืนยันตัวตนด้วย ThaID<\/a>/);
assert.equal((await go('/api/requests', send(REQUEST))).status, 401);
const callback = await throughThaID(go, '0');
assert.match(callback, /\/callback\?/);
assert.match((await go(callback)).to, /\/request$/);
const form = (await go('/request')).body;
assert.match(form, /นายสมชาย ทดสอบ/);
assert.match(form, /x-xxxx-xxxxx-01-9/);
assert.match(form, /99\/1 หมู่ที่ 1/);
assert.doesNotMatch(form + (await go('/api/me')).body, /0000000000019|access_token/, 'the browser gets more than it needs');
console.log('ok identity');

const formToken = await tokenOf(go);
assert.equal((await go('/api/requests', send(REQUEST))).status, 409, 'a form from another site');
assert.equal((await go('/api/logout', { method: 'POST' })).status, 409);
const sent = await go('/api/requests', send({ ...REQUEST, formToken, pid: '1111111111111' }));
assert.equal(sent.status, 201);
assert.match(sent.body, /"reference":"[0-9A-F]{8}"/);
assert.match(sent.body, /x-xxxx-xxxxx-01-9/, 'the request must carry the citizen ID from ThaID');
assert.equal((await go('/api/requests', send({ ...REQUEST, formToken, detail: ' ' }))).status, 400);
assert.equal((await go('/api/requests', send({ ...REQUEST, formToken, subject: ['x'] }))).status, 400);
assert.match((await go(callback)).to, /error=state/, 'a callback worked twice');

// Switching user in another tab: the form that is still open must not be sent in the new name.
await go(await throughThaID(go, '1'));
assert.equal((await go('/api/requests', send({ ...REQUEST, formToken }))).status, 409);

const waiting = await throughThaID(go, '0');
await go('/api/logout', { method: 'POST', body: new URLSearchParams({ formToken: await tokenOf(go) }) });
assert.match((await go(waiting)).to, /error=state/, 'a login that was waiting came back after logging out');
assert.equal((await go('/api/me')).status, 401);
console.log('ok request and logout');

const other = browser();
await other(await throughThaID(other, '1'));
assert.match((await other('/request')).body, /12 ถนนทดสอบ/, 'an address that is an object');
const third = browser();
assert.match((await third(await throughThaID(browser(), '0'))).to, /error=state/, 'a callback worked in another browser');
assert.match((await third(await throughThaID(third, 'deny'))).to, /error=denied/);
assert.match((await third('/request?error=denied')).body, /ยกเลิก/);
console.log('ok refusals');
