# Shortlink: Test Plan (ฉบับร่าง v0.1)

ผู้จัดทำ: แพร (QA) | วันที่: 2026-12-17 | อ้างอิง: PLAN.md v3, ARCHITECTURE.md v1
สถานะ: ร่าง รอไผ่รีวิว ยังไม่มี test code (เริ่มเขียนเมื่อโค้ดขึ้นในระยะ 2)

---

## 0) ขอบเขตและข้อตกลง

| หัวข้อ               | รายละเอียด                                                                                                                                                                                    |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ในขอบเขต (MVP)     | Auth + ยืนยันอีเมล + CAPTCHA, Links CRUD + alias, Redirect + cache + คิวคลิก, Stats/Dashboard, QR, Rate limit, ตรวจ URL (Safe Browsing/blocklist/IP ภายใน), ลบบัญชี, UI ธีม A Light/Dark, Responsive |
| นอกขอบเขต (ตอนนี้)   | Nice-to-have ทั้งหมด (OAuth, API key, Admin, Custom domain ฯลฯ) จะเพิ่ม test เมื่อเข้าสู่งาน                                                                                                          |
| สภาพแวดล้อม         | **ห้ามใช้ MongoDB ของระบบ OpenBot บนเครื่องนี้** ทุกชั้นใช้ `mongodb-memory-server` (สุ่มพอร์ต, DB ชั่วคราว) หรือ Mongo container/Atlas staging ของโปรเจกต์เท่านั้น                                              |
| ไม่ทดสอบกับ          | Production และข้อมูลจริง เว้นแต่ผู้ใช้อนุมัติ (smoke test หลัง deploy ต้องขออนุมัติก่อน)                                                                                                                      |
| บริการภายนอกใน test | Turnstile ใช้ test keys (ผ่านเสมอ/ไม่ผ่านเสมอ), Safe Browsing ใช้ mock, Mail ใช้ `MailService` แบบเก็บในหน่วยความจำให้ test อ่าน token ได้, Redis ใช้ instance ของ test (หรือ `ioredis-mock` เฉพาะ unit)  |
| เขตเวลา            | Asia/Bangkok, รูปแบบ 24 ชม. ทุก test ที่เกี่ยวกับวันต้องตั้งเวลาแบบคงที่ (fake timers)                                                                                                                    |

### กันพลาดใช้ DB ผิดตัว (ตรวจทุก test run)

- Global setup ของ Jest ตรวจว่า `MONGODB_URI` ชี้ไป `127.0.0.1:<พอร์ตสุ่มของ memory server>` เท่านั้น ถ้าเป็นพอร์ต 27017 หรือ host อื่นให้ **หยุดทันที**
- E2E/load ต้องมี env `TEST_TARGET` เป็น `local` หรือ `staging` เท่านั้น สคริปต์ปฏิเสธ `short.macdev.online`

---

## 1) กลยุทธ์ทดสอบแต่ละชั้น

```
          ▲ น้อย ช้า แพง
   k6 load (redirect)          ← ระยะ 4 + ก่อนปล่อย
   E2E Playwright              ← flow หลัก + UI 2 โหมด + มือถือ
   API (Supertest)             ← ทุก endpoint ตาม §5 + security
   Integration (memory-server) ← repository, index, aggregation, worker
   Unit (Jest)                 ← validator, service, util
          ▼ มาก เร็ว ถูก
```

| ชั้น          | เครื่องมือ                                                                       | ทดสอบอะไร                                                                                                                                                                                                                                                                            | ใครเขียน                | รันเมื่อ                                                          | เป้า                                                                             |
| ----------- | ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------- | -------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| Unit        | Jest                                                                          | ตรวจ URL (scheme, ความยาว, IP private), สุ่ม code base62 7 ตัว, กฎ alias + คำสงวน, hash IP (HMAC), rotation/reuse logic, คำนวณช่วงวัน Asia/Bangkok, mapping error code                                                                                                                    | dev เจ้าของงาน (แพรรีวิว) | ทุก commit / CI                                                 | coverage ≥ 80% ของ `apps/api/src` (line), 100% ของ validator URL และ auth guard |
| Integration | Jest + mongodb-memory-server (binary ≥ 7.0 เพื่อรองรับ time series) + Redis test | `OwnedRepository` ใส่ userId เสมอ, unique index (email, code), TTL index มีจริง (ตรวจ `listIndexes`, ไม่รอ TTL monitor), time series collection สร้างถูก, aggregation รายวัน/ประเทศ/อุปกรณ์, nightly job → `linkDailyStats`, worker `insertMany` + `$inc clickCount`, ลบบัญชีลบครบทุก collection | บอส/ภูมิ + แพร           | ทุก PR / CI                                                     | ผ่าน 100%                                                                        |
| API         | Supertest บน Nest app จริง + memory-server                                     | ทุก endpoint ใน §2: status, body, รูปแบบ error `{error:{code,message}}`, auth, validation, IDOR, rate limit, cookie flags                                                                                                                                                              | แพร (หลัก)              | ทุก PR / CI                                                     | ผ่าน 100%, ทุก endpoint มีอย่างน้อย 1 happy + 1 error + 1 IDOR (ถ้ามี `:id`)           |
| E2E         | Playwright (Chromium, WebKit, Firefox; viewport 375×667, 768×1024, 1440×900)  | flow ผู้ใช้จริงบน FE+API local/staging, ธีม Light/Dark, a11y ด้วย `@axe-core/playwright`, visual snapshot                                                                                                                                                                                  | แพร                    | ทุก PR ที่แตะ `apps/web` (Chromium), nightly (ครบทุก browser)      | flow หลักผ่าน 100%, axe ไม่มี serious/critical                                      |
| Load        | k6                                                                            | redirect `/r/:code` และ `/{code}` (cache hit / miss), คิวคลิกไม่ตกหล่น, rate limit redirect                                                                                                                                                                                              | แพร + ภูมิ               | ระยะ 2 ปลาย (เทียบทางเลือก middleware vs proxy), ระยะ 4, ก่อนปล่อย | ดู §5                                                                            |
| Security    | Supertest + Playwright + เช็กลิสต์ §3 (+ OWASP ZAP baseline บน staging เมื่อพร้อม)  | IDOR, injection, SSRF, brute force ฯลฯ                                                                                                                                                                                                                                               | แพร (บอสแก้, ไผ่รีวิว)     | API test ทุก PR, ZAP ก่อนปล่อย                                    | ไม่มี High/Critical ค้าง                                                           |

### ข้อมูลทดสอบ (fixtures)

- ผู้ใช้: `userA` (verified), `userB` (verified), `userU` (ยังไม่ยืนยันอีเมล) อีเมลใช้โดเมน `@example.test` เท่านั้น
- ลิงก์ของ A: active, inactive, flagged, blocked, มี alias; ลิงก์ของ B 1 ตัวสำหรับ IDOR
- clicks: สร้างด้วย factory ข้ามเที่ยงคืน Bangkok (เช่น 16:59Z และ 17:01Z) เพื่อตรวจการตัดวัน
- Reset DB ทุกไฟล์ test (drop database), ไม่ใช้ seed ร่วมกันข้ามไฟล์

---

## 2) Test case ตาม API contract (§5)

รูปแบบ ID: `API-<กลุ่ม>-<เลข>` | P = ความสำคัญ (P1 ต้องผ่านก่อน merge, P2 ก่อนปล่อย, P3 ดีถ้ามี)
ทุก error ต้องตรวจรูปแบบ `{ "error": { "code", "message" } }` และไม่หลุด stack trace / ข้อความ Mongo

### 2.1 POST /auth/register

| ID         | กรณี                                                  | คาดหวัง                                                                               | P   |
| ---------- | ---------------------------------------------------- | ------------------------------------------------------------------------------------ | --- |
| API-REG-01 | ข้อมูลถูกต้อง + captcha ผ่าน                              | 201 `{user}` ไม่มี `passwordHash`, `emailVerified=false`, MailService ได้อีเมลยืนยัน 1 ฉบับ | P1  |
| API-REG-02 | รหัสผ่าน 9 ตัว / 10 ตัว (ขอบเขต)                         | 400 / 201                                                                            | P1  |
| API-REG-03 | อีเมลรูปแบบผิด, ว่าง, ยาวเกิน                             | 400 VALIDATION                                                                       | P1  |
| API-REG-04 | อีเมลซ้ำ (รวมตัวพิมพ์ใหญ่ `A@x` vs `a@x` และช่องว่างหน้า/หลัง) | ไม่สร้างบัญชีซ้ำ; รูปแบบคำตอบต้องตามที่ตกลง (ดู §7 ข้อ 1)                                       | P1  |
| API-REG-05 | captchaToken ไม่มี / ไม่ผ่าน (test key ที่ fail)           | 400/403 CAPTCHA_FAILED, ไม่สร้าง user                                                  | P1  |
| API-REG-06 | ฟิลด์เกิน เช่น `role:"admin"`, `emailVerified:true`      | 400 (forbidNonWhitelisted) และ user ไม่ได้ admin                                       | P1  |
| API-REG-07 | `name` มี HTML/script                                 | เก็บเป็นข้อความ, แสดงผลถูก escape (ดู SEC-XSS)                                            | P2  |
| API-REG-08 | รหัสผ่านถูกเก็บเป็น argon2id                              | ตรวจใน DB ขึ้นต้น `$argon2id$`                                                          | P1  |

### 2.2 POST /auth/verify-email, /auth/resend-verification

| ID         | กรณี                                                 | คาดหวัง                                                                    | P   |
| ---------- | --------------------------------------------------- | ------------------------------------------------------------------------- | --- |
| API-VER-01 | token ถูกต้อง                                         | 204, `emailVerified=true`                                                 | P1  |
| API-VER-02 | token ผิด / ใช้ซ้ำครั้งที่ 2 / หมดอายุ (>24 ชม., fake time) | 400 TOKEN_INVALID                                                         | P1  |
| API-VER-03 | ใน DB เก็บเป็น hash ไม่ใช่ token ดิบ                     | ตรวจ collection                                                           | P1  |
| API-VER-04 | resend: อีเมลมีจริง, ไม่มีจริง, ยืนยันแล้ว                   | 204 ทุกกรณี, body/headers เหมือนกัน, เวลาตอบต่างกันไม่เกิน ~100ms (ค่าเฉลี่ย 20 ครั้ง) | P1  |
| API-VER-05 | resend: captcha ไม่ผ่าน                               | 400/403                                                                   | P2  |
| API-VER-06 | resend รัว ๆ                                         | ติด rate limit auth 10/นาที/IP → 429                                        | P2  |

### 2.3 POST /auth/login

| ID         | กรณี                                         | คาดหวัง                                                                                                        | P   |
| ---------- | ------------------------------------------- | ------------------------------------------------------------------------------------------------------------- | --- |
| API-LOG-01 | ถูกต้อง                                       | 200 `{accessToken,user}`, cookie refresh `HttpOnly; Secure; SameSite=Lax; Path=/api/v1/auth`, Max-Age ≈ 30 วัน | P1  |
| API-LOG-02 | รหัสผิด vs อีเมลไม่มี                            | 401 code+message เหมือนกันทุกตัวอักษร (กันเดาอีเมล)                                                                  | P1  |
| API-LOG-03 | ผู้ใช้ยังไม่ยืนยันอีเมล                             | ล็อกอินได้แต่ POST /links ถูกปฏิเสธ (ตาม §4) หรือตามที่ตกลง (§7 ข้อ 2)                                                  | P1  |
| API-LOG-04 | ผิด 5 ครั้งใน 15 นาที (email+IP เดียวกัน)         | ครั้งที่ 6 ถูกล็อก 429/423 แม้รหัสถูก; หลัง 15 นาที (fake time) ล็อกอินได้                                                  | P1  |
| API-LOG-05 | access JWT หมดอายุหลัง 15 นาที                 | GET /me ด้วย token เก่า → 401                                                                                   | P1  |
| API-LOG-06 | JWT ปลอม: alg=none, เซ็นด้วย key อื่น, แก้ `sub` | 401                                                                                                           | P1  |

### 2.4 POST /auth/refresh, /auth/logout

| ID         | กรณี                                      | คาดหวัง                                                   | P   |
| ---------- | ---------------------------------------- | -------------------------------------------------------- | --- |
| API-REF-01 | cookie ถูกต้อง                             | 200 accessToken ใหม่ + cookie ใหม่ (ค่าไม่ซ้ำเดิม)             | P1  |
| API-REF-02 | ไม่มี cookie / cookie มั่ว                   | 401                                                      | P1  |
| API-REF-03 | ใช้ refresh token เดิมซ้ำหลังหมุนแล้ว          | 401 และ **revoke ทั้งชุด** (token ใหม่ที่ได้จาก REF-01 ก็ใช้ไม่ได้) | P1  |
| API-REF-04 | refresh หลังหมดอายุ 30 วัน (fake time)      | 401                                                      | P2  |
| API-REF-05 | logout                                   | 204, cookie ถูกล้าง, refresh token เดิมใช้ไม่ได้               | P1  |
| API-REF-06 | refresh พร้อมกัน 2 request ด้วย cookie เดียว | ผลคงที่ตามที่ตกลง (ไม่ crash, ไม่ได้ 2 ชุดที่ใช้ได้ทั้งคู่)              | P2  |

### 2.5 POST /auth/forgot-password, /auth/reset-password

| ID        | กรณี                                        | คาดหวัง                                                            | P   |
| --------- | ------------------------------------------ | ----------------------------------------------------------------- | --- |
| API-PW-01 | อีเมลมี / ไม่มี                                | 204 ทั้งคู่ body+headers เหมือนกัน, เวลาตอบใกล้เคียง; ส่งเมลเฉพาะอีเมลที่มี    | P1  |
| API-PW-02 | captcha ไม่ผ่าน                              | 400/403                                                           | P1  |
| API-PW-03 | reset ด้วย token ถูก                         | 204, ล็อกอินด้วยรหัสใหม่ได้, รหัสเก่าไม่ได้, **refresh token ทั้งหมด revoke** | P1  |
| API-PW-04 | token ใช้ซ้ำ / หมดอายุ (>1 ชม.) / ผิด          | 400                                                               | P1  |
| API-PW-05 | newPassword < 10 ตัว                        | 400                                                               | P1  |
| API-PW-06 | ขอ reset 2 ครั้ง ใช้ token อันแรก              | ตามที่ตกลง (แนะนำ: อันเก่าใช้ไม่ได้)                                     | P2  |
| API-PW-07 | ลิงก์รีเซ็ตในอีเมลใช้ `APP_URL` ไม่ใช้ Host header | ส่ง `Host: evil.test` แล้วลิงก์ในเมลยังเป็นโดเมนเรา                     | P1  |

### 2.6 GET /me, DELETE /me

| ID        | กรณี                 | คาดหวัง                                                                                                                                                        | P   |
| --------- | ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- | --- |
| API-ME-01 | มี JWT               | 200 `{user}` ไม่มี passwordHash                                                                                                                                 | P1  |
| API-ME-02 | ไม่มี JWT             | 401                                                                                                                                                           | P1  |
| API-ME-03 | DELETE ด้วยรหัสถูก     | 204; users, refreshTokens, passwordResets, links, clicks, linkDailyStats ของ user หายหมด; cache Redis ของ code ถูกลบ; `/r/:code` เดิม → 404; ข้อมูล userB ไม่กระทบ | P1  |
| API-ME-04 | DELETE รหัสผิด / ไม่ส่ง | 401/400 ไม่ลบอะไร                                                                                                                                              | P1  |

### 2.7 POST /links

| ID                          | กรณี                                                                                                                          | คาดหวัง                                                                                          | P   |
| --------------------------- | ---------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- | --- |
| API-LNK-01                  | URL https ปกติ                                                                                                                | 201 `{link}` ครบทุกฟิลด์ตาม contract, `code` 7 ตัว `[0-9A-Za-z]`, `shortUrl` = `${APP_URL}/${code}` | P1  |
| API-LNK-02                  | user ยังไม่ยืนยันอีเมล                                                                                                            | 403 EMAIL_NOT_VERIFIED                                                                          | P1  |
| API-LNK-03                  | scheme อื่น: `javascript:`, `data:`, `file:`, `ftp:`, `mailto:`, ไม่มี scheme                                                    | 400                                                                                             | P1  |
| API-LNK-04                  | ยาว 2048 / 2049 ตัว                                                                                                           | 201 / 400                                                                                       | P1  |
| API-LNK-05                  | alias ใหม่ถูกกฎ                                                                                                                | 201 code = alias                                                                                | P1  |
| API-LNK-06                  | alias ซ้ำ (รวมซ้ำกับลิงก์ของคนอื่น)                                                                                                 | 409 ALIAS_TAKEN                                                                                 | P1  |
| API-LNK-07                  | alias คำสงวน `app, api, login, register, dashboard, settings, admin, _next, static, r, health` + ตัวพิมพ์ต่างกัน (`API`, `Admin`) | 400                                                                                             | P1  |
| API-LNK-08                  | alias มีอักขระแปลก `/`, `..`, `%2F`, ช่องว่าง, emoji, ภาษาไทย, ยาวเกิน                                                            | 400 (ตามกฎที่ตกลง §7 ข้อ 3)                                                                        | P1  |
| API-LNK-09                  | alias คำต้องห้าม (คำหยาบ/ชื่อแบรนด์ตาม list)                                                                                      | 400                                                                                             | P2  |
| API-LNK-10                  | โดเมนใน blocklist (รวม subdomain `x.bad.test`)                                                                               | 400/422 URL_BLOCKED                                                                             | P1  |
| API-LNK-11                  | Safe Browsing mock ตอบ "อันตราย"                                                                                              | ปฏิเสธ                                                                                           | P1  |
| API-LNK-12                  | Safe Browsing mock timeout/500                                                                                               | 201 แต่ `status=flagged`, มี job ตรวจซ้ำ                                                           | P1  |
| API-LNK-13                  | ส่ง `userId`, `clickCount`, `status`, `code` มาเอง                                                                            | 400 (forbidNonWhitelisted)                                                                      | P1  |
| API-LNK-14                  | rate limit 30/ชม./user และ 100/วัน/user                                                                                       | ครั้งที่ 31 → 429 + header `Retry-After`                                                            | P1  |
| API-LNK-15                  | สร้างพร้อมกัน 50 request ไม่มี alias                                                                                              | code ไม่ซ้ำกันเลย (unique index + retry เมื่อชน)                                                     | P2  |
| API-LNK-16                  | ชี้มาที่โดเมนตัวเอง (`short.macdev.online`, ตัวพิมพ์ใหญ่, มี port, มี `.` ท้าย)                                                          | 400                                                                                             | P1  |
| (ดู SEC-SSRF สำหรับ IP ภายใน) |                                                                                                                              |                                                                                                 |     |

### 2.8 GET /links (รายการ)

| ID         | กรณี                                            | คาดหวัง                                                                                   | P   |
| ---------- | ---------------------------------------------- | ---------------------------------------------------------------------------------------- | --- |
| API-LST-01 | ค่าเริ่มต้น                                        | `{items,total,page}`, page=1, ≤20 รายการ, เรียง createdAt ใหม่ → เก่า, **เห็นเฉพาะของตัวเอง** | P1  |
| API-LST-02 | limit=100 / 101 / 0 / -1 / `abc`               | 200 / 400 (หรือ clamp ตามที่ตกลง)                                                           | P1  |
| API-LST-03 | page เกินจำนวนจริง                               | 200 items ว่าง, total ถูก                                                                  | P2  |
| API-LST-04 | `q` ค้นหาตาม title/originalUrl                  | ได้เฉพาะที่ตรง และของตัวเอง (userB มีลิงก์ title เดียวกัน ต้องไม่ติดมา)                              | P1  |
| API-LST-05 | `status=ok/flagged/blocked`, ค่าไม่ถูก            | กรองถูก / 400                                                                             | P2  |
| API-LST-06 | `sort` ค่าที่ไม่อนุญาต เช่น `userId`, `passwordHash` | 400                                                                                      | P2  |
| API-LST-07 | `q[$ne]=x`, `q[$regex]=.*`                     | 400 หรือถูกตีเป็นข้อความ (ดู SEC-NOSQL)                                                        | P1  |

### 2.9 GET / PATCH / DELETE /links/:id

| ID        | กรณี                                               | คาดหวัง                                                                                         | P   |
| --------- | ------------------------------------------------- | ---------------------------------------------------------------------------------------------- | --- |
| API-ID-01 | GET ของตัวเอง                                      | 200                                                                                            | P1  |
| API-ID-02 | id ไม่ใช่ ObjectId (`abc`, `{"$ne":null}`)          | 400 หรือ 404 ไม่ใช่ 500                                                                           | P1  |
| API-ID-03 | id ไม่มีอยู่                                          | 404                                                                                            | P1  |
| API-ID-04 | PATCH originalUrl ใหม่                             | 200, ผ่านการตรวจ URL ใหม่ทั้งหมด (blocklist, SSRF), **cache Redis ถูกล้าง** → `/r/:code` พาไปที่ใหม่ทันที | P1  |
| API-ID-05 | PATCH isActive=false                              | `/r/:code` → 410; true กลับ → 302                                                               | P1  |
| API-ID-06 | PATCH ส่ง `code`, `userId`, `clickCount`, `status` | 400                                                                                            | P1  |
| API-ID-07 | PATCH body ว่าง                                    | 400 หรือ 200 ไม่เปลี่ยน (ตามที่ตกลง)                                                                 | P3  |
| API-ID-08 | DELETE                                            | 204, GET → 404, `/r/:code` → 404 ทันที (cache ถูกลบ)                                              | P1  |
| API-ID-09 | DELETE ซ้ำ                                         | 404                                                                                            | P2  |
| API-ID-10 | `updatedAt` เปลี่ยนหลัง PATCH                        | ✓                                                                                              | P3  |

### 2.10 GET /links/:id/qr

| ID        | กรณี                                                  | คาดหวัง                                                                                      | P   |
| --------- | ---------------------------------------------------- | ------------------------------------------------------------------------------------------- | --- |
| API-QR-01 | format=png / svg                                     | 200, `Content-Type` image/png / image/svg+xml, ถอดรหัส QR ได้เป็น `shortUrl` (ใช้ jsQR ใน test) | P1  |
| API-QR-02 | format อื่น / ไม่ส่ง                                     | 400 / ค่าเริ่มต้นตามที่ตกลง                                                                       | P2  |
| API-QR-03 | SVG ไม่มี `<script>` หรือข้อความจาก title ฝังโดยไม่ escape | ✓                                                                                           | P1  |

### 2.11 Stats: GET /stats/overview, GET /links/:id/stats

| ID        | กรณี                                                      | คาดหวัง                                             | P   |
| --------- | -------------------------------------------------------- | -------------------------------------------------- | --- |
| API-ST-01 | ช่วง 7 วัน มี clicks factory                                | ยอดรวม/รายวันตรงกับข้อมูลที่ใส่, รูปแบบตรง contract        | P1  |
| API-ST-02 | คลิกเวลา 23:59 และ 00:01 ตามเวลาไทย                       | อยู่คนละวันถูกต้อง (Asia/Bangkok ไม่ใช่ UTC)              | P1  |
| API-ST-03 | ช่วง > 90 วัน                                              | อ่านจาก linkDailyStats, ยอดตรงกับผล nightly job      | P1  |
| API-ST-04 | ช่วงคร่อม 90 วัน (บางส่วนดิบ บางส่วนสรุป)                       | ไม่นับซ้ำ ไม่ตกหล่น                                     | P1  |
| API-ST-05 | from > to, รูปแบบวันผิด, ช่วงยาวผิดปกติ (10 ปี)                 | 400                                                | P2  |
| API-ST-06 | วันที่ไม่มีคลิก                                                | series มีวันนั้นเป็น 0 หรือไม่มี (ตามที่ตกลง; FE ต้องวาดให้ถูก) | P2  |
| API-ST-07 | overview รวมเฉพาะลิงก์ของตัวเอง; topLinks ไม่มีลิงก์ของคนอื่น     | ✓                                                  | P1  |
| API-ST-08 | ไม่มี IP ดิบในผลลัพธ์ใด ๆ                                     | ✓                                                  | P1  |
| API-ST-09 | cache Redis 1–5 นาที: คลิกใหม่ไม่โผล่ทันที แต่โผล่หลังหมดอายุ cache | ตรงตามที่ออกแบบ                                      | P3  |

### 2.12 GET /r/:code (redirect)

| ID       | กรณี                                                                                            | คาดหวัง                                                                                                               | P   |
| -------- | ---------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- | --- |
| API-R-01 | code มีอยู่ active ok                                                                             | 302, `Location` = originalUrl ตรงทุกตัวอักษร (รวม query/fragment/unicode), มี `Cache-Control` ที่ไม่ทำให้ browser cache ถาวร | P1  |
| API-R-02 | ไม่มี code                                                                                       | 404 หน้าสวย ไม่มี stack                                                                                                 | P1  |
| API-R-03 | isActive=false                                                                                 | 410                                                                                                                  | P1  |
| API-R-04 | status=flagged                                                                                 | หน้าเตือนก่อนไป (ไม่ใช่ 302 ตรง)                                                                                          | P1  |
| API-R-05 | status=blocked                                                                                 | ไม่ redirect (404/451 ตามที่ตกลง)                                                                                       | P1  |
| API-R-06 | ตัวพิมพ์ต่างกัน `AbC` vs `abc`                                                                      | ถือเป็นคนละ code (base62 case-sensitive)                                                                               | P2  |
| API-R-07 | cache miss → hit                                                                               | ครั้งที่ 2 ไม่ query Mongo (spy), TTL Redis ≈ 1 ชม.                                                                       | P1  |
| API-R-08 | คลิกถูกบันทึก                                                                                      | job เข้าคิว, worker บันทึก clicks (ipHash ไม่ใช่ IP ดิบ, country/device/browser/referrer ถูก), clickCount +1                 | P1  |
| API-R-09 | Redis ล่ม                                                                                       | redirect ยังทำงาน (fallback Mongo) หรือ fail แบบที่ตกลง, ไม่ 500 ยาว                                                      | P2  |
| API-R-10 | rate limit 300/นาที/IP                                                                          | ครั้งที่ 301 → 429                                                                                                       | P2  |
| API-R-11 | `/{code}` ผ่าน Next.js ได้ผลเหมือน `/r/:code` ทุกกรณีข้างบน; คำสงวน (`/login`, `/app`) ไม่ถูกตีเป็น code | ✓                                                                                                                    | P1  |

### 2.13 GET /health

| ID       | กรณี            | คาดหวัง                                                    | P   |
| -------- | -------------- | --------------------------------------------------------- | --- |
| API-H-01 | ปกติ            | 200 `{status:"ok", mongo:"up", redis:"up"}`               | P1  |
| API-H-02 | Redis/Mongo ล่ม | status บอก down (503), ไม่เปิดเผย connection string/version | P2  |

### 2.14 ทั่วทุก endpoint

- ทุก endpoint ที่ต้องมี JWT: ไม่มี token / token หมดอายุ / token ของ user ที่ถูกลบแล้ว → 401
- Body ไม่ใช่ JSON, JSON เสีย, body ใหญ่เกิน (เช่น 1MB) → 400/413 ไม่ใช่ 500
- Security headers (Helmet + CSP) มีครบ, CORS ตอบเฉพาะ origin หน้าเว็บ (ลอง `Origin: https://evil.test` ต้องไม่ได้ `Access-Control-Allow-Origin`)
- ตรวจกับ `docs/openapi.yaml`: response จริงต้องผ่าน schema (ใช้ jest-openapi หรือเทียบเท่า)

---

## 3) Security checklist

ทุกข้อจะมี API test อัตโนมัติ (ยกเว้นที่ระบุ) | สถานะเริ่มต้น: ☐ ยังไม่ทดสอบ

### 3.1 IDOR ข้าม user (ทุก endpoint ที่ผูกกับเจ้าของ)

วิธี: login เป็น userA แล้วใช้ `:id` ของ userB; ผลต้องเป็น **404** (ไม่ใช่ 403 เพื่อไม่บอกว่ามีอยู่) และข้อมูล B ไม่เปลี่ยนใน DB

| ID          | Endpoint                                                                                                | ☐   |
| ----------- | ------------------------------------------------------------------------------------------------------- | --- |
| SEC-IDOR-01 | GET /links/:id                                                                                          | ☐   |
| SEC-IDOR-02 | PATCH /links/:id (ตรวจ DB ว่า originalUrl ของ B ไม่เปลี่ยน, cache ของ B ไม่ถูกล้าง)                            | ☐   |
| SEC-IDOR-03 | DELETE /links/:id                                                                                       | ☐   |
| SEC-IDOR-04 | GET /links/:id/qr                                                                                       | ☐   |
| SEC-IDOR-05 | GET /links/:id/stats                                                                                    | ☐   |
| SEC-IDOR-06 | GET /links (+ `q`, `status`, `sort`) ไม่มีของ B                                                           | ☐   |
| SEC-IDOR-07 | GET /stats/overview ไม่รวมคลิก/ลิงก์ของ B                                                                   | ☐   |
| SEC-IDOR-08 | DELETE /me ของ A ไม่ลบข้อมูล B                                                                             | ☐   |
| SEC-IDOR-09 | ส่ง `userId` ของ B ใน body/query ทุก endpoint → 400 และไม่มีผล                                              | ☐   |
| SEC-IDOR-10 | ตรวจโค้ด (static): ไม่มี `findById`/`findOne({_id})` ตรงใน module links/stats (ESLint rule หรือ grep ใน CI) | ☐   |
| SEC-IDOR-11 | test อัตโนมัติวนทุก route ที่มี `:id` จาก router ของ Nest เพื่อกันลืม endpoint ใหม่                                 | ☐   |

### 3.2 NoSQL injection

| ID           | กรณี                                                                  | คาดหวัง                                       | ☐   |
| ------------ | -------------------------------------------------------------------- | -------------------------------------------- | --- |
| SEC-NOSQL-01 | login `{"email":{"$ne":null},"password":{"$ne":null}}`               | 400, ไม่ได้ token                              | ☐   |
| SEC-NOSQL-02 | login `email: {"$regex":".*"}`                                       | 400                                          | ☐   |
| SEC-NOSQL-03 | query string `?q[$ne]=`, `?status[$in][]=blocked`, `?sort[$where]=`  | 400                                          | ☐   |
| SEC-NOSQL-04 | verify/reset token เป็น object `{"$gt":""}`                           | 400                                          | ☐   |
| SEC-NOSQL-05 | `:id` = `{"$ne":null}` (URL-encoded)                                 | 400/404                                      | ☐   |
| SEC-NOSQL-06 | `q` มี regex อันตราย `(a+)+$` (ReDoS)                                  | ตอบภายใน 1 วิ (escape ก่อนใช้ หรือใช้ text index) | ☐   |
| SEC-NOSQL-07 | ตรวจ config: `sanitizeFilter: true`, `strictQuery: true` เปิดจริงตอนบูต | ☐                                            |

### 3.3 Open redirect / SSRF (ตอนสร้างและแก้ลิงก์)

| ID          | URL ทดสอบ                                                                                                 | คาดหวัง                     | ☐   |
| ----------- | --------------------------------------------------------------------------------------------------------- | -------------------------- | --- |
| SEC-SSRF-01 | `http://127.0.0.1`, `http://localhost`, `http://[::1]`, `http://0.0.0.0`                                  | 400                        | ☐   |
| SEC-SSRF-02 | private: `10.x`, `172.16–31.x`, `192.168.x`, `100.64.x` (CGNAT)                                           | 400                        | ☐   |
| SEC-SSRF-03 | link-local/metadata: `169.254.169.254`, `fe80::`, `fd00::`                                                | 400                        | ☐   |
| SEC-SSRF-04 | รูปแบบ IP แปลก: `2130706433`, `0x7f000001`, `0177.0.0.1`, `127.1`, `::ffff:127.0.0.1`                      | 400                        | ☐   |
| SEC-SSRF-05 | โดเมนที่ resolve เป็น IP ภายใน (mock DNS เช่น `internal.test → 10.0.0.1`, `*.nip.io`)                         | 400                        | ☐   |
| SEC-SSRF-06 | userinfo หลอก `https://short.macdev.online@evil.test`, `https://evil.test\@good.test`                     | ตีความ host ถูก (WHATWG URL) | ☐   |
| SEC-SSRF-07 | IDN/punycode, ตัวพิมพ์ใหญ่, จุดท้ายโดเมน หลบ blocklist                                                          | ยังโดนบล็อก                  | ☐   |
| SEC-SSRF-08 | ย่อลิงก์ของเราซ้อน / ลิงก์ shortener อื่นชี้วนกลับมา                                                                 | 400 (โดเมนตัวเอง)           | ☐   |
| SEC-SSRF-09 | ระบบไม่ fetch ปลายทางเอง (ไม่มี request ออกไปที่ URL ผู้ใช้ ตรวจด้วย nock ว่าไม่มี outbound นอกจาก Safe Browsing/DNS) | ☐                          |
| SEC-SSRF-10 | `Location` header ไม่มี CRLF injection (`%0d%0a` ใน URL)                                                    | ☐                          |
| หมายเหตุ     | DNS rebinding: ตรวจตอนสร้างเท่านั้น ถ้าระบบไม่ fetch ปลายทาง ความเสี่ยง SSRF ต่ำ; บันทึกเป็นข้อจำกัดที่ยอมรับ              |                            |     |

### 3.4 Brute force / Rate limit / CAPTCHA

| ID         | กรณี                                                                                          | ☐   |
| ---------- | -------------------------------------------------------------------------------------------- | --- |
| SEC-BF-01  | login ผิด 5 ครั้ง/15 นาที ต่อ email+IP → ล็อกชั่วคราว (API-LOG-04)                                   | ☐   |
| SEC-BF-02  | กระจายหลาย email จาก IP เดียว → ติด auth 10/นาที/IP                                             | ☐   |
| SEC-BF-03  | ปลอม `X-Forwarded-For` เพื่อเปลี่ยน IP → ไม่ช่วยหลบ limit (trust proxy ตั้งเฉพาะ proxy ของเรา)       | ☐   |
| SEC-BF-04  | ข้อความตอนถูกล็อกไม่บอกว่าอีเมลมีอยู่ (อีเมลไม่มีจริงก็ล็อกเหมือนกัน)                                         | ☐   |
| SEC-RL-01  | สร้างลิงก์ 30/ชม., 100/วัน ต่อ user (API-LNK-14)                                                  | ☐   |
| SEC-RL-02  | redirect 300/นาที/IP (API-R-10)                                                               | ☐   |
| SEC-RL-03  | 429 มี `Retry-After`, รูปแบบ error ตาม contract, limit คืนหลังหมดช่วง (fake time)                 | ☐   |
| SEC-RL-04  | limit ใช้ Redis กลาง (2 instance ของ API นับร่วมกัน)                                             | ☐   |
| SEC-CAP-01 | register / resend / forgot ไม่มี captcha หรือ token ไม่ผ่าน → ปฏิเสธ                               | ☐   |
| SEC-CAP-02 | ใช้ captcha token เดิมซ้ำ (Turnstile token ใช้ได้ครั้งเดียว; ทดสอบบน staging เพราะ test key ผ่านเสมอ) | ☐   |
| SEC-CAP-03 | Production ไม่ได้ใช้ test key (ตรวจ env ตอนบูต: ถ้า NODE_ENV=production + test key → ไม่บูต)        | ☐   |

### 3.5 ยืนยันอีเมล

| ID        | กรณี                                                                                 | ☐   |
| --------- | ----------------------------------------------------------------------------------- | --- |
| SEC-EV-01 | ยังไม่ยืนยัน → สร้างลิงก์ไม่ได้ (API-LNK-02) ทั้งทาง API ตรงและ UI                             | ☐   |
| SEC-EV-02 | token สุ่มพอ (≥ 128 bit), เก็บเป็น hash, ใช้ครั้งเดียว, หมดอายุ 24 ชม.                       | ☐   |
| SEC-EV-03 | token ของ A ยืนยันบัญชี B ไม่ได้                                                          | ☐   |
| SEC-EV-04 | token ไม่หลุดใน log ของ prod / Referer (หน้า verify ตั้ง `Referrer-Policy: no-referrer`) | ☐   |

### 3.6 Refresh token / Session

| ID          | กรณี                                                                                                               | ☐   |
| ----------- | ----------------------------------------------------------------------------------------------------------------- | --- |
| SEC-RT-01   | ใช้ refresh token ซ้ำ → revoke ทั้ง family (API-REF-03)                                                               | ☐   |
| SEC-RT-02   | cookie flags `HttpOnly; Secure; SameSite=Lax; Path=/api/v1/auth`                                                  | ☐   |
| SEC-RT-03   | เก็บเป็น hash ใน DB, TTL index ที่ `expiresAt` มีจริง                                                                   | ☐   |
| SEC-RT-04   | reset password / ลบบัญชี → refresh ทุกตัว revoke                                                                      | ☐   |
| SEC-RT-05   | access token ไม่อยู่ใน localStorage/sessionStorage/cookie ที่ JS อ่านได้ (Playwright ตรวจ storage)                       | ☐   |
| SEC-CSRF-01 | POST /auth/refresh และ /auth/logout จาก origin อื่น (form POST ข้ามไซต์) → ไม่สำเร็จ/ไม่มีผล (SameSite=Lax + ตรวจ Origin) | ☐   |

### 3.7 XSS (ชื่อลิงก์และข้อมูลที่ผู้ใช้กรอก)

payload ตัวอย่าง: `<script>alert(1)</script>`, `"><img src=x onerror=alert(1)>`, `javascript:alert(1)`, `{{7*7}}`, `</title><svg onload=alert(1)>`

| ID         | จุดที่ตรวจ                                                                       | ☐   |
| ---------- | ----------------------------------------------------------------------------- | --- |
| SEC-XSS-01 | `title` ในตารางลิงก์, หน้ารายละเอียด, ผลค้นหา                                      | ☐   |
| SEC-XSS-02 | `title`/ชื่อลิงก์ใน tooltip/legend ของกราฟ Recharts และ topLinks                  | ☐   |
| SEC-XSS-03 | `name` ของผู้ใช้ในเมนู/โปรไฟล์ และในอีเมล (template escape)                         | ☐   |
| SEC-XSS-04 | `originalUrl` ที่แสดงในหน้า/ลิงก์ `<a href>` ไม่รัน `javascript:`                    | ☐   |
| SEC-XSS-05 | หน้าเตือน (flagged) แสดง URL ปลายทางโดยไม่รันสคริปต์                                | ☐   |
| SEC-XSS-06 | `referrer` ที่ผู้โจมตีส่งมาเองตอนคลิก แสดงใน stats โดย escape                        | ☐   |
| SEC-XSS-07 | QR SVG และชื่อไฟล์ดาวน์โหลด                                                       | ☐   |
| SEC-XSS-08 | ไม่มี `dangerouslySetInnerHTML` กับข้อมูลผู้ใช้ (grep ใน CI) + CSP บล็อก inline script | ☐   |
| วิธี         | Playwright ฟัง `page.on('dialog')` ต้องไม่มี alert เกิดขึ้น                          |     |

### 3.8 เดาอีเมล (User enumeration)

| ID          | จุด                                                                     | คาดหวัง                                                                                     | ☐   |
| ----------- | ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ | --- |
| SEC-ENUM-01 | forgot-password อีเมลมี/ไม่มี                                              | status, body, headers, ข้อความ UI เหมือนกัน, เวลาตอบต่าง < 100ms (เฉลี่ย 20 ครั้ง; ส่งเมลแบบ async) | ☐   |
| SEC-ENUM-02 | resend-verification                                                    | เหมือนข้อบน                                                                                  | ☐   |
| SEC-ENUM-03 | login รหัสผิด vs อีเมลไม่มี                                                 | ข้อความเหมือนกัน, เวลาใกล้เคียง (verify argon2 กับ hash ปลอมเมื่อไม่มี user)                         | ☐   |
| SEC-ENUM-04 | register อีเมลซ้ำ                                                        | รอไผ่ตัดสิน (§7 ข้อ 1)                                                                         | ☐   |
| SEC-ENUM-05 | หน้า UI forgot-password แสดงข้อความกลาง ๆ เช่น "ถ้ามีบัญชีนี้ เราได้ส่งอีเมลให้แล้ว" | ☐                                                                                          |

### 3.9 อื่น ๆ

- ☐ SEC-MISC-01 ไม่มี secret ใน repo (gitleaks ใน CI), `.env.example` มีแต่ชื่อตัวแปร
- ☐ SEC-MISC-02 Error 500 ไม่หลุด stack/ข้อความ Mongo, log ไม่มีรหัสผ่าน/token/IP ดิบ
- ☐ SEC-MISC-03 short code สุ่มจาก CSPRNG (`crypto.randomInt`) ไม่ใช่ `Math.random`
- ☐ SEC-MISC-04 `npm audit` ไม่มี High/Critical ใน dependency ที่ใช้ runtime
- ☐ SEC-MISC-05 OWASP ZAP baseline บน staging (ระยะ 4) ไม่มี High

---

## 4) UI test (Playwright + ตรวจด้วยตา)

### 4.1 เมทริกซ์

| มิติ      | ค่า                                                                                                                      |
| ------- | ----------------------------------------------------------------------------------------------------------------------- |
| ธีม      | Light, Dark, ตามระบบ (emulate `prefers-color-scheme`)                                                                   |
| อุปกรณ์   | มือถือ 375×667 (iPhone SE), 390×844, แท็บเล็ต 768×1024, เดสก์ท็อป 1440×900                                                    |
| Browser | Chromium (ทุก PR), WebKit + Firefox (nightly)                                                                            |
| หน้า     | Login, Register, Verify, Forgot/Reset, รายการลิงก์, สร้าง/แก้ลิงก์, QR, Dashboard, หน้ารายละเอียดสถิติ, หน้าเตือน flagged, 404, 410 |

### 4.2 Test case

| ID         | กรณี                                                                                             | คาดหวัง                                                                                      | P   |
| ---------- | ----------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- | --- |
| UI-TH-01   | เครื่องตั้ง Dark ครั้งแรก                                                                             | เปิดมาเป็น Dark ทันที ไม่กะพริบขาว (FOUC)                                                         | P1  |
| UI-TH-02   | สลับธีม แล้ว reload / เปิดแท็บใหม่                                                                    | จำค่าที่เลือก                                                                                   | P1  |
| UI-TH-03   | ปุ่มสลับธีมใช้คีย์บอร์ดได้ มี `aria-label`                                                                | ✓                                                                                           | P2  |
| UI-TH-04   | Dark mode โทนมืดสบายตา: พื้นหลังไม่ใช่ `#000000`                                                      | ตรวจ computed style                                                                         | P2  |
| UI-TH-05   | สีตาม design tokens ของขวัญ (น้ำเงินเข้ม+ขาว, ฟ้าสว่างเป็นสีเน้น) ทั้ง 2 โหมด                               | visual snapshot เทียบ baseline                                                               | P2  |
| UI-A11Y-01 | axe-core ทุกหน้า × 2 โหมด                                                                         | ไม่มี violation ระดับ serious/critical, กฎ `color-contrast` ผ่าน                                | P1  |
| UI-A11Y-02 | Contrast WCAG AA: ข้อความปกติ ≥ 4.5:1, ข้อความใหญ่ ≥ 3:1, ขอบ input/ไอคอน/focus ring ≥ 3:1 (1.4.11) | วัดจาก tokens ทุกคู่สี + สุ่มตรวจด้วยตา                                                             | P1  |
| UI-A11Y-03 | สถานะ hover/focus/disabled/error ทั้ง 2 โหมด                                                      | contrast ผ่านและมองเห็น focus                                                                 | P1  |
| UI-A11Y-04 | ใช้คีย์บอร์ดอย่างเดียวทำ flow สร้างลิงก์ได้                                                               | ✓                                                                                           | P2  |
| UI-RWD-01  | ทุกหน้าที่ 375px                                                                                    | ไม่มี scroll แนวนอน (`scrollWidth ≤ clientWidth`), ตารางลิงก์เปลี่ยนเป็น card หรือ scroll ภายในกล่อง | P1  |
| UI-RWD-02  | ปุ่ม/ลิงก์บนมือถือ                                                                                    | พื้นที่แตะ ≥ 44×44px (ปุ่มหลัก)                                                                    | P2  |
| UI-RWD-03  | URL ยาวมาก/title ยาว                                                                            | ตัดคำหรือ ellipsis ไม่ล้นจอ                                                                     | P2  |
| UI-CH-01   | กราฟรายวัน Light/Dark                                                                            | เส้น/แท่งแยกจากพื้นหลังชัด (≥ 3:1), แกน/label/legend อ่านออก, gridline ไม่กลืน                       | P1  |
| UI-CH-02   | tooltip ของกราฟใน Dark                                                                          | พื้น tooltip ไม่ขาวจ้าแยกโหมด, ตัวอักษรอ่านได้                                                      | P1  |
| UI-CH-03   | กราฟ pie/bar ประเทศ/อุปกรณ์ หลายหมวด                                                              | สีแยกกันได้ ไม่พึ่งสีอย่างเดียว (มี label/ตัวเลข)                                                      | P2  |
| UI-CH-04   | กราฟบนมือถือ 375px                                                                                | ไม่ล้น, label แกนไม่ทับกัน                                                                       | P1  |
| UI-CH-05   | ไม่มีข้อมูล / มีวันเดียว / ตัวเลขใหญ่ (1,234,567)                                                        | แสดง empty state, รูปแบบตัวเลขมีคอมมา                                                          | P2  |
| UI-CH-06   | วันบนแกนเป็นเวลาไทย ตรงกับ API                                                                     | ✓                                                                                           | P1  |
| UI-QR-01   | QR ใน Dark mode                                                                                 | QR มีพื้นขาว/ขอบเงียบ สแกนได้ (ถอดด้วย jsQR จาก screenshot)                                       | P1  |

### 4.3 E2E flow หลัก (Playwright)

| ID     | Flow                                                                                             | P   |
| ------ | ------------------------------------------------------------------------------------------------ | --- |
| E2E-01 | สมัคร → เปิดลิงก์ยืนยันจาก MailService ของ test → ล็อกอิน → สร้างลิงก์ → คัดลอก shortUrl → เปิด → ไปถึงปลายทาง | P1  |
| E2E-02 | ยังไม่ยืนยันอีเมล → หน้าเว็บบอกให้ยืนยัน, ปุ่มสร้างลิงก์ใช้ไม่ได้                                                  | P1  |
| E2E-03 | ลืมรหัส → รีเซ็ต → ล็อกอินรหัสใหม่; session เดิมในอีกแท็บถูกเด้งออกเมื่อ refresh                                | P1  |
| E2E-04 | สร้าง alias → ค้นหา → แก้ปลายทาง → ปิด (เปิดลิงก์ได้ 410) → เปิด → ลบ                                     | P1  |
| E2E-05 | คลิกลิงก์ 3 ครั้ง → Dashboard เห็นยอดหลัง worker ทำงาน (รอแบบ poll ไม่ใช่ sleep ตายตัว)                    | P1  |
| E2E-06 | ดาวน์โหลด QR PNG/SVG                                                                              | P2  |
| E2E-07 | access token หมดอายุระหว่างใช้งาน → FE refresh เงียบ ๆ ไม่เด้งออก                                      | P1  |
| E2E-08 | ออกจากระบบ → กด Back ไม่เห็นข้อมูลเดิม                                                                | P2  |
| E2E-09 | ลบบัญชี → ล็อกอินไม่ได้, ลิงก์เดิม 404                                                                    | P1  |
| E2E-10 | ข้อความ error ภาษาไทย/อังกฤษตามที่ออกแบบ ไม่ใช่ code ดิบ                                                | P3  |

---

## 5) Load test (k6) เฉพาะ redirect

| Scenario                                           | โหลด                                                                                  | เกณฑ์ผ่าน                                                                                         |
| -------------------------------------------------- | ------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| L1 cache hit (code ร้อน 100 ตัว)                     | 200 RPS คงที่ 5 นาที, หลาย IP จำลอง (ปิด rate limit redirect ใน env load หรือใช้ allowlist) | p95 < 50ms ที่ API (เป้าของภูมิ), p99 < 150ms, error < 0.1%                                          |
| L2 cache miss (code สุ่ม 10,000 ตัว, flush Redis ก่อน) | 100 RPS 5 นาที                                                                         | p95 < 150ms, error < 0.1%                                                                       |
| L3 ramp                                            | 0 → 500 RPS ใน 10 นาที                                                                 | หาจุดที่ p95 เกิน 200ms หรือ error > 1% แล้วบันทึกเป็นเพดาน                                              |
| L4 คิวคลิก                                           | หลัง L1 จบ                                                                             | จำนวน docs ใน `clicks` และผลรวม `clickCount` = จำนวน 302 ที่ k6 นับ (ต่างได้ 0) ภายใน 2 นาที, คิวไม่ค้าง |
| L5 rate limit                                      | 1 IP ยิง 400 req/นาที                                                                   | 300 แรก 302, ที่เหลือ 429                                                                          |
| L6 404 code มั่ว                                     | 200 RPS                                                                               | ไม่ query Mongo ทุกครั้งจนช้า (พิจารณา negative cache), p95 < 100ms                                   |

- ที่รัน: เครื่อง local/staging ของโปรเจกต์เท่านั้น ไม่ยิง production; ถ้ายิง staging บนผู้ให้บริการฟรี (Render/Upstash/Atlas M0) ต้องเช็กโควตาก่อน และแจ้งเจ็ท
- รายงาน: k6 summary JSON + กราฟ p95/RPS แนบในรายงานผล
- ใช้ผล L1/L2 ช่วงปลายระยะ 2 ตัดสินว่า redirect ผ่าน Next.js middleware หรือ proxy ตรง (ARCHITECTURE §2)

---

## 6) เกณฑ์ผ่านแต่ละระยะ (Entry / Exit)

ระดับความรุนแรงบั๊ก: **Critical** = ข้อมูลรั่ว/ข้ามสิทธิ์/ระบบล่ม/ข้อมูลหาย, **High** = ฟีเจอร์หลักใช้ไม่ได้ไม่มีทางเลี่ยง หรือช่องโหว่ใน §3, **Medium** = ใช้ได้แต่ผิด มีทางเลี่ยง, **Low** = ความสวยงาม/ข้อความ

| ระยะ        | เริ่มได้เมื่อ (Entry)                              | ผ่านเมื่อ (Exit)                                                                                                                                                                                                                                                                             |
| ----------- | --------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1 รากฐาน    | PLAN/ARCHITECTURE v1                          | ☐ Test plan นี้ไผ่ approve ☐ `openapi.yaml` มีครบทุก endpoint §5 ☐ CI รัน `npm test` ได้ (แม้ยังไม่มี test) ☐ memory-server รันใน CI ได้โดยไม่ต้องใช้ Docker และไม่แตะ Mongo ของระบบ ☐ design tokens 2 โหมดผ่าน contrast AA (แพรตรวจตาราง tokens ของขวัญ) ☐ index ตาม PLAN §3 มีจริง (integration test ของบอส) |
| 2 หลังบ้านหลัก | โค้ด Auth/Links/Redirect ขึ้น PR                 | ☐ unit + integration + API test ของ Auth, Links, Redirect ผ่าน 100% ใน CI ☐ SEC-IDOR ของ links ครบ ☐ SEC-NOSQL, SEC-SSRF, SEC-RT, SEC-ENUM-01..03 ผ่าน ☐ coverage ตามเป้า §1 ☐ k6 L1/L2 รันครั้งแรกแล้ว ☐ ไม่มีบั๊ก Critical/High ค้าง                                                                |
| 3 ฟีเจอร์ครบ  | Analytics, Rate limit, หน้า Links/Dashboard ขึ้น | ☐ API-ST ทั้งหมดผ่าน (รวมตัดวัน Bangkok) ☐ SEC-RL, SEC-BF, SEC-XSS, SEC-CSRF ผ่าน ☐ E2E-01..05 ผ่านบน Chromium ☐ axe ไม่มี serious/critical ทั้ง 2 โหมด ☐ ไม่มี Critical/High ค้าง                                                                                                                      |
| 4 ทดสอบ     | ฟีเจอร์ MVP ครบบน staging                       | ☐ test case P1 ผ่าน 100%, P2 ผ่าน ≥ 95% (ที่เหลือมีบั๊กเปิดและเจ้าของ) ☐ E2E ครบ 3 browser × 2 ธีม × มือถือ/เดสก์ท็อป ☐ k6 L1–L6 ผ่านเกณฑ์ §5 ☐ ZAP baseline ไม่มี High ☐ Critical/High = 0, Medium มีแผนแก้ ☐ รายงานผลทดสอบ + บั๊กลิสต์ส่งไผ่                                                                       |
| 5 ปล่อยใช้    | Exit ระยะ 4 ผ่าน + ผู้ใช้อนุมัติ deploy              | ☐ smoke test บน production (เมื่อผู้ใช้อนุมัติ, ใช้บัญชีทดสอบ ลบหลังเสร็จ): health, สมัคร→ยืนยัน→สร้าง→redirect, Dark mode ☐ HTTPS + security headers ☐ Turnstile ไม่ใช่ test key ☐ Sentry รับ error ทดสอบได้ ☐ ไม่ยิง load test บน production                                                                   |

---

## 7) คำถาม/จุดที่ต้องตกลงก่อนเขียน test (ส่งไผ่)

1. **POST /auth/register อีเมลซ้ำ** ตอบอะไร? ถ้า 409 จะเดาอีเมลได้ แม้ forgot/resend ปิดไว้แล้ว แนะนำ: ตอบ 201 แบบเดียวกัน แล้วส่งอีเมลแจ้งเจ้าของบัญชีแทน
2. user ยังไม่ยืนยันอีเมล ล็อกอินได้ไหม (แนะนำ: ได้ แต่สร้างลิงก์ไม่ได้) และ error code ที่ใช้
3. กฎ alias: ความยาวต่ำสุด/สูงสุด, อักขระที่อนุญาต (แนะนำ `[A-Za-z0-9_-]{3,32}`), case-sensitive หรือไม่, รายการคำต้องห้ามอยู่ที่ไหน
4. ลิงก์ status=blocked ตอบ 404 หรือ 451? ลิงก์ที่ลบแล้วตอบ 404 หรือ 410?
5. รายการ error `code` ทั้งหมด (เช่น `VALIDATION_ERROR`, `ALIAS_TAKEN`, `RATE_LIMITED`, `EMAIL_NOT_VERIFIED`) ขอใส่ใน `packages/shared` ให้ test อ้างอิงได้
6. `limit > 100` ให้ 400 หรือ clamp เป็น 100?
7. series วันที่ไม่มีคลิกให้ใส่ 0 หรือไม่ใส่
8. Redis ล่ม redirect ควร fallback Mongo หรือ fail?
9. Docker ใช้บนเครื่องนี้ไม่ได้: E2E/k6 ต้องการ Mongo + Redis ที่รันจริง จะใช้ `mongodb-memory-server` + `redis-memory-server` ใน dev script หรือรอ staging ของเจ็ท? (ทั้งนี้ห้ามชี้ไป Mongo ของระบบ OpenBot)

---

## 8) การรายงานบั๊ก

- ที่เก็บ: GitHub Issues ของ repo `chankitcoin/shortlink` (label `bug`, `severity:*`, `area:api|web|redirect|security`) เมื่อเจ็ทยืนยันสิทธิ์แล้ว; ระหว่างนี้ใช้ `/var/lib/openbot/OpenBot/Shared/url-shortener/bugs.md`
- รูปแบบ: ชื่อ, สภาพแวดล้อม (commit, browser, ธีม, viewport), ขั้นตอนทำซ้ำ, ผลที่คาดหวัง, ผลจริง, ความรุนแรง, หลักฐาน (log/screenshot/trace Playwright), Test ID ที่เกี่ยวข้อง
- ส่งตามเจ้าของ: API/Auth/Links/Security → บอส, Redirect/Analytics/worker → ภูมิ, หน้าเว็บ/ธีม → มายด์, สี/contrast tokens → ขวัญ, CI/env → เจ็ท
- ปิดบั๊กเมื่อแพร retest ผ่าน และมี regression test ป้องกันซ้ำ

## 9) ตารางเวลาคร่าว ๆ (ไม่มีกรอบเวลาตายตัว เน้นคุณภาพ)

```mermaid
flowchart LR
  A[ระยะ 1: test plan approve + ตรวจ tokens contrast] --> B[ระยะ 2: API test Auth/Links/Redirect + IDOR + k6 รอบแรก]
  B --> C[ระยะ 3: Stats/Rate limit/XSS + E2E Chromium + axe]
  C --> D[ระยะ 4: ครบเมทริกซ์ + k6 เต็ม + ZAP + รายงาน]
  D --> E[ระยะ 5: smoke test เมื่อผู้ใช้อนุมัติ]
```
