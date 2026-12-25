#!/usr/bin/env node
// A stand-in for ThaID on your own machine. It issues tokens signed with a throwaway key.
import { createHash, generateKeyPairSync, randomBytes, sign, type KeyObject } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// Numbers starting with 0 are not issued to citizens. Check digits are correct.
export const PEOPLE = [
  person('0000000000019', 'นาย', 'สมชาย', 'ทดสอบ', 'Mr.', 'Somchai', 'Thotsop', 'male'),
  person('0000000000027', 'นางสาว', 'สมหญิง', 'ตัวอย่าง', 'Miss', 'Somying', 'Tuayang', 'female'),
];

/** Client IDs that make the mock misbehave, so you can check that your code refuses. */
export const BAD_CLIENTS = ['bad-signature', 'bad-alg', 'bad-kid', 'bad-issuer', 'bad-audience', 'extra-audience', 'bad-azp', 'bad-nonce', 'no-nonce', 'expired', 'future', 'not-yet', 'no-id-token', 'not-json'];

function person(pid: string, title: string, given: string, family: string, titleEn: string, givenEn: string, familyEn: string, gender: string) {
  return {
    pid, gender, title, given_name: given, middle_name: '', family_name: family, name: `${title}${given} ${family}`,
    title_en: titleEn, given_name_en: givenEn, middle_name_en: '', family_name_en: familyEn, name_en: `${titleEn} ${givenEn} ${familyEn}`,
  };
}

export async function startMock(port = 9000): Promise<{ url: string; server: Server }> {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const stranger = generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey;
  const kid = randomBytes(8).toString('base64'); // ThaID really does use + / = in key IDs
  const codes = new Map<string, { q: URLSearchParams; who: number }>();
  const grants = new Map<string, { q: URLSearchParams; who: number }>();
  let url = '';

  const server = createServer((req, res) => {
    answer(req, res).catch(() => res.destroy()); // a broken request must not stop the mock
  });

  async function answer(req: IncomingMessage, res: ServerResponse) {
    const { pathname, searchParams: q } = new URL(req.url ?? '/', url);
    const json = (status: number, body: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
      res.end(JSON.stringify(body));
    };
    const fail = (status: number, error: string, description: string) => json(status, { error, error_description: description });

    if (pathname === '/.well-known/openid-configuration') {
      const at = (p: string) => `${url}/api/v2/oauth2/${p}/`;
      return json(200, {
        issuer: url, authorization_endpoint: at('auth'), token_endpoint: at('token'), userinfo_endpoint: at('userinfo'),
        revocation_endpoint: at('revoke'), jwks_uri: `${url}/jwks/`, response_types_supported: ['code'], subject_types_supported: ['public'],
        id_token_signing_alg_values_supported: ['ES256'], grant_types_supported: ['authorization_code', 'refresh_token'],
        token_endpoint_auth_methods_supported: ['client_secret_basic', 'client_secret_post'],
      });
    }
    if (pathname === '/jwks/') return json(200, { keys: [{ ...publicKey.export({ format: 'jwk' }), kid, use: 'sig', alg: 'ES256' }] });

    if (pathname === '/api/v2/oauth2/auth/') {
      const back = q.get('redirect_uri') ?? '';
      if (q.get('response_type') !== 'code' || !q.get('client_id') || !URL.canParse(back)) return fail(400, 'invalid_request', 'response_type, client_id and redirect_uri are required');
      const choice = q.get('mock_person');
      if (choice === null) {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
        return res.end(page(q));
      }
      const to = new URL(back);
      const who = Number(choice);
      if (PEOPLE[who]) {
        const code = randomBytes(16).toString('hex');
        codes.set(code, { q, who });
        to.searchParams.set('code', code);
      } else {
        to.searchParams.set('error', 'access_denied');
        to.searchParams.set('error_description', 'The user denied the request');
      }
      if (q.has('state')) to.searchParams.set('state', q.get('state') ?? '');
      res.writeHead(302, { location: to.href });
      return res.end();
    }

    if (pathname === '/api/v2/oauth2/userinfo/') {
      const g = grants.get((req.headers.authorization ?? '').replace(/^Bearer /, ''));
      return g ? json(200, claims(g)) : fail(401, 'invalid_token', 'Invalid token');
    }

    const action = /^\/api\/v2\/oauth2\/(token|introspect|revoke)\/$/.exec(pathname)?.[1];
    if (!action || req.method !== 'POST') return fail(404, 'not_found', 'No such page');

    let raw = '';
    for await (const chunk of req) raw += chunk;
    const form = new URLSearchParams(raw);
    const basic = Buffer.from((req.headers.authorization ?? '').replace(/^Basic /, ''), 'base64').toString();
    const cut = basic.indexOf(':');
    const client = cut > 0 ? basic.slice(0, cut) : form.get('client_id');
    const secret = cut > 0 ? basic.slice(cut + 1) : form.get('client_secret');
    if (!client || !secret || secret === 'wrong') return fail(401, 'unauthorized_client', 'The client is not authorized');

    if (action === 'introspect') {
      const g = grants.get(form.get('token') ?? '');
      if (client === 'bad-introspect') return json(200, { active: 'false' });
      return json(200, g ? { active: true, sub: claims(g).sub, client_id: client, scope: g.q.get('scope') } : { active: false });
    }
    if (action === 'revoke') {
      grants.delete(form.get('token') ?? '');
      res.writeHead(200);
      return res.end('OK'); // RFC 7009: the body means nothing
    }

    let grant: { q: URLSearchParams; who: number } | undefined;
    if (form.get('grant_type') === 'refresh_token') {
      grant = grants.get(form.get('refresh_token') ?? '');
      grants.delete(form.get('refresh_token') ?? '');
    } else {
      grant = codes.get(form.get('code') ?? '');
      codes.delete(form.get('code') ?? ''); // one use only
      const challenge = grant?.q.get('code_challenge');
      const verifier = form.get('code_verifier');
      if ((challenge || verifier) && createHash('sha256').update(verifier ?? '').digest('base64url') !== challenge) grant = undefined;
      if (grant && grant.q.get('redirect_uri') !== form.get('redirect_uri')) grant = undefined;
    }
    if (!grant || grant.q.get('client_id') !== client) return fail(400, 'invalid_grant', 'Code or refresh token is not valid');
    if (client === 'not-json') return res.end('<html>');

    const access = randomBytes(24).toString('hex');
    const refresh = randomBytes(24).toString('hex');
    grants.set(access, grant);
    grants.set(refresh, grant);
    json(200, {
      access_token: access, refresh_token: refresh, token_type: 'Bearer', expires_in: 3600, scope: grant.q.get('scope'),
      ...(client === 'no-id-token' ? {} : { id_token: idToken(grant, client) }),
    });
  }

  function claims({ q, who }: { q: URLSearchParams; who: number }): Record<string, unknown> {
    const scopes = (q.get('scope') ?? '').split(' ');
    const all = PEOPLE[who] ?? {};
    return { sub: `mock-${who}`, ...Object.fromEntries(Object.entries(all).filter(([k]) => scopes.includes(k))) };
  }

  function idToken(grant: { q: URLSearchParams; who: number }, client: string): string {
    const now = Math.floor(Date.now() / 1000);
    const nonce = client === 'bad-nonce' ? 'someone-else' : client === 'no-nonce' ? undefined : (grant.q.get('nonce') ?? undefined);
    const payload = {
      ...claims(grant),
      iss: client === 'bad-issuer' ? 'https://example.com' : url,
      aud: client === 'bad-audience' ? 'someone-else' : client === 'extra-audience' ? [client, 'someone-else'] : client,
      ...(client === 'bad-azp' ? { azp: 'someone-else' } : {}),
      iat: client === 'expired' ? now - 7200 : client === 'future' ? now + 3600 : now,
      exp: client === 'expired' ? now - 3600 : now + 7200,
      ...(client === 'not-yet' ? { nbf: now + 3600 } : {}),
      auth_time: now,
      nonce,
    };
    const header = { alg: client === 'bad-alg' ? 'none' : 'ES256', typ: 'JWT', kid: client === 'bad-kid' ? 'unknown' : kid };
    return jwt(header, payload, client === 'bad-signature' ? stranger : privateKey);
  }

  await new Promise<void>((resolve, reject) => server.once('error', reject).listen(port, '127.0.0.1', resolve));
  const address = server.address();
  url = `http://localhost:${typeof address === 'object' && address ? address.port : port}`;
  return { url, server };
}

function jwt(header: object, payload: object, key: KeyObject): string {
  const body = [header, payload].map((x) => Buffer.from(JSON.stringify(x)).toString('base64url')).join('.');
  return `${body}.${sign('sha256', Buffer.from(body), { key, dsaEncoding: 'ieee-p1363' }).toString('base64url')}`;
}

const escape = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

function page(q: URLSearchParams): string {
  const link = (who: string) => {
    const next = new URLSearchParams(q);
    next.set('mock_person', who);
    return escape(`?${next}`);
  };
  return `<!doctype html><html lang="th"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>เซิร์ฟเวอร์จำลองสำหรับนักพัฒนา</title>
<style>body{font:1.05rem/1.6 system-ui,sans-serif;max-width:34rem;margin:3rem auto;padding:0 1.25rem;color:#1c1c1c;background:#fff}
.note{border:2px dashed #8a5a00;background:#fff7e0;padding:.75rem 1rem}a{display:block;padding:.8rem 1rem;margin:.6rem 0;border:1px solid #767676;color:inherit}
a:hover{background:#f2f2f2}a:focus-visible{outline:3px solid #0b57d0;outline-offset:2px}</style>
<h1>เลือกคนที่จะเข้าสู่ระบบ</h1>
<p class="note"><strong>หน้านี้เป็นตัวจำลอง ไม่ใช่ ThaID จริง</strong><br>รันอยู่ในเครื่องของคุณ และไม่ต้องกรอกข้อมูลใด ๆ</p>
<p>แอป <code>${escape(q.get('client_id') ?? '')}</code> ขอข้อมูล <code>${escape(q.get('scope') ?? '')}</code></p>
${PEOPLE.map((p, i) => `<a href="${link(String(i))}">${p.name}<br><small>${p.pid}</small></a>`).join('\n')}
<a href="${link('deny')}">ไม่ยินยอม</a></html>`;
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { url } = await startMock(Number(process.argv[2] ?? process.env.PORT ?? 9000));
  console.log(`Mock ThaID: ${url}\nใช้ค่านี้เป็น issuer ส่วน client ID และ secret ใส่อะไรก็ได้`);
}
