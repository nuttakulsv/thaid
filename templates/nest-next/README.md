# NestJS + Next.js: ยืนยันตัวตนด้วย ThaID ก่อนกรอกฟอร์ม

สำหรับทีมที่แยก API กับเว็บ ผู้ใช้ยืนยันตัวตนก่อน แล้วฟอร์มจะมีชื่อ เลขบัตร และที่อยู่ให้

```bash
npm install
npm run demo               # เปิด ThaID จำลอง, API และเว็บพร้อมกัน
npm run demo -- --phone    # เหมือนกัน แต่สแกน QR ด้วยมือถือที่ต่อ Wi-Fi เดียวกันได้
```

## ไฟล์ที่ต้องดู

| ไฟล์ | หน้าที่ |
|---|---|
| [`api/src/auth.controller.ts`](api/src/auth.controller.ts) | ไป ThaID, รับ callback, บอกหน้าเว็บว่าใครล็อกอินอยู่, ออกจากระบบ |
| [`api/src/session.ts`](api/src/session.ts) | เซสชันในเซิร์ฟเวอร์ และ `currentPerson()` ที่ทุก endpoint ใช้ |
| [`api/src/requests.controller.ts`](api/src/requests.controller.ts) | รับฟอร์ม เปลี่ยนเป็นของคุณ |
| [`web/app/request`](web/app/request) | หน้ายืนยันตัวตนและฟอร์ม |
| [`web/next.config.ts`](web/next.config.ts) | ส่ง `/api` และ `/callback` ต่อไปที่ API |

## ทำไมถึงทำแบบนี้

- **หน้าเว็บไม่ได้แตะ code หรือ token เลย** API แลก code เองทันทีที่ผู้ใช้กลับมา และส่งให้หน้าเว็บแค่ชื่อ ที่อยู่ กับเลขบัตรที่ปิดไว้
- **เลขบัตรมาจากเซสชันใน API ไม่ใช่จากฟอร์ม** ล็อกช่องในหน้าเว็บอย่างเดียวไม่พอ เพราะใครก็ยิง API ตรงพร้อมเลขบัตรคนอื่นได้
- **ใช้คุกกี้ ไม่ใช้ `sessionStorage`** บนมือถือแอป ThaID อาจพากลับมาในแท็บใหม่ ซึ่ง `sessionStorage` จะว่าง
- **เบราว์เซอร์เห็นโดเมนเดียว** จึงไม่ต้องตั้ง CORS และ API ไม่ต้องเปิดออกอินเทอร์เน็ต

## ใช้จริง

1. คัดลอก `.env.example` แล้วใส่ค่าจากกรมการปกครอง `THAID_REDIRECT_URI` ต้องเป็นโดเมนของเว็บ เช่น `https://example.go.th/callback`
2. ตั้งค่าเหล่านั้นให้ทั้งสองโปรแกรม และตั้ง `API_URL` ตั้งแต่ตอน build เว็บ เพราะ Next.js จำไว้ตอนนั้น
3. บันทึกคำร้องลงฐานข้อมูลใน `requests.controller.ts`
4. เซสชันอยู่ในหน่วยความจำ ถ้ารัน API หลายตัวให้ย้าย `Store` ไป Redis
