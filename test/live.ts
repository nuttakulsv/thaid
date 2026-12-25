// Checks that the public parts of ThaID still look the way this library expects. No credentials needed.
import assert from 'node:assert/strict';
import { PRODUCTION, SANDBOX } from '../src/index.ts';

const get = async (url: string) => {
  const res = await fetch(url, { signal: AbortSignal.timeout(20_000) });
  assert.equal(res.status, 200, url);
  return (await res.json()) as Record<string, any>;
};

await Promise.all([PRODUCTION, SANDBOX].map(async (issuer) => {
  const d = await get(`${issuer}/.well-known/openid-configuration`);
  assert.equal(d.issuer, issuer);
  for (const [name, path] of [['authorization', 'auth'], ['token', 'token'], ['revocation', 'revoke'], ['userinfo', 'userinfo']]) {
    assert.equal(d[`${name}_endpoint`], `${issuer}/api/v2/oauth2/${path}/`);
  }
  assert.equal(d.jwks_uri, `${issuer}/jwks/`);
  assert.deepEqual(d.id_token_signing_alg_values_supported, ['ES256']);
  assert.ok(d.token_endpoint_auth_methods_supported.includes('client_secret_basic'));
  const { keys } = await get(d.jwks_uri);
  assert.ok(keys.length > 0 && keys.every((k: JsonWebKey) => k.kty === 'EC' && k.crv === 'P-256'));
  const refused = await fetch(`${issuer}/api/v2/oauth2/introspect/`, { method: 'POST', signal: AbortSignal.timeout(20_000) });
  assert.equal(refused.status, 401, 'introspect is not in discovery, but must exist');
  console.log(`ok ${issuer} (${keys.length} keys)`);
}));
