import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import type { Server } from 'node:http';
import { maskPid, SANDBOX, ThaID, ThaIDError, type Options } from '../src/index.ts';
import { BAD_CLIENTS, startMock } from '../src/mock.ts';

let issuer = '';
let server: Server;
before(async () => ({ url: issuer, server } = await startMock(0)));
after(() => server.close());

const make = (o: Partial<Options> = {}) =>
  new ThaID({ clientId: 'demo', clientSecret: 's:e+c/r=t', redirectUri: 'http://localhost:3000/callback', scopes: ['pid', 'name'], issuer, ...o });

async function visit(url: string, person: string): Promise<string> {
  const res = await fetch(`${url}&mock_person=${person}`, { redirect: 'manual' });
  return res.headers.get('location') ?? '';
}
const code = (c: ThaIDError['code'], text = /./) => (e: unknown) => e instanceof ThaIDError && e.code === c && text.test(e.message);

for (const pkce of [false, true]) {
  test(`login, refresh, introspect, revoke (pkce ${pkce})`, async () => {
    const thaid = make({ pkce });
    const { url, session } = await thaid.login();
    assert.equal(new URL(url).searchParams.get('code_challenge_method'), pkce ? 'S256' : null);
    if (pkce) await assert.rejects(thaid.callback(await visit(url, '0'), { ...session, verifier: 'guess' }), code('http', /400/));
    const back = await visit(url, '0');
    const { user, tokens } = await thaid.callback(back, session);
    assert.equal(user.pid, '0000000000019');
    assert.equal(user.name, 'นายสมชาย ทดสอบ');
    assert.equal(user.gender, undefined, 'only what was asked for');

    await assert.rejects(thaid.callback(back, session), code('http', /400/), 'a code works once');
    const next = await thaid.refresh(tokens.refreshToken!);
    assert.equal((await thaid.introspect(next.accessToken)).active, true);
    await thaid.revoke(next.accessToken);
    assert.equal((await thaid.introspect(next.accessToken)).active, false);
  });
}

test('callback from another login is refused', async () => {
  const thaid = make();
  const [mine, theirs] = [await thaid.login(), await thaid.login()];
  const back = await visit(theirs.url, '0');
  await assert.rejects(thaid.callback(back, mine.session), code('state'));
  await assert.rejects(thaid.callback(back, undefined), code('state'));
  await assert.rejects(thaid.callback('/callback?code=x', { state: '', nonce: '' }), code('state'));
});

test('user presses cancel', async () => {
  const thaid = make();
  const { url, session } = await thaid.login();
  await assert.rejects(thaid.callback(await visit(url, 'deny'), session), code('denied'));
});

const reason: Record<string, RegExp> = {
  'bad-signature': /signature/, 'bad-alg': /ES256/, 'bad-kid': /unknown key/, 'bad-issuer': /issuer/, 'bad-audience': /audience/, 'extra-audience': /audience/, 'bad-azp': /authorized party/, 'not-yet': /start time/,
  'bad-nonce': /nonce/, 'no-nonce': /nonce/, expired: /expiry/, future: /issue time/, 'no-id-token': /did not return/, 'not-json': /JSON/,
};
for (const clientId of BAD_CLIENTS) {
  test(`refuses: ${clientId}`, async () => {
    const thaid = make({ clientId });
    const { url, session } = await thaid.login();
    await assert.rejects(thaid.callback(await visit(url, '0'), session), code(clientId === 'not-json' ? 'http' : 'token', reason[clientId]));
  });
}

test('edited payload and junk tokens', async () => {
  const thaid = make();
  const { url, session } = await thaid.login();
  const { tokens } = await thaid.callback(await visit(url, '0'), session);
  const [h, p, s] = tokens.idToken!.split('.');
  const forged = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(p!, 'base64url').toString()), pid: '0000000000027' })).toString('base64url');
  await assert.rejects(thaid.verify(`${h}.${forged}.${s}`), code('token', /signature/));
  for (const junk of ['', 'a.b', '...', 'é.é.é']) await assert.rejects(thaid.verify(junk), code('token', /malformed/));
});

test('server errors', async () => {
  const wrong = make({ clientSecret: 'wrong' });
  const { url, session } = await wrong.login();
  await assert.rejects(wrong.callback(await visit(url, '0'), session), (e) => code('http', /401/)(e) && (e as ThaIDError).status === 401);
  await assert.rejects(make({ clientId: 'bad-introspect' }).introspect('x'), code('http', /active/));
  await assert.rejects(make({ issuer: 'http://localhost:1' }).refresh('x'), code('http', /reach/));
});

test('options and helpers', async () => {
  assert.throws(() => make({ clientSecret: '' }), /clientSecret/);
  assert.throws(() => make({ issuer: 'http://example.com' }), /https/);
  assert.equal(maskPid('0000000000019'), 'x-xxxx-xxxxx-01-9');
  assert.equal(maskPid('12'), 'x-xxxx-xxxxx-xx-x');
  const url = new URL((await make({ issuer: SANDBOX, scopes: ['openid', 'pid'] }).login()).url);
  assert.equal(url.origin + url.pathname, 'https://imauthsbx.bora.dopa.go.th/api/v2/oauth2/auth/');
  assert.equal(url.searchParams.get('scope'), 'openid pid');
});
