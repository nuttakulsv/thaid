import { load } from '@/lib/session';

const MESSAGES: Record<string, string> = {
  denied: 'คุณยกเลิกการเข้าสู่ระบบ กดปุ่มด้านล่างเพื่อลองใหม่',
  state: 'การเข้าสู่ระบบหมดเวลา กดปุ่มด้านล่างเพื่อเริ่มใหม่',
  http: 'ติดต่อ ThaID ไม่ได้ รอสักครู่แล้วลองใหม่',
};

export default async function Page({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const user = await load<{ name: string; pid: string }>('session');
  const { error } = await searchParams;

  if (user) {
    return (
      <>
        <h1>สวัสดี {user.name}</h1>
        <p>เลขประจำตัวประชาชน {user.pid}</p>
        <form method="post" action="/logout">
          <button className="button">ออกจากระบบ</button>
        </form>
      </>
    );
  }
  return (
    <>
      <h1>เข้าสู่ระบบ</h1>
      {error && <p role="alert">{MESSAGES[error] ?? 'เข้าสู่ระบบไม่สำเร็จ กดปุ่มด้านล่างเพื่อลองใหม่'}</p>}
      <p>ยืนยันตัวตนด้วยแอป ThaID ของกรมการปกครอง ไม่ต้องจำรหัสผ่านใหม่</p>
      {/* A plain link. <Link> would fetch /login in advance and start logins nobody asked for. */}
      <a className="button" href="/login">
        เข้าสู่ระบบด้วย ThaID
      </a>
      <p className="note">เว็บนี้จะขอชื่อและเลขประจำตัวประชาชนของคุณ</p>
    </>
  );
}
