import { redirect } from 'next/navigation';
import { save } from '@/lib/session';
import { thaid } from '@/lib/thaid';

export async function GET() {
  const { url, session } = await thaid().login();
  await save('login', session, 600);
  redirect(url);
}
