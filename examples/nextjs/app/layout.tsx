import type { ReactNode } from 'react';
import './globals.css';

export const metadata = { title: 'ตัวอย่างเข้าสู่ระบบด้วย ThaID' };

export default function Layout({ children }: { children: ReactNode }) {
  return (
    <html lang="th">
      <body>
        <main>{children}</main>
      </body>
    </html>
  );
}
