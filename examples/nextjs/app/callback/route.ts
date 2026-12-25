import { redirect } from 'next/navigation';
import { maskPid, ThaIDError, type LoginSession } from 'thaid';
import { clear, load, save } from '@/lib/session';
import { thaid } from '@/lib/thaid';

export async function GET(request: Request) {
  const login = await load<LoginSession>('login');
  await clear('login'); // one login, one callback
  let to = '/';
  try {
    const { user } = await thaid().callback(new URL(request.url).searchParams, login);
    // Look up or create the member in your database here, by user.pid.
    await save('session', { name: user.name ?? '', pid: maskPid(user.pid ?? '') }, 8 * 3600);
  } catch (e) {
    if (!(e instanceof ThaIDError)) throw e;
    console.error(e.code, e.message);
    to = `/?error=${e.code}`;
  }
  redirect(to); // outside the try, because redirect() works by throwing
}
