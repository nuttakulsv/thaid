import { createHmac, timingSafeEqual } from 'node:crypto';
import { cookies } from 'next/headers';

// Cookies signed with SESSION_SECRET. The visitor can read them but not change them,
// so keep the full citizen ID in your database and not in here.
// Logging out deletes the cookie in that browser. A copy taken before would work until it expires, so if you
// need to end sessions from the server, put a random ID in the cookie and the rest in your database,
// like examples/node.ts does.

function sign(value: string): string {
  const secret = process.env.SESSION_SECRET ?? '';
  if (secret.length < 32) throw new Error('SESSION_SECRET must be at least 32 characters, see .env.example');
  return createHmac('sha256', secret).update(value).digest('base64url');
}

export async function save(name: 'login' | 'session', data: object, seconds: number): Promise<void> {
  const body = Buffer.from(JSON.stringify({ data, expires: Date.now() + seconds * 1000 })).toString('base64url');
  (await cookies()).set(name, `${body}.${sign(`${name}.${body}`)}`, {
    httpOnly: true,
    sameSite: 'lax', // "strict" would lose the cookie on the way back from ThaID
    secure: process.env.THAID_REDIRECT_URI?.startsWith('https:') ?? true,
    path: '/',
    maxAge: seconds,
  });
}

export async function load<T>(name: 'login' | 'session'): Promise<T | undefined> {
  const [body = '', signature = ''] = (await cookies()).get(name)?.value.split('.') ?? [];
  if (!body) return undefined;
  const want = Buffer.from(sign(`${name}.${body}`));
  const got = Buffer.from(signature);
  if (got.length !== want.length || !timingSafeEqual(got, want)) return undefined;
  const { data, expires } = JSON.parse(Buffer.from(body, 'base64url').toString()) as { data: T; expires: number };
  return expires > Date.now() ? data : undefined;
}

export async function clear(name: 'login' | 'session'): Promise<void> {
  (await cookies()).delete(name);
}
