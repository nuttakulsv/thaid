# ThaID (ThaiD) login สำหรับ TypeScript, JavaScript, Go และ Java

[English](README.en.md) · [ลองใน 1 นาที](#ลองใน-1-นาที-ไม่ต้องมี-client-id) · [ใส่ในเว็บของคุณ](#ใส่ในเว็บของคุณ) · [ขอใช้ ThaID จริง](#ขอใช้-thaid-จริง) · [ปัญหาที่เจอบ่อย](#ปัญหาที่เจอบ่อย)

[![ci](https://github.com/nuttakulsv/thaid/actions/workflows/ci.yml/badge.svg)](https://github.com/nuttakulsv/thaid/actions/workflows/ci.yml)

เพิ่มปุ่ม "เข้าสู่ระบบด้วย ThaID" ให้เว็บของคุณ มีตัวอย่างที่ล็อกอินได้จนจบ และ ThaID จำลองที่รันในเครื่อง เขียนและเทสต์ได้เลยระหว่างรอกรมการปกครองอนุมัติ client ID

![สามขั้นตอน: หน้าเข้าสู่ระบบ หน้า ThaID จำลองที่ให้เลือกคน และหน้าสมาชิกหลังล็อกอิน](docs/login.webp)

```ts
const { url, session } = await thaid.login();              // พาผู้ใช้ไป ThaID
const { user } = await thaid.callback(req.url, session);   // กลับมาพร้อมข้อมูลที่ตรวจแล้ว
user.pid   // เลขประจำตัวประชาชน
user.name  // ชื่อ-นามสกุล
```

| | ติดตั้ง | ต้องใช้ | ไลบรารีอื่นที่พ่วงมา |
|---|---|---|---|
| TypeScript / JavaScript | `npm i github:nuttakulsv/thaid` | Node 20+ | ไม่มี |
| Go | `go get github.com/nuttakulsv/thaid/go` | Go 1.22+ | ไม่มี |
| Java | [JitPack](#java) | Java 17+ | Jackson |

## ลองใน 1 นาที ไม่ต้องมี client ID

ต้องมี Node 24

```bash
git clone https://github.com/nuttakulsv/thaid && cd thaid
node src/mock.ts          # ThaID จำลอง ที่ http://localhost:9000
node examples/node.ts     # อีกหน้าต่างหนึ่ง แล้วเปิด http://localhost:3000
```

กดเข้าสู่ระบบ เลือกคน แล้วจะกลับมาที่หน้าสมาชิก ลองกด "ไม่ยินยอม" ดูด้วย เพราะผู้ใช้จริงก็กด

ตัวจำลองใช้เส้นทางและลายเซ็นแบบเดียวกับของจริง (ES256) ใช้กับภาษาอะไรก็ได้ แค่ตั้ง issuer เป็น `http://localhost:9000`

อยากรู้ว่าโค้ดคุณปฏิเสธ token ปลอมไหม ให้ตั้ง client ID เป็น `bad-signature`, `bad-nonce`, `bad-audience`, `expired` หรือ[ตัวอื่น ๆ](src/mock.ts) ตัวจำลองจะส่ง token เสียแบบนั้นมาให้

## การล็อกอินทำงานยังไง

```mermaid
sequenceDiagram
  actor U as ผู้ใช้
  participant W as เว็บของคุณ
  participant T as ThaID
  U->>W: กด "เข้าสู่ระบบด้วย ThaID"
  W->>W: login() สุ่ม state กับ nonce เก็บไว้
  W->>T: พาผู้ใช้ไปหน้า ThaID
  U->>T: ยืนยันในแอป และยินยอมให้ข้อมูล
  T->>W: กลับมาที่ /callback พร้อม code
  W->>T: callback() เอา code ไปแลก token
  W->>W: ตรวจ token ทุกข้อ
  W->>U: เปิดเซสชันของเว็บคุณ
```

ThaID ใช้ OpenID Connect บนหน้าเว็บของ ThaID เองจะมี QR ให้สแกนด้วยแอป คุณไม่ต้องสร้าง QR และไม่ได้เห็นรหัสผ่านของผู้ใช้

พาผู้ใช้ไปทั้งหน้า อย่าฝัง ThaID ใน iframe มีนักพัฒนาเจอว่าเบราว์เซอร์ขึ้น "content is blocked"

## ใส่ในเว็บของคุณ

เริ่มจากตัวอย่างที่ใกล้ที่สุด คัดลอกไปแก้ได้เลย

| ตัวอย่าง | มีอะไร |
|---|---|
| [Next.js](examples/nextjs) (App Router) | ปุ่ม, เซสชัน 1 ชั่วโมงในคุกกี้ที่เซ็นกำกับ, หน้าสมาชิก, ออกจากระบบ |
| [Node](examples/node.ts) ไม่ใช้เฟรมเวิร์ก | เหมือนกัน แต่เก็บเซสชันในเซิร์ฟเวอร์ จึงสั่งยกเลิกเซสชันได้ทันที |
| [Go](examples/go/main.go) | ล็อกอินและแสดงชื่อ |
| [Spring Boot](examples/spring-boot) | ใช้ Spring Security ไม่ต้องใช้ไลบรารีนี้ |

สิ่งที่ไลบรารีไม่ได้ทำให้ และคุณต้องมีเอง

1. เก็บ `session` จาก `login()` ไว้กับผู้ใช้คนนั้นจนกว่าจะกลับมา ใช้ได้ครั้งเดียว ใส่ในคุกกี้ `HttpOnly; SameSite=Lax` หรือในเซิร์ฟเวอร์
2. หลัง `callback()` สำเร็จ หาสมาชิกในฐานข้อมูลด้วย `user.pid` แล้วเปิดเซสชันของเว็บคุณ
3. ออกจากระบบ ให้ลบเซสชันของเว็บคุณ และรับเฉพาะ `POST`
4. เก็บเลขบัตรเท่าที่จำเป็น แสดงบนหน้าจอหรือเขียนลง log ให้ใช้ `maskPid`

ใน Next.js ให้ปุ่มเป็น `<a href="/login">` ไม่ใช่ `<Link>` เพราะ `<Link>` จะโหลด `/login` ล่วงหน้าทั้งที่ยังไม่มีใครกด

## วิธีใช้แต่ละภาษา

### TypeScript และ JavaScript

```js
import { ThaID, SANDBOX } from 'thaid';

const thaid = new ThaID({
  clientId: process.env.THAID_CLIENT_ID,
  clientSecret: process.env.THAID_CLIENT_SECRET,
  redirectUri: 'https://example.go.th/callback',
  scopes: ['pid', 'name'],
  issuer: SANDBOX,          // ไม่ใส่ = production
});
```

ตัวอย่างเต็มอยู่ที่ [`examples/node.ts`](examples/node.ts)

### Go

```go
client, err := thaid.New(thaid.Config{
    ClientID:     os.Getenv("THAID_CLIENT_ID"),
    ClientSecret: os.Getenv("THAID_CLIENT_SECRET"),
    RedirectURI:  "https://example.go.th/callback",
    Scopes:       []string{"pid", "name"},
})

url, session := client.Login()
user, tokens, err := client.Callback(ctx, r.URL.Query(), session)
```

ตัวอย่างเต็มอยู่ที่ [`examples/go`](examples/go/main.go)

### Java

```xml
<repository><id>jitpack.io</id><url>https://jitpack.io</url></repository>

<dependency>
  <groupId>com.github.nuttakulsv</groupId>
  <artifactId>thaid</artifactId>
  <version>v1.0.0</version>
</dependency>
```

```java
var thaid = new ThaID(new ThaID.Config(clientId, clientSecret, "https://example.go.th/callback", List.of("pid", "name"), ThaID.PRODUCTION));

var login = thaid.login();                                    // redirect ไป login.url() แล้วเก็บ login.session()
var result = thaid.callback(code, state, error, session);
result.user().pid();
```

### Spring Boot

ใช้ Spring Security ได้โดยไม่ต้องใช้ไลบรารีนี้ แต่มีสองจุดที่ทำให้ติด ดูโค้ดที่แก้แล้วใน [`examples/spring-boot`](examples/spring-boot)

- **ล็อกอินแล้วได้ `invalid_id_token`** เพราะ Spring รอ RS256 แต่ ThaID ใช้ ES256
- **ตั้ง `issuer-uri` เป็น sandbox แล้วโปรแกรมไม่สตาร์ต** เพราะเอกสาร discovery ของ sandbox สะกดชื่อฟิลด์ `subject_types_supported` ผิด ต้องใส่ endpoint เอง

## ไลบรารีตรวจอะไรให้บ้าง

- `state` และ `nonce` ตรงกับการล็อกอินครั้งนั้น
- ลายเซ็น ES256 ด้วยกุญแจจาก ThaID และโหลดกุญแจใหม่ทุกชั่วโมง
- ผู้ออก token, ผู้รับ token, เวลาออก และเวลาหมดอายุ

นอกจากนี้มี `refresh`, `introspect`, `revoke`, `verify` และ `maskPid` (แสดงเลขบัตรเป็น `x-xxxx-xxxxx-01-9`)

## ข้อมูลที่ขอได้

ขอได้เฉพาะ scope ที่กรมการปกครองอนุมัติให้คุณ

| scope | ข้อมูล |
|---|---|
| `pid` | เลขประจำตัวประชาชน |
| `title` `given_name` `middle_name` `family_name` `name` | ชื่อไทย |
| `title_en` `given_name_en` `middle_name_en` `family_name_en` `name_en` | ชื่ออังกฤษ |
| `gender` `birthdate` | เพศ วันเกิด |
| `address` `house_address` | ที่อยู่ (`house_address` มีเฉพาะ production) |
| `smartcard_code` `date_of_issuance` `date_of_expiry` | ข้อมูลหน้าบัตร |
| `ial` | ระดับความน่าเชื่อถือของการพิสูจน์ตัวตน |

## ขอใช้ ThaID จริง

ขอได้ทั้งหน่วยงานรัฐ และเอกชนที่เป็นนิติบุคคล บุคคลธรรมดาขอไม่ได้ สรุปจาก[ประกาศกรมการปกครอง 19 มิถุนายน 2567](https://www.bora.dopa.go.th/bora/ntk/42566/)

1. ยื่นหนังสือขออนุญาตต่อกรมการปกครอง บอกภารกิจ เหตุผล และวัตถุประสงค์ที่ต้องใช้
2. รออนุญาตเป็นหนังสือ แล้วจึงได้ client ID กับ secret มาใส่แทนค่า `demo`
3. ใช้ได้เฉพาะระบบและวัตถุประสงค์ที่แจ้งไว้ ถ้าจะเอาไปใช้กับระบบอื่นต้องขอใหม่
4. ห้ามเปิดเผยข้อมูลผู้ใช้ให้คนอื่นโดยเจ้าของไม่ยินยอม และต้องตั้งคนดูแลการเข้าถึงข้อมูล

ก่อนยื่น เตรียม `redirectUri` ของระบบจริงกับรายการ [scope](#ข้อมูลที่ขอได้) ที่ต้องใช้ไว้ ขอเท่าที่จำเป็น สอบถามกรมการปกครองที่สายด่วน 1548 และอ่านประกาศฉบับล่าสุดก่อนยื่นเสมอ

ดูเว็บที่ใช้ ThaID แล้วได้ที่[รายชื่อของกรมการปกครอง](https://www.bora.dopa.go.th/thaid_authen_services/) ส่วนผู้ใช้ทั่วไปที่ยังไม่มีแอป ให้ดู[วิธีลงทะเบียน](https://www.bora.dopa.go.th/app-thaid/)

เปลี่ยนจากตัวจำลองเป็นของจริง แก้แค่ค่าตั้ง ไม่ต้องแก้โค้ด

| | issuer |
|---|---|
| ตัวจำลอง | `http://localhost:9000` |
| sandbox | `https://imauthsbx.bora.dopa.go.th` |
| production | `https://imauth.bora.dopa.go.th` |

## ปัญหาที่เจอบ่อย

| อาการ | สาเหตุ |
|---|---|
| `401 unauthorized_client` | client ID หรือ secret ผิด หรือเอาของ sandbox ไปใช้กับ production |
| เข้าหน้า ThaID ไม่ได้ | `redirectUri` ไม่ตรงกับที่ลงทะเบียนทุกตัวอักษร รวมถึง `/` ท้าย URL |
| ผิดพลาดแบบ `state` | cookie หาย มักเกิดจาก `SameSite=Strict` ให้ใช้ `Lax` |
| ใช้ `code` ครั้งที่สองไม่ได้ | ปกติ ใช้ได้ครั้งเดียว ระวังผู้ใช้กดรีเฟรชหน้า callback |

ข้อผิดพลาดมีสี่แบบ: `denied` ผู้ใช้กดยกเลิก, `state` ไม่ใช่การล็อกอินเดียวกัน, `token` ตรวจ token ไม่ผ่าน, `http` ติดต่อ ThaID ไม่ได้

## ทดสอบถึงไหนแล้ว

- ทั้งสามภาษาทดสอบกับตัวจำลองเดียวกัน รวมถึง token เสียทุกแบบข้างบน
- ตัวอย่าง Node และ Next.js มี[เทสต์](test/login-flow.ts)ที่ล็อกอิน ออกจากระบบ ใช้ callback ซ้ำ และเปิด callback จากเบราว์เซอร์อื่น
- ทุกวันจันทร์ CI เทียบ endpoint และกุญแจกับเซิร์ฟเวอร์จริงของ ThaID ทั้ง production และ sandbox
- **ยังไม่เคยล็อกอินด้วยบัญชีจริง** เพราะต้องมี client ID จากกรมการปกครอง ถ้าคุณมีและลองแล้ว ช่วย[เล่าผลให้ฟัง](https://github.com/nuttakulsv/thaid/issues)หน่อย ไม่ว่าใช้ได้หรือไม่ได้
- PKCE ปิดไว้ก่อน เพราะ ThaID ไม่ได้ประกาศว่ารองรับ

โปรเจกต์นี้ไม่เกี่ยวข้องกับกรมการปกครอง ข้อมูล endpoint มาจาก [discovery](https://imauth.bora.dopa.go.th/.well-known/openid-configuration) ของ ThaID และตัวอย่างของ [ETDA](https://github.com/ETDA/ThaiD-Python-RP)

## โปรเจกต์อื่นสำหรับนักพัฒนาไทย

[alertmanager-line](https://github.com/nuttakulsv/alertmanager-line) แจ้งเตือนเข้า LINE · [thailand-map](https://github.com/nuttakulsv/thailand-map) แผนที่ 77 จังหวัด · [thai-lottery-api](https://github.com/nuttakulsv/thai-lottery-api) ผลสลากย้อนหลัง

MIT
