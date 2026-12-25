// Walks through a login on a running example, like a browser would:  node test/login-flow.ts http://localhost:3000
import assert from 'node:assert/strict';

const base = process.argv[2] ?? 'http://localhost:3000';
const jar = new Map<string, string>();

async function go(path: string, init: RequestInit = {}) {
  const res = await fetch(new URL(path, base), { ...init, redirect: 'manual', headers: { cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; ') } });
  for (const c of res.headers.getSetCookie()) {
    const [, name = '', value = ''] = /^([^=]+)=([^;]*)/.exec(c) ?? [];
    if (value && !/max-age=0\b/i.test(c)) {
      assert.match(c, /httponly/i, `${name} can be read by scripts`);
      jar.set(name, value);
    } else jar.delete(name);
  }
  return { status: res.status, to: res.headers.get('location') ?? '', body: await res.text() };
}

/** Presses the login button and picks someone on the mock's page. Returns the callback URL. */
async function throughThaID(person: string): Promise<string> {
  const { to } = await go('/login');
  const res = await fetch(`${to}&mock_person=${person}`, { redirect: 'manual' });
  return res.headers.get('location')!;
}

assert.match((await go('/')).body, /เข้าสู่ระบบด้วย ThaID/);

const callback = await throughThaID('0');
const stolen = new Map(jar);
assert.equal((await go(callback)).to, '/');
const home = (await go('/')).body.replaceAll('<!-- -->', '');
assert.match(home, /นายสมชาย ทดสอบ/);
assert.match(home, /x-xxxx-xxxxx-01-9/);
assert.doesNotMatch(home, /0000000000019/, 'the page shows the whole citizen ID');
console.log('ok login');

assert.equal((await go('/logout')).status >= 400, true, 'logout must not work with GET');
await go('/logout', { method: 'POST' });
assert.match((await go('/')).body, /เข้าสู่ระบบด้วย ThaID/);
console.log('ok logout');

stolen.forEach((v, k) => jar.set(k, v));
assert.match((await go(callback)).to, /error=/, 'a callback worked twice');
jar.clear();
assert.match((await go(await throughThaID('0').then((u) => (jar.clear(), u)))).to, /error=state/, 'a callback worked in another browser');
assert.match((await go(await throughThaID('deny'))).to, /error=denied/);
assert.match((await go('/?error=denied')).body, /ยกเลิก/);
jar.set('session', 'forged.forged');
assert.match((await go('/')).body, /เข้าสู่ระบบด้วย ThaID/);
console.log('ok refusals');
