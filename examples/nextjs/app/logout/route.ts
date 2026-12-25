import { clear } from '@/lib/session';

// POST, so that a link or an image on another site cannot log people out.
export async function POST() {
  await clear('session');
  return new Response(null, { status: 303, headers: { location: '/' } });
}
