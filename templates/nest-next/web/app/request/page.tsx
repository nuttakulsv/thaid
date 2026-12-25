import { cookies } from 'next/headers';
import { RequestForm, type Person } from './form';

const MESSAGES: Record<string, string> = {
  denied: 'คุณยกเลิกการยืนยันตัวตน กดปุ่มด้านล่างเพื่อลองใหม่',
  state: 'การยืนยันตัวตนหมดเวลา กดปุ่มด้านล่างเพื่อเริ่มใหม่',
  http: 'ติดต่อ ThaID ไม่ได้ รอสักครู่แล้วลองใหม่',
};

async function whoIsIt(): Promise<Person | null> {
  const res = await fetch(`${process.env.API_URL ?? 'http://localhost:4000'}/me`, { headers: { cookie: (await cookies()).toString() }, cache: 'no-store' });
  if (res.status === 401) return null;
  if (!res.ok) throw new Error(`the API answered ${res.status}`);
  return res.json();
}

export default async function Page({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const person = await whoIsIt();
  if (person) return <RequestForm person={person} />;

  const { error } = await searchParams;
  return (
    <>
      <h1>ยื่นคำร้องออนไลน์</h1>
      {error !== undefined && <p role="alert">{MESSAGES[error] ?? 'ยืนยันตัวตนไม่สำเร็จ กดปุ่มด้านล่างเพื่อลองใหม่'}</p>}
      <p>ยืนยันตัวตนด้วยแอป ThaID ก่อน แล้วเราจะกรอกชื่อ เลขบัตร และที่อยู่ให้</p>
      {/* Not <Link>, which would open /api/login before anyone presses it. */}
      <a className="button" href="/api/login">ยืนยันตัวตนด้วย ThaID</a>
    </>
  );
}
