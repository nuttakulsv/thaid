# ThaID (ThaiD) login สำหรับ TypeScript, JavaScript, Go และ Java

[English](README.en.md) · [ลองใน 1 นาที](#ลองใน-1-นาที-ไม่ต้องมี-client-id) · [Spring Boot](#spring-boot) · [ปัญหาที่เจอบ่อย](#ปัญหาที่เจอบ่อย)

[![ci](https://github.com/nuttakulsv/thaid/actions/workflows/ci.yml/badge.svg)](https://github.com/nuttakulsv/thaid/actions/workflows/ci.yml)

เพิ่มปุ่ม "เข้าสู่ระบบด้วย ThaID" ให้เว็บของคุณ พร้อม ThaID จำลองที่รันในเครื่อง เขียนและเทสต์ได้เลยระหว่างรอกรมการปกครองอนุมัติ client ID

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

![หน้า ThaID จำลอง มีรายชื่อคนให้เลือก](docs/mock.webp)

ตัวจำลองใช้เส้นทางและลายเซ็นแบบเดียวกับของจริง (ES256) ใช้กับภาษาอะไรก็ได้ แค่ตั้ง issuer เป็น `http://localhost:9000`

อยากรู้ว่าโค้ดคุณปฏิเสธ token ปลอมไหม ให้ตั้ง client ID เป็น `bad-signature`, `bad-nonce`, `bad-audience`, `expired` หรือ[ตัวอื่น ๆ](src/mock.ts) ตัวจำลองจะส่ง token เสียแบบนั้นมาให้

## วิธีใช้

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

ส่วนที่คุณต้องทำเอง: เก็บ `session` ไว้กับผู้ใช้คนนั้นจนกว่าจะกลับมา และสร้าง session ล็อกอินของเว็บคุณ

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
- ทุกวันจันทร์ CI เทียบ endpoint และกุญแจกับเซิร์ฟเวอร์จริงของ ThaID ทั้ง production และ sandbox
- **ยังไม่เคยล็อกอินด้วยบัญชีจริง** เพราะต้องมี client ID จากกรมการปกครอง ถ้าคุณมีและลองแล้ว ช่วย[เล่าผลให้ฟัง](https://github.com/nuttakulsv/thaid/issues)หน่อย ไม่ว่าใช้ได้หรือไม่ได้
- PKCE ปิดไว้ก่อน เพราะ ThaID ไม่ได้ประกาศว่ารองรับ

โปรเจกต์นี้ไม่เกี่ยวข้องกับกรมการปกครอง ข้อมูล endpoint มาจาก [discovery](https://imauth.bora.dopa.go.th/.well-known/openid-configuration) ของ ThaID และตัวอย่างของ [ETDA](https://github.com/ETDA/ThaiD-Python-RP)

## โปรเจกต์อื่นสำหรับนักพัฒนาไทย

[thailand-map](https://github.com/nuttakulsv/thailand-map) แผนที่ 77 จังหวัด · [thai-lottery-api](https://github.com/nuttakulsv/thai-lottery-api) ผลสลากย้อนหลัง

MIT
