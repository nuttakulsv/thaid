import type { ReactNode } from 'react';
import './globals.css';

export const metadata = { title: 'ยื่นคำร้องออนไลน์' };

export default function Layout({ children }: { children: ReactNode }) {
  return (
    <html lang="th">
      <body>
        <header>เทศบาลตัวอย่าง</header>
        <main>{children}</main>
      </body>
    </html>
  );
}
