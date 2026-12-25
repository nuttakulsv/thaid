'use client';

import { useState, type FormEvent } from 'react';

export interface Person {
  name: string;
  pid: string;
  address: string;
}

export function RequestForm({ person }: { person: Person }) {
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [reference, setReference] = useState('');

  async function send(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const body = JSON.stringify(Object.fromEntries(new FormData(e.currentTarget)));
    setSending(true);
    setError('');
    try {
      const res = await fetch('/api/requests', { method: 'POST', headers: { 'content-type': 'application/json' }, body });
      if (res.status === 401) throw new Error('หมดเวลายืนยันตัวตนแล้ว คัดลอกข้อความไว้ แล้วกด "เปลี่ยนผู้ใช้" เพื่อยืนยันใหม่');
      const answer = await res.json();
      if (!res.ok) throw new Error(answer.message);
      setReference(answer.reference);
    } catch (e) {
      setError(e instanceof Error && !(e instanceof TypeError || e instanceof SyntaxError) ? e.message : 'ส่งไม่สำเร็จ ข้อความของคุณยังอยู่ ลองส่งอีกครั้ง');
    } finally {
      setSending(false);
    }
  }

  if (reference) {
    return (
      <div role="status">
        <h1>รับคำร้องแล้ว</h1>
        <p>เลขที่คำร้อง <strong translate="no">{reference}</strong> เก็บไว้ใช้ติดตามเรื่อง</p>
      </div>
    );
  }

  return (
    <>
      <h1>ยื่นคำร้องออนไลน์</h1>
      <section className="person" aria-label="ผู้ยื่นคำร้อง">
        <p>ยืนยันตัวตนด้วย ThaID แล้ว</p>
        <strong>{person.name}</strong>
        <span translate="no">{person.pid}</span>
        <form method="post" action="/api/logout"><button className="link">เปลี่ยนผู้ใช้</button></form>
      </section>

      <form onSubmit={send}>
        <label htmlFor="address">ที่อยู่ที่ติดต่อได้</label>
        <textarea id="address" name="address" rows={2} required maxLength={500} defaultValue={person.address} autoComplete="street-address" />

        <label htmlFor="subject">เรื่อง</label>
        <input id="subject" name="subject" required maxLength={200} autoComplete="off" />

        <label htmlFor="detail">รายละเอียด</label>
        <textarea id="detail" name="detail" rows={5} required maxLength={5000} />

        {error && <p role="alert">{error}</p>}
        <button className="button" disabled={sending}>{sending ? 'กำลังส่ง…' : 'ส่งคำร้อง'}</button>
      </form>
    </>
  );
}
