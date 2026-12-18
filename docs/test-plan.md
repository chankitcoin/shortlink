# Shortlink: Test Plan (ฉบับร่าง v0.5)

ผู้จัดทำ: แพร (QA) | วันที่: 2026-12-17 | อ้างอิง: PLAN.md v3, ARCHITECTURE.md v1.3 (§9, §10, §11)
สถานะ: ใช้งาน ระยะ 2 ปิดแล้ว (main ef1cacb) | ระยะ 3 ดู §11 (E2E full-stack ตัวแรกรันได้แล้ว)
เปลี่ยนจาก v0.4: เพิ่ม §11 ระยะ 3 (Analytics API + job รายวัน, หน้าลิงก์, Dashboard, audit ความปลอดภัย, E2E full-stack บน API จริง) และคำถามใหม่ §11.7
เปลี่ยนจาก v0.3: ตามคำตัดสินของไผ่หลังงานบอส (ลบบัญชีรหัสผิด 403, /health 200 degraded / 503, TOKEN_EXPIRED, URL_UNSAFE, id ผิดรูปแบบ 404, PATCH ว่าง 400, QR png, ลิงก์ในเมล /auth/..., userinfo ใน URL → URL_INVALID)
เปลี่ยนจาก v0.2: ปรับตาม ARCHITECTURE §10 (`POST /me/delete`, `retiredCodes`, 423 `ACCOUNT_LOCKED`, stats เป็นอาร์เรย์ `[{key,count}]`, `sort`, `/health` ok|degraded, cookie `refresh_token`, คำสงวน/ต้องห้ามเพิ่ม) และเพิ่ม §10 test code
เปลี่ยนจาก v0.1: ปรับตามข้อตกลง ARCHITECTURE §9 (อีเมลซ้ำ, ยังไม่ยืนยันอีเมล, code/alias base36 ไม่แยกตัวพิมพ์, สถานะ redirect, error codes, limit, series เติม 0, Redis ล่ม, สภาพแวดล้อมทดสอบ)

---

## 0) ขอบเขตและข้อตกลง

| หัวข้อ               | รายละเอียด                                                                                                                                                                                                                                                           |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ในขอบเขต (MVP)     | Auth + ยืนยันอีเมล + CAPTCHA, Links CRUD + alias, Redirect + cache + คิวคลิก, Stats/Dashboard, QR, Rate limit, ตรวจ URL (Safe Browsing/blocklist/IP ภายใน), ลบบัญชี, UI ธีม A Light/Dark, Responsive                                                                        |
| นอกขอบเขต (ตอนนี้)   | Nice-to-have ทั้งหมด (OAuth, API key, Admin, Custom domain ฯลฯ) จะเพิ่ม test เมื่อเข้าสู่งาน                                                                                                                                                                                 |
| สภาพแวดล้อม         | **ห้ามใช้ MongoDB ของระบบ OpenBot บนเครื่องนี้** \| local/dev/E2E: `mongodb-memory-server` + `redis-memory-server` ผ่าน `npm run dev:stack` (เจ็ททำ) \| CI: service containers mongo + redis ของ GitHub Actions (integration, E2E, k6 smoke) \| k6 เต็มรูปแบบ: staging ระยะ 4 |
| ไม่ทดสอบกับ          | Production และข้อมูลจริง เว้นแต่ผู้ใช้อนุมัติ (smoke test หลัง deploy ต้องขออนุมัติก่อน)                                                                                                                                                                                             |
| บริการภายนอกใน test | Turnstile ใช้ test keys (ผ่านเสมอ/ไม่ผ่านเสมอ), Safe Browsing ใช้ mock, Mail ใช้ `MailService` แบบเก็บในหน่วยความจำให้ test อ่าน token ได้, Redis ใช้ `redis-memory-server` (local) / service container (CI) หรือ `ioredis-mock` เฉพาะ unit                                      |
| เขตเวลา            | Asia/Bangkok, รูปแบบ 24 ชม. ทุก test ที่เกี่ยวกับวันต้องตั้งเวลาแบบคงที่ (fake timers)                                                                                                                                                                                           |

### กันพลาดใช้ DB ผิดตัว (ตรวจทุก test run)

- Global setup ของ Jest/Playwright ตรวจ `MONGODB_URI` ก่อนเชื่อมต่อ:
  - local (ไม่มี `CI=true`): ต้องเป็น URI ที่ memory server สร้างให้ในรอบนั้น (พอร์ตสุ่ม) เท่านั้น ถ้าเป็นพอร์ต 27017 บนเครื่องนี้, host อื่น หรือ URI ที่ตั้งมาจาก env ภายนอก ให้ **หยุดทันที**
  - CI (`CI=true` + `GITHUB_ACTIONS=true`): อนุญาตเฉพาะ service container ของ workflow
  - ชื่อ DB ต้องขึ้นต้น `shortlink_test_` ทุกกรณี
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

| ชั้น          | เครื่องมือ                                                                                                                  | ทดสอบอะไร                                                                                                                                                                                                                                                                                                                                 | ใครเขียน                | รันเมื่อ                                                                                | เป้า                                                                             |
| ----------- | ------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------- | ------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------- |
| Unit        | Jest                                                                                                                     | ตรวจ URL (scheme, ความยาว, IP private), สุ่ม code base36 7 ตัว + สุ่มใหม่เมื่อชน ≤ 5 ครั้ง, กฎ alias (regex + แปลงตัวพิมพ์เล็ก) + คำสงวนจาก `reserved.ts`, hash IP (HMAC), rotation/reuse logic, คำนวณช่วงวัน Asia/Bangkok, mapping error code                                                                                                            | dev เจ้าของงาน (แพรรีวิว) | ทุก commit / CI                                                                       | coverage ≥ 80% ของ `apps/api/src` (line), 100% ของ validator URL และ auth guard |
| Integration | Jest + mongodb-memory-server (binary ≥ 7.0 เพื่อรองรับ time series) + redis-memory-server (local) / service containers (CI) | `OwnedRepository` ใส่ userId เสมอ, unique index (email, code), TTL index มีจริง (ตรวจ `listIndexes`, ไม่รอ TTL monitor), time series collection สร้างถูก, aggregation รายวัน/ประเทศ/อุปกรณ์, nightly job → `linkDailyStats`, worker `insertMany` + `$inc clickCount`, ลบบัญชีลบครบทุก collection, soft delete (`deletedAt`) และ code เดิมไม่ถูกนำกลับมาใช้ | บอส/ภูมิ + แพร           | ทุก PR / CI                                                                           | ผ่าน 100%                                                                        |
| API         | Supertest บน Nest app จริง + memory-server                                                                                | ทุก endpoint ใน §2: status, body, รูปแบบ error `{error:{code,message}}` และ code ต้องอยู่ใน `packages/shared/src/errors.ts`, auth, validation, IDOR, rate limit, cookie flags                                                                                                                                                                  | แพร (หลัก)              | ทุก PR / CI                                                                           | ผ่าน 100%, ทุก endpoint มีอย่างน้อย 1 happy + 1 error + 1 IDOR (ถ้ามี `:id`)           |
| E2E         | Playwright (Chromium, WebKit, Firefox; viewport 375×667, 768×1024, 1440×900)                                             | flow ผู้ใช้จริงบน FE+API local/staging, ธีม Light/Dark, a11y ด้วย `@axe-core/playwright`, visual snapshot                                                                                                                                                                                                                                       | แพร                    | ทุก PR ที่แตะ `apps/web` (Chromium), nightly (ครบทุก browser)                            | flow หลักผ่าน 100%, axe ไม่มี serious/critical                                      |
| Load        | k6                                                                                                                       | redirect `/r/:code` และ `/{code}` (cache hit / miss), คิวคลิกไม่ตกหล่น, rate limit redirect                                                                                                                                                                                                                                                   | แพร + ภูมิ               | k6 smoke ใน CI (service containers) ตั้งแต่ระยะ 2, เต็มรูปแบบบน staging ระยะ 4 และก่อนปล่อย | ดู §5                                                                            |
| Security    | Supertest + Playwright + เช็กลิสต์ §3 (+ OWASP ZAP baseline บน staging เมื่อพร้อม)                                             | IDOR, injection, SSRF, brute force ฯลฯ                                                                                                                                                                                                                                                                                                    | แพร (บอสแก้, ไผ่รีวิว)     | API test ทุก PR, ZAP ก่อนปล่อย                                                          | ไม่มี High/Critical ค้าง                                                           |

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

| ID         | กรณี                                                  | คาดหวัง                                                                                                                                                                                                      | P   |
| ---------- | ---------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --- |
| API-REG-01 | ข้อมูลถูกต้อง + captcha ผ่าน                              | 201 `{user}` ไม่มี `passwordHash`, `emailVerified=false`, MailService ได้อีเมลยืนยัน 1 ฉบับ; ลิงก์ในเมลเป็น `${APP_URL}/auth/verify-email?token=` และเมลรีเซ็ตเป็น `${APP_URL}/auth/reset-password?token=` (API-REG-01b) | P1  |
| API-REG-02 | รหัสผ่าน 9 ตัว / 10 ตัว (ขอบเขต)                         | 400 / 201                                                                                                                                                                                                   | P1  |
| API-REG-03 | อีเมลรูปแบบผิด, ว่าง, ยาวเกิน                             | 400 VALIDATION_ERROR                                                                                                                                                                                        | P1  |
| API-REG-04 | อีเมลซ้ำ (รวมตัวพิมพ์ใหญ่ `A@x` vs `a@x` และช่องว่างหน้า/หลัง) | **201 body โครงสร้างเดียวกับกรณีปกติ** (ไม่มี id/ข้อมูลของบัญชีเดิม), ไม่สร้างบัญชีซ้ำ, ข้อมูลบัญชีเดิม (รหัสผ่าน/ชื่อ) ไม่เปลี่ยน, MailService ส่งอีเมลแจ้งเจ้าของบัญชีเดิม 1 ฉบับ (ไม่ใช่อีเมลยืนยัน)                                               | P1  |
| API-REG-05 | captchaToken ไม่มี / ไม่ผ่าน (test key ที่ fail)           | 400/403 `CAPTCHA_FAILED`, ไม่สร้าง user                                                                                                                                                                       | P1  |
| API-REG-06 | ฟิลด์เกิน เช่น `role:"admin"`, `emailVerified:true`      | 400 (forbidNonWhitelisted) และ user ไม่ได้ admin                                                                                                                                                              | P1  |
| API-REG-07 | `name` มี HTML/script                                 | เก็บเป็นข้อความ, แสดงผลถูก escape (ดู SEC-XSS)                                                                                                                                                                   | P2  |
| API-REG-08 | รหัสผ่านถูกเก็บเป็น argon2id                              | ตรวจใน DB ขึ้นต้น `$argon2id$`                                                                                                                                                                                 | P1  |

### 2.2 POST /auth/verify-email, /auth/resend-verification

| ID         | กรณี                                                                                   | คาดหวัง                                                                                                  | P   |
| ---------- | ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- | --- |
| API-VER-01 | token ถูกต้อง                                                                           | 204, `emailVerified=true`                                                                               | P1  |
| API-VER-02 | token ผิด / ใช้ซ้ำครั้งที่ 2 → `TOKEN_INVALID`; หมดอายุ (>24 ชม.) → **`TOKEN_EXPIRED`** เท่านั้น | 400                                                                                                     | P1  |
| API-VER-03 | ใน DB เก็บเป็น hash ไม่ใช่ token ดิบ                                                       | ตรวจ collection                                                                                         | P1  |
| API-VER-04 | resend: อีเมลมีจริง, ไม่มีจริง, ยืนยันแล้ว                                                     | 204 ทุกกรณี, body/headers เหมือนกัน, เวลาตอบต่างกันไม่เกิน ~100ms (ค่าเฉลี่ย 20 ครั้ง)                               | P1  |
| API-VER-05 | resend: captcha ไม่ผ่าน                                                                 | 400/403 `CAPTCHA_FAILED`                                                                                | P2  |
| API-VER-06 | resend รัว ๆ                                                                           | ติด rate limit auth 10/นาที/IP → 429 `RATE_LIMITED`                                                       | P2  |
| API-VER-07 | สมัครด้วยอีเมลคนอื่น แล้วเจ้าของอีเมลเปิดลิงก์                                                   | ไม่มีรหัสผ่านที่สมัคร → ไม่ยืนยัน; รหัสผิด 403 และลิงก์ยังใช้ได้; ผิด 5 ครั้ง → 423; ลืมรหัสผ่าน → รหัสเดิมและ session เดิมใช้ไม่ได้ | P1  |

### 2.3 POST /auth/login

| ID         | กรณี                                         | คาดหวัง                                                                                                                | P   |
| ---------- | ------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- | --- |
| API-LOG-01 | ถูกต้อง                                       | 200 `{accessToken,user}`, cookie `refresh_token` `HttpOnly; Secure; SameSite=Lax; Path=/api/v1/auth`, Max-Age ≈ 30 วัน | P1  |
| API-LOG-02 | รหัสผิด vs อีเมลไม่มี                            | 401 `INVALID_CREDENTIALS` code+message เหมือนกันทุกตัวอักษร (กันเดาอีเมล)                                                    | P1  |
| API-LOG-03 | ผู้ใช้ยังไม่ยืนยันอีเมล                             | ล็อกอินได้ 200, `user.emailVerified=false`; POST /links → 403 `EMAIL_NOT_VERIFIED`; GET /links, GET /me ใช้ได้             | P1  |
| API-LOG-04 | ผิด 5 ครั้งใน 15 นาที (email+IP เดียวกัน)         | ครั้งที่ 6 → **423** `ACCOUNT_LOCKED` แม้รหัสถูก; หลัง 15 นาที (fake time) ล็อกอินได้                                             | P1  |
| API-LOG-05 | access JWT หมดอายุหลัง 15 นาที                 | GET /me ด้วย token เก่า → 401                                                                                           | P1  |
| API-LOG-06 | JWT ปลอม: alg=none, เซ็นด้วย key อื่น, แก้ `sub` | 401                                                                                                                   | P1  |

### 2.4 POST /auth/refresh, /auth/logout

| ID         | กรณี                                      | คาดหวัง                                                                                                                         | P   |
| ---------- | ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ | --- |
| API-REF-01 | cookie ถูกต้อง                             | 200 accessToken ใหม่ + cookie ใหม่ (ค่าไม่ซ้ำเดิม)                                                                                   | P1  |
| API-REF-02 | ไม่มี cookie / cookie มั่ว                   | 401                                                                                                                            | P1  |
| API-REF-03 | ใช้ refresh token เดิมซ้ำหลังหมุนแล้ว          | 401 และ **revoke ทั้ง family** (`familyId` เดียวกัน; token ใหม่ที่ได้จาก REF-01 ก็ใช้ไม่ได้, ใน DB ไม่มี token ของ family ที่ `revokedAt` ว่าง) | P1  |
| API-REF-04 | refresh หลังหมดอายุ 30 วัน (fake time)      | 401                                                                                                                            | P2  |
| API-REF-05 | logout                                   | 204, cookie ถูกล้าง, refresh token เดิมใช้ไม่ได้                                                                                     | P1  |
| API-REF-06 | refresh พร้อมกัน 2 request ด้วย cookie เดียว | ผลคงที่ตามที่ตกลง (ไม่ crash, ไม่ได้ 2 ชุดที่ใช้ได้ทั้งคู่)                                                                                    | P2  |

### 2.5 POST /auth/forgot-password, /auth/reset-password

| ID        | กรณี                                                                            | คาดหวัง                                                            | P   |
| --------- | ------------------------------------------------------------------------------ | ----------------------------------------------------------------- | --- |
| API-PW-01 | อีเมลมี / ไม่มี                                                                    | 204 ทั้งคู่ body+headers เหมือนกัน, เวลาตอบใกล้เคียง; ส่งเมลเฉพาะอีเมลที่มี    | P1  |
| API-PW-02 | captcha ไม่ผ่าน                                                                  | 400/403 `CAPTCHA_FAILED`                                          | P1  |
| API-PW-03 | reset ด้วย token ถูก                                                             | 204, ล็อกอินด้วยรหัสใหม่ได้, รหัสเก่าไม่ได้, **refresh token ทั้งหมด revoke** | P1  |
| API-PW-04 | token ใช้ซ้ำ / ผิด → `TOKEN_INVALID`; หมดอายุ (>1 ชม.) → **`TOKEN_EXPIRED`** เท่านั้น | 400                                                               | P1  |
| API-PW-05 | newPassword < 10 ตัว                                                            | 400 `VALIDATION_ERROR`                                            | P1  |
| API-PW-06 | ขอ reset 2 ครั้ง ใช้ token อันแรก                                                  | ตามที่ตกลง (แนะนำ: อันเก่าใช้ไม่ได้)                                     | P2  |
| API-PW-07 | ลิงก์รีเซ็ตในอีเมลใช้ `APP_URL` ไม่ใช้ Host header                                     | ส่ง `Host: evil.test` แล้วลิงก์ในเมลยังเป็นโดเมนเรา                     | P1  |

### 2.6 GET /me, POST /me/delete

| ID        | กรณี                                                       | คาดหวัง                                                                                                                                                                                                                                                                                                                                                 | P   |
| --------- | --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --- |
| API-ME-01 | มี JWT                                                     | 200 `{user}` ไม่มี passwordHash                                                                                                                                                                                                                                                                                                                          | P1  |
| API-ME-02 | ไม่มี JWT                                                   | 401                                                                                                                                                                                                                                                                                                                                                    | P1  |
| API-ME-03 | `POST /me/delete` body `{password}` ถูก                    | 204; users, refreshTokens, passwordResets, emailVerifications, links (รวมที่ soft delete), clicks, linkDailyStats ของ user หายหมด; **code ทุกตัว (รวมที่ soft delete) อยู่ใน `retiredCodes` `{code, retiredAt}` ไม่มีข้อมูลส่วนตัว**; cache Redis ของ code ถูกลบ; `/r/:code` เดิม → 404 ทันที; access/refresh เดิม → 401; ล็อกอินไม่ได้; ข้อมูล userB ไม่กระทบ; สมัครอีเมลเดิมใหม่ได้ | P1  |
| API-ME-04 | `POST /me/delete` รหัสผิด / ไม่ส่ง body                       | **403** `INVALID_CREDENTIALS` (ไม่ใช่ 401 เพื่อไม่ให้หน้าเว็บคิดว่า session หลุด) / 400 `VALIDATION_ERROR`; ไม่ลบอะไร                                                                                                                                                                                                                                              | P1  |
| API-ME-05 | `DELETE /me` (route เก่า)                                  | 404/405 ไม่ลบอะไร                                                                                                                                                                                                                                                                                                                                       | P2  |
| API-ME-06 | สร้าง alias เท่ากับ code ใน `retiredCodes` (code สุ่มก็ต้องเลี่ยง) | 409 `ALIAS_TAKEN`                                                                                                                                                                                                                                                                                                                                      | P1  |

### 2.7 POST /links

| ID                                                  | กรณี                                                                                                                                                                                                                                          | คาดหวัง                                                                                                             | P   |
| --------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ | --- |
| API-LNK-01                                          | URL https ปกติ                                                                                                                                                                                                                                | 201 `{link}` ครบทุกฟิลด์ตาม contract, `code` ตรง `^[a-z0-9]{7}$` (base36 ตัวพิมพ์เล็ก), `shortUrl` = `${APP_URL}/${code}` | P1  |
| API-LNK-02                                          | user ยังไม่ยืนยันอีเมล                                                                                                                                                                                                                            | 403 `EMAIL_NOT_VERIFIED`, ไม่มีลิงก์ถูกสร้าง                                                                             | P1  |
| API-LNK-03                                          | scheme อื่น: `javascript:`, `data:`, `file:`, `ftp:`, `mailto:`, ไม่มี scheme                                                                                                                                                                    | 400 `URL_INVALID`                                                                                                  | P1  |
| API-LNK-04                                          | ยาว 2048 / 2049 ตัว                                                                                                                                                                                                                           | 201 / 400 `URL_INVALID`                                                                                            | P1  |
| API-LNK-05                                          | alias ใหม่ถูกกฎ เช่น `my-link_1`; ส่ง `MyLink`                                                                                                                                                                                                   | 201 code = alias ตัวพิมพ์เล็ก (`mylink`)                                                                               | P1  |
| API-LNK-06                                          | alias ซ้ำ (รวมของคนอื่น, ต่างตัวพิมพ์ `MYLINK` vs `mylink`, ซ้ำกับ code สุ่มที่มีอยู่, ซ้ำกับ code ที่ถูก soft delete แล้ว, ซ้ำกับ `retiredCodes`)                                                                                                                   | 409 `ALIAS_TAKEN`                                                                                                  | P1  |
| API-LNK-07                                          | alias คำสงวนทุกคำใน `packages/shared/src/reserved.ts` (วนจากไฟล์จริง ไม่ hardcode; รวมคำที่เพิ่มใน §10.5 เช่น `auth`, `me`, `links`, `stats`, `docs`, `status`) + ตัวพิมพ์ต่างกัน (`API`, `Admin`)                                                         | 400 `ALIAS_RESERVED`                                                                                               | P1  |
| API-LNK-08                                          | กฎ `^[a-z0-9_-]{3,32}$` หลังแปลงตัวพิมพ์เล็ก: ยาว 2/3/32/33 ตัว → 400/201/201/400; ขึ้นต้นหรือลงท้าย `-`/`_` (`-abc`, `abc_`) → 400; กลางคำได้ (`a-b_c`) → 201; อักขระแปลก `/`, `.`, `%2F`, ช่องว่าง, emoji, ภาษาไทย, `İ` (ตัวที่แปลงเล็กแล้วเปลี่ยนความยาว) → 400 | 400 `VALIDATION_ERROR`                                                                                             | P1  |
| API-LNK-09                                          | alias คำต้องห้ามใน `reserved.ts` (คำหยาบ/ชื่อแบรนด์ รวม `macdev`, `www`, `mail`, `oauth`, `payment`, `wallet` ฯลฯ) ทุกตัวพิมพ์                                                                                                                        | 400 `ALIAS_RESERVED`                                                                                               | P2  |
| API-LNK-10                                          | โดเมนใน blocklist (`URL_BLOCKLIST` ของแอป, รวม subdomain `x.bad.test`, ตัวพิมพ์ใหญ่, `.` ท้าย)                                                                                                                                                    | 400 `URL_UNSAFE`                                                                                                   | P1  |
| API-LNK-11                                          | Safe Browsing mock ตอบ "อันตราย"                                                                                                                                                                                                              | 400 `URL_UNSAFE`                                                                                                   | P1  |
| API-LNK-12                                          | Safe Browsing mock timeout/500                                                                                                                                                                                                               | 201 แต่ `status=flagged`, มี job ตรวจซ้ำ                                                                              | P1  |
| API-LNK-13                                          | ส่ง `userId`, `clickCount`, `status`, `code`, `deletedAt` มาเอง                                                                                                                                                                               | 400 `VALIDATION_ERROR` (forbidNonWhitelisted)                                                                      | P1  |
| API-LNK-14                                          | rate limit 30/ชม./user และ 100/วัน/user                                                                                                                                                                                                       | ครั้งที่ 31 → 429 `RATE_LIMITED` + header `Retry-After`                                                                | P1  |
| API-LNK-15                                          | สร้างพร้อมกัน 50 request ไม่มี alias                                                                                                                                                                                                              | code ไม่ซ้ำกันเลย (unique index + retry เมื่อชน)                                                                        | P2  |
| API-LNK-15b                                         | mock ตัวสุ่มให้ชน 4 ครั้งแล้วครั้งที่ 5 ไม่ชน / ชนครบ 5 ครั้ง                                                                                                                                                                                              | 201 / error ตาม §7 (ไม่ใช่ 500 ดิบ, ไม่สร้างลิงก์)                                                                        | P2  |
| API-LNK-16                                          | ชี้มาที่โดเมนตัวเอง (`short.macdev.online`, ตัวพิมพ์ใหญ่, มี port, มี `.` ท้าย)                                                                                                                                                                          | 400 `URL_SELF_REFERENCE`                                                                                           | P1  |
| API-LNK-17                                          | Redis ล่ม (หยุด redis-memory-server ระหว่าง test)                                                                                                                                                                                               | 503 `SERVICE_UNAVAILABLE` ไม่สร้างลิงก์ (fail-closed)                                                                  | P1  |
| (ดู SEC-SSRF สำหรับ IP ภายใน → `URL_PRIVATE_NETWORK`) |                                                                                                                                                                                                                                              |                                                                                                                    |     |

### 2.8 GET /links (รายการ)

| ID         | กรณี                                                                                                                                               | คาดหวัง                                                                                                                          | P   |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- | --- |
| API-LST-01 | ค่าเริ่มต้น                                                                                                                                           | `{items,total,page}`, page=1, ≤20 รายการ, เรียง createdAt ใหม่ → เก่า, **เห็นเฉพาะของตัวเอง**, ไม่มีลิงก์ที่ถูก soft delete (total ไม่นับด้วย) | P1  |
| API-LST-02 | limit=100 / 101 / 0 / -1 / `abc` / `1.5`                                                                                                          | 200 / 400 `VALIDATION_ERROR` ทุกค่าที่ไม่ถูก (ไม่ปัดค่าเงียบ ๆ)                                                                           | P1  |
| API-LST-03 | page เกินจำนวนจริง                                                                                                                                  | 200 items ว่าง, total ถูก                                                                                                         | P2  |
| API-LST-04 | `q` ค้นหาบางส่วนของ code/title/originalUrl ทุกคำต้องตรง (AND), อักขระพิเศษเป็นตัวอักษร, ไทย                                                                | ได้เฉพาะที่ตรง และของตัวเอง (userB มีลิงก์ title เดียวกัน ต้องไม่ติดมา)                                                                     | P1  |
| API-LST-05 | `status=ok/flagged/blocked`, ค่าไม่ถูก                                                                                                               | กรองถูก / 400 `VALIDATION_ERROR`                                                                                                 | P2  |
| API-LST-06 | `sort` = `createdAt`, `-createdAt`, `clickCount`, `-clickCount` → 200 เรียงถูก; ค่าอื่น เช่น `userId`, `passwordHash`, `title` → 400 `VALIDATION_ERROR` | ✓                                                                                                                               | P2  |
| API-LST-07 | `q[$ne]=x`, `q[$regex]=.*`                                                                                                                        | 400 หรือถูกตีเป็นข้อความ (ดู SEC-NOSQL)                                                                                               | P1  |

### 2.9 GET / PATCH / DELETE /links/:id

| ID         | กรณี                                                            | คาดหวัง                                                                                                  | P   |
| ---------- | -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- | --- |
| API-ID-01  | GET ของตัวเอง                                                   | 200                                                                                                     | P1  |
| API-ID-02  | id ไม่ใช่ ObjectId (`abc`, `{"$ne":null}`)                       | **404 `NOT_FOUND`** ไม่ใช่ 500                                                                            | P1  |
| API-ID-03  | id ไม่มีอยู่ / ถูก soft delete แล้ว (GET, PATCH, QR, stats)          | 404 `NOT_FOUND`                                                                                         | P1  |
| API-ID-04  | PATCH originalUrl ใหม่                                          | 200, ผ่านการตรวจ URL ใหม่ทั้งหมด (blocklist, SSRF), **cache Redis ถูกล้าง** → `/r/:code` พาไปที่ใหม่ทันที          | P1  |
| API-ID-05  | PATCH isActive=false                                           | `/r/:code` → 410 ทันที (cache ถูกล้าง); true กลับ → 302                                                      | P1  |
| API-ID-06  | PATCH ส่ง `code`, `userId`, `clickCount`, `status`, `deletedAt` | 400 `VALIDATION_ERROR`                                                                                  | P1  |
| API-ID-07  | PATCH body ว่าง                                                 | 400 `VALIDATION_ERROR`                                                                                  | P3  |
| API-ID-08  | DELETE                                                         | 204, ใน DB มี `deletedAt` (soft delete), GET → 404, `/r/:code` → 404 ทันที (cache ถูกลบ), ไม่อยู่ในรายการ/ค้นหา | P1  |
| API-ID-08b | สร้าง alias ด้วย code ที่ถูกลบไปแล้ว (ทั้งของตัวเองและของคนอื่น)          | 409 `ALIAS_TAKEN` (ห้ามนำ code กลับมาใช้); code สุ่มใหม่ก็ไม่ชน code ที่ถูกลบหรืออยู่ใน `retiredCodes`                | P1  |
| API-ID-09  | DELETE ซ้ำ                                                      | 404                                                                                                     | P2  |
| API-ID-10  | `updatedAt` เปลี่ยนหลัง PATCH                                     | ✓                                                                                                       | P3  |

### 2.10 GET /links/:id/qr

| ID        | กรณี                                                  | คาดหวัง                                                                                      | P   |
| --------- | ---------------------------------------------------- | ------------------------------------------------------------------------------------------- | --- |
| API-QR-01 | format=png / svg                                     | 200, `Content-Type` image/png / image/svg+xml, ถอดรหัส QR ได้เป็น `shortUrl` (ใช้ jsQR ใน test) | P1  |
| API-QR-02 | format อื่น / ไม่ส่ง                                     | 400 / png                                                                                   | P2  |
| API-QR-03 | SVG ไม่มี `<script>` หรือข้อความจาก title ฝังโดยไม่ escape | ✓                                                                                           | P1  |

### 2.11 Stats: GET /stats/overview, GET /links/:id/stats

| ID        | กรณี                                                      | คาดหวัง                                                                                                                                                                                         | P   |
| --------- | -------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --- |
| API-ST-01 | ช่วง 7 วัน มี clicks factory                                | ยอดรวม/รายวันตรงกับข้อมูลที่ใส่, รูปแบบตรง contract                                                                                                                                                    | P1  |
| API-ST-02 | คลิกเวลา 23:59 และ 00:01 ตามเวลาไทย                       | อยู่คนละวันถูกต้อง (Asia/Bangkok ไม่ใช่ UTC)                                                                                                                                                          | P1  |
| API-ST-03 | ช่วง > 90 วัน                                              | อ่านจาก linkDailyStats, ยอดตรงกับผล nightly job                                                                                                                                                  | P1  |
| API-ST-04 | ช่วงคร่อม 90 วัน (บางส่วนดิบ บางส่วนสรุป)                       | ไม่นับซ้ำ ไม่ตกหล่น                                                                                                                                                                                 | P1  |
| API-ST-05 | from > to, รูปแบบวันผิด, ช่วงยาวผิดปกติ (10 ปี)                 | 400 `VALIDATION_ERROR`                                                                                                                                                                         | P2  |
| API-ST-06 | วันที่ไม่มีคลิก                                                | series มี **ทุกวัน** ในช่วง from–to (ตามเวลา Asia/Bangkok) วันที่ไม่มีคลิก = 0; จำนวนรายการ = จำนวนวันในช่วง; ไม่มีวันซ้ำ                                                                                      | P1  |
| API-ST-07 | overview รวมเฉพาะลิงก์ของตัวเอง; topLinks ไม่มีลิงก์ของคนอื่น     | ✓                                                                                                                                                                                              | P1  |
| API-ST-08 | ไม่มี IP ดิบในผลลัพธ์ใด ๆ                                     | ✓                                                                                                                                                                                              | P1  |
| API-ST-10 | รูปแบบ breakdown                                          | `byCountry`, `byDevice`, `byBrowser`, `byReferrer` เป็นอาร์เรย์ `[{key, count}]` (ไม่ใช่ object) เรียง count มาก → น้อย; key ที่มีจุด เช่น `line.me` และ key แปลก (`$x`, `__proto__`) ไม่พัง ไม่ทำให้ DB error | P1  |
| API-ST-09 | cache Redis 1–5 นาที: คลิกใหม่ไม่โผล่ทันที แต่โผล่หลังหมดอายุ cache | ตรงตามที่ออกแบบ                                                                                                                                                                                  | P3  |

### 2.12 GET /r/:code (redirect)

| ID       | กรณี                                                                                            | คาดหวัง                                                                                                                               | P   |
| -------- | ---------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ | --- |
| API-R-01 | code มีอยู่ active ok                                                                             | 302, `Location` = originalUrl ตรงทุกตัวอักษร (รวม query/fragment/unicode), มี `Cache-Control` ที่ไม่ทำให้ browser cache ถาวร                 | P1  |
| API-R-02 | ไม่มี code / ลิงก์ถูก soft delete                                                                   | 404 หน้าสวย ไม่มี stack, สองกรณีตอบเหมือนกัน                                                                                               | P1  |
| API-R-03 | isActive=false                                                                                 | 410 หน้า "ลิงก์ถูกปิดใช้งาน", ไม่มี `Location`                                                                                               | P1  |
| API-R-04 | status=flagged                                                                                 | 200 หน้าเตือนแสดงปลายทาง ไม่มี `Location`; กดยืนยันแล้วจึงไปปลายทาง; ปุ่มยืนยันกันการส่งต่อแบบอัตโนมัติ (ไม่มี meta refresh/JS redirect เอง)             | P1  |
| API-R-05 | status=blocked                                                                                 | 410 หน้า "ลิงก์ถูกระงับเพราะไม่ปลอดภัย" (ไม่ใช่ 451), ไม่เปิดเผย URL ปลายทางเป็นลิงก์กดได้                                                          | P1  |
| API-R-06 | ตัวพิมพ์ต่างกัน `AbC1234` vs `abc1234`                                                              | redirect ไปที่เดียวกัน (แปลงเป็นตัวพิมพ์เล็กก่อนค้นหา) ทั้ง cache hit และ miss                                                                    | P1  |
| API-R-07 | cache miss → hit                                                                               | ครั้งที่ 2 ไม่ query Mongo (spy), TTL Redis ≈ 1 ชม.                                                                                       | P1  |
| API-R-08 | คลิกถูกบันทึก                                                                                      | job เข้าคิว, worker บันทึก clicks (ipHash ไม่ใช่ IP ดิบ, country/device/browser/referrer ถูก), clickCount +1                                 | P1  |
| API-R-09 | Redis ล่ม (หยุด redis ระหว่าง test)                                                               | redirect ยัง 302 จาก Mongo (fail-open), ข้ามการบันทึกคลิกและมี log warning, rate limit redirect ปล่อยผ่าน, ไม่ 500; Redis กลับมาแล้วบันทึกคลิกต่อได้ | P1  |
| API-R-10 | rate limit 300/นาที/IP                                                                          | ครั้งที่ 301 → 429 `RATE_LIMITED`                                                                                                        | P2  |
| API-R-11 | `/{code}` ผ่าน Next.js ได้ผลเหมือน `/r/:code` ทุกกรณีข้างบน; คำสงวน (`/login`, `/app`) ไม่ถูกตีเป็น code | ✓                                                                                                                                    | P1  |

### 2.13 GET /health

| ID       | กรณี                      | คาดหวัง                                                                                                                        | P   |
| -------- | ------------------------ | ----------------------------------------------------------------------------------------------------------------------------- | --- |
| API-H-01 | ปกติ `GET /api/v1/health` | 200 `{status:"ok", mongo:"up", redis:"up"}`                                                                                   | P1  |
| API-H-02 | Redis ล่ม / Mongo ล่ม      | Redis ล่ม → **200** `status:"degraded"`, `redis:"down"`; Mongo ล่ม → **503** `mongo:"down"`; ไม่เปิดเผย connection string/version | P1  |

### 2.14 ทั่วทุก endpoint

- ทุก endpoint ที่ต้องมี JWT: ไม่มี token / token หมดอายุ / token ของ user ที่ถูกลบแล้ว → 401
- Body ไม่ใช่ JSON, JSON เสีย, body ใหญ่เกิน (เช่น 1MB) → 400/413 ไม่ใช่ 500
- Security headers (Helmet + CSP) มีครบ, CORS ตอบเฉพาะ origin หน้าเว็บ (ลอง `Origin: https://evil.test` ต้องไม่ได้ `Access-Control-Allow-Origin`)
- ตรวจกับ `docs/openapi.yaml`: response จริงต้องผ่าน schema (ใช้ jest-openapi หรือเทียบเท่า)
- ทุก `error.code` ที่ test เจอต้องอยู่ใน `packages/shared/src/errors.ts` (test import จากไฟล์นี้ ห้าม hardcode string) และ 500 ใด ๆ ต้องเป็น `INTERNAL_ERROR` ไม่มีรายละเอียดภายใน
- Auth endpoint ทุกตัวเมื่อ Redis ล่ม → 503 `SERVICE_UNAVAILABLE` (fail-closed)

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
| SEC-IDOR-08 | `POST /me/delete` ของ A ไม่ลบข้อมูล B (ลิงก์, คลิก, redirect ของ B ยังใช้ได้)                                    | ☐   |
| SEC-IDOR-09 | ส่ง `userId` ของ B ใน body/query ทุก endpoint → 400 และไม่มีผล                                              | ☐   |
| SEC-IDOR-10 | ตรวจโค้ด (static): ไม่มี `findById`/`findOne({_id})` ตรงใน module links/stats (ESLint rule หรือ grep ใน CI) | ☐   |
| SEC-IDOR-11 | test อัตโนมัติวนทุก route ที่มี `:id` จาก router ของ Nest เพื่อกันลืม endpoint ใหม่                                 | ☐   |

### 3.2 NoSQL injection

| ID           | กรณี                                                                  | คาดหวัง                      | ☐   |
| ------------ | -------------------------------------------------------------------- | --------------------------- | --- |
| SEC-NOSQL-01 | login `{"email":{"$ne":null},"password":{"$ne":null}}`               | 400, ไม่ได้ token             | ☐   |
| SEC-NOSQL-02 | login `email: {"$regex":".*"}`                                       | 400                         | ☐   |
| SEC-NOSQL-03 | query string `?q[$ne]=`, `?status[$in][]=blocked`, `?sort[$where]=`  | 400                         | ☐   |
| SEC-NOSQL-04 | verify/reset token เป็น object `{"$gt":""}`                           | 400                         | ☐   |
| SEC-NOSQL-05 | `:id` = `{"$ne":null}` (URL-encoded)                                 | 400/404                     | ☐   |
| SEC-NOSQL-06 | `q` มี regex อันตราย `(a+)+$` (ReDoS)                                  | ตอบภายใน 1 วิ (escape ก่อนใช้) | ☐   |
| SEC-NOSQL-07 | ตรวจ config: `sanitizeFilter: true`, `strictQuery: true` เปิดจริงตอนบูต | ☐                           |

### 3.3 Open redirect / SSRF (ตอนสร้างและแก้ลิงก์)

| ID          | URL ทดสอบ                                                                                                 | คาดหวัง                                                                                                                      | ☐   |
| ----------- | --------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- | --- |
| ทุกข้อ        | คาดหวัง error code                                                                                         | IP/โฮสต์ภายใน → `URL_PRIVATE_NETWORK`, โดเมนตัวเอง → `URL_SELF_REFERENCE`, blocklist → `URL_UNSAFE`, URL ผิดรูป → `URL_INVALID` |     |
| SEC-SSRF-01 | `http://127.0.0.1`, `http://localhost`, `http://[::1]`, `http://0.0.0.0`                                  | 400                                                                                                                         | ☐   |
| SEC-SSRF-02 | private: `10.x`, `172.16–31.x`, `192.168.x`, `100.64.x` (CGNAT)                                           | 400                                                                                                                         | ☐   |
| SEC-SSRF-03 | link-local/metadata: `169.254.169.254`, `fe80::`, `fd00::`                                                | 400                                                                                                                         | ☐   |
| SEC-SSRF-04 | รูปแบบ IP แปลก: `2130706433`, `0x7f000001`, `0177.0.0.1`, `127.1`, `::ffff:127.0.0.1`                      | 400                                                                                                                         | ☐   |
| SEC-SSRF-05 | โดเมนที่ resolve เป็น IP ภายใน (mock DNS เช่น `internal.test → 10.0.0.1`, `*.nip.io`)                         | 400                                                                                                                         | ☐   |
| SEC-SSRF-06 | userinfo หลอก `https://short.macdev.online@evil.test`, `https://evil.test\@good.test`, `user:pass@`       | 400 `URL_INVALID` (แอปไม่รับ URL ที่มี user/password หรือ `\`)                                                                    | ☐   |
| SEC-SSRF-07 | IDN/punycode, ตัวพิมพ์ใหญ่, จุดท้ายโดเมน หลบ blocklist                                                          | ยังโดนบล็อก                                                                                                                   | ☐   |
| SEC-SSRF-08 | ย่อลิงก์ของเราซ้อน / ลิงก์ shortener อื่นชี้วนกลับมา                                                                 | 400 (โดเมนตัวเอง)                                                                                                            | ☐   |
| SEC-SSRF-09 | ระบบไม่ fetch ปลายทางเอง (ไม่มี request ออกไปที่ URL ผู้ใช้ ตรวจด้วย nock ว่าไม่มี outbound นอกจาก Safe Browsing/DNS) | ☐                                                                                                                           |
| SEC-SSRF-10 | `Location` header ไม่มี CRLF injection (`%0d%0a` ใน URL)                                                    | ☐                                                                                                                           |
| หมายเหตุ     | DNS rebinding: ตรวจตอนสร้างเท่านั้น ถ้าระบบไม่ fetch ปลายทาง ความเสี่ยง SSRF ต่ำ; บันทึกเป็นข้อจำกัดที่ยอมรับ              |                                                                                                                             |     |

### 3.4 Brute force / Rate limit / CAPTCHA

| ID         | กรณี                                                                                                                                         | ☐   |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------- | --- |
| SEC-BF-01  | login ผิด 5 ครั้ง/15 นาที ต่อ email+IP → ล็อกชั่วคราว (API-LOG-04)                                                                                  | ☐   |
| SEC-BF-02  | กระจายหลาย email จาก IP เดียว → ติด auth 10/นาที/IP                                                                                            | ☐   |
| SEC-BF-03  | ปลอม `X-Forwarded-For` เพื่อเปลี่ยน IP → ไม่ช่วยหลบ limit (trust proxy ตั้งเฉพาะ proxy ของเรา)                                                      | ☐   |
| SEC-BF-04  | ข้อความตอนถูกล็อกไม่บอกว่าอีเมลมีอยู่ (อีเมลไม่มีจริงก็ล็อกเหมือนกัน)                                                                                        | ☐   |
| SEC-BF-05  | เดารหัสบัญชีเดียวจากหลาย IP → ผิด 10 ครั้ง/60 นาที แล้วต้องผ่าน Turnstile (`CAPTCHA_REQUIRED`); เจ้าของยังเข้าได้; อีเมลที่ไม่มีจริงตอบเหมือนกัน                   | ☐   |
| SEC-RL-01  | สร้างลิงก์ 30/ชม., 100/วัน ต่อ user (API-LNK-14)                                                                                                 | ☐   |
| SEC-RL-02  | redirect 300/นาที/IP (API-R-10)                                                                                                              | ☐   |
| SEC-RL-03  | 429 มี `Retry-After`, รูปแบบ error ตาม contract, limit คืนหลังหมดช่วง (fake time)                                                                | ☐   |
| SEC-RL-04  | limit ใช้ Redis กลาง (2 instance ของ API นับร่วมกัน)                                                                                            | ☐   |
| SEC-RL-05  | Redis ล่ม: auth และสร้างลิงก์ตอบ 503 `SERVICE_UNAVAILABLE` (หลบ rate limit ไม่ได้); redirect ปล่อยผ่าน limit ชั่วคราวตามที่ตกลง (ยอมรับความเสี่ยง, บันทึกไว้) | ☐   |
| SEC-RL-07  | `/auth/refresh` และ `/auth/logout` ใช้โควตาร่วมกัน 120/นาที/IP แยกจาก auth 10/นาที/IP; auth เต็มแล้ว logout ยังได้ 204 และ token ถูกยกเลิก             | ☐   |
| SEC-CAP-01 | register / resend / forgot ไม่มี captcha หรือ token ไม่ผ่าน → ปฏิเสธ                                                                              | ☐   |
| SEC-CAP-02 | ใช้ captcha token เดิมซ้ำ (Turnstile token ใช้ได้ครั้งเดียว; ทดสอบบน staging เพราะ test key ผ่านเสมอ)                                                | ☐   |
| SEC-CAP-03 | Production ไม่ได้ใช้ test key (ตรวจ env ตอนบูต: ถ้า NODE_ENV=production + test key → ไม่บูต)                                                       | ☐   |
| SEC-CAP-04 | token ของ Turnstile จาก host หรือ action อื่น → ปฏิเสธ; test key ยังใช้ได้นอก production                                                           | ☐   |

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
| SEC-RT-01   | ใช้ refresh token ซ้ำ → revoke ทั้ง family ตาม `familyId` (API-REF-03)                                                | ☐   |
| SEC-RT-02   | cookie flags `HttpOnly; Secure; SameSite=Lax; Path=/api/v1/auth`                                                  | ☐   |
| SEC-RT-03   | เก็บเป็น hash ใน DB (`tokenHash` unique), TTL index ที่ `expiresAt` มีจริง                                              | ☐   |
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

| ID          | จุด                                                                     | คาดหวัง                                                                                                                                  | ☐   |
| ----------- | ---------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- | --- |
| SEC-ENUM-01 | forgot-password อีเมลมี/ไม่มี                                              | status, body, headers, ข้อความ UI เหมือนกัน, เวลาตอบต่าง < 100ms (เฉลี่ย 20 ครั้ง; ส่งเมลแบบ async)                                              | ☐   |
| SEC-ENUM-02 | resend-verification                                                    | เหมือนข้อบน                                                                                                                               | ☐   |
| SEC-ENUM-03 | login รหัสผิด vs อีเมลไม่มี                                                 | ข้อความเหมือนกัน, เวลาใกล้เคียง (verify argon2 กับ hash ปลอมเมื่อไม่มี user)                                                                      | ☐   |
| SEC-ENUM-04 | register อีเมลซ้ำ vs อีเมลใหม่                                             | 201 ทั้งคู่, body โครงสร้างเดียวกัน, headers เหมือนกัน, เวลาตอบต่าง < 100ms (เฉลี่ย 20 ครั้ง; hash รหัสผ่านทั้ง 2 กรณี, ส่งเมลแบบ async), ข้อความ UI เหมือนกัน | ☐   |
| SEC-ENUM-05 | หน้า UI forgot-password แสดงข้อความกลาง ๆ เช่น "ถ้ามีบัญชีนี้ เราได้ส่งอีเมลให้แล้ว" | ☐                                                                                                                                       |

### 3.9 อื่น ๆ

- ☐ SEC-MISC-01 ไม่มี secret ใน repo (gitleaks ใน CI), `.env.example` มีแต่ชื่อตัวแปร
- ☐ SEC-MISC-02 Error 500 ไม่หลุด stack/ข้อความ Mongo, log ไม่มีรหัสผ่าน/token/IP ดิบ
- ☐ SEC-MISC-03 short code สุ่มจาก CSPRNG (`crypto.randomInt`) ไม่ใช่ `Math.random`; กระจายตัวสม่ำเสมอทั้ง 36 ตัวอักษร (สุ่ม 100,000 ตัว ตรวจ chi-square)
- ☐ SEC-MISC-06 เดา code: base36 7 ตัว ≈ 7.8 × 10¹⁰ แบบ (น้อยกว่า base62 ราว 45 เท่า) ยอมรับได้เพราะมี rate limit redirect 300/นาที/IP; ตรวจว่า 404 ไม่บอกใบ้ว่า code เคยมีอยู่
- ☐ SEC-MISC-04 `npm audit` ไม่มี High/Critical ใน dependency ที่ใช้ runtime
- ☐ SEC-MISC-05 OWASP ZAP baseline บน staging (ระยะ 4) ไม่มี High

---

## 4) UI test (Playwright + ตรวจด้วยตา)

### 4.1 เมทริกซ์

| มิติ      | ค่า                                                                                                                                                                              |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ธีม      | Light, Dark, ตามระบบ (emulate `prefers-color-scheme`)                                                                                                                           |
| อุปกรณ์   | มือถือ 375×667 (iPhone SE), 390×844, แท็บเล็ต 768×1024, เดสก์ท็อป 1440×900                                                                                                            |
| Browser | Chromium (ทุก PR), WebKit + Firefox (nightly)                                                                                                                                    |
| หน้า     | Login, Register, Verify, Forgot/Reset, แถบเตือนยังไม่ยืนยันอีเมล, รายการลิงก์, สร้าง/แก้ลิงก์, QR, Dashboard, หน้ารายละเอียดสถิติ, หน้าเตือน flagged, 404, 410 ปิดใช้งาน, 410 ถูกระงับ, หน้า error 503 |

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
| UI-ERR-01  | ข้อความ error ทุก code ใน `errors.ts` มีข้อความที่ผู้ใช้อ่านเข้าใจ ไม่แสดง code ดิบ                          | ครบทุก code                                                                                  | P2  |
| UI-ERR-02  | ช่อง alias พิมพ์ตัวใหญ่                                                                              | แสดงตัวอย่าง shortUrl เป็นตัวเล็ก, บอกกฎ 3–32 ตัวก่อนกดส่ง                                          | P2  |
| UI-QR-01   | QR ใน Dark mode                                                                                 | QR มีพื้นขาว/ขอบเงียบ สแกนได้ (ถอดด้วย jsQR จาก screenshot)                                       | P1  |

### 4.3 E2E flow หลัก (Playwright)

| ID      | Flow                                                                                                                                                           | P   |
| ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- | --- |
| E2E-01  | สมัคร → เปิดลิงก์ยืนยันจาก MailService ของ test → ล็อกอิน → สร้างลิงก์ → คัดลอก shortUrl → เปิด → ไปถึงปลายทาง                                                               | P1  |
| E2E-02  | ยังไม่ยืนยันอีเมล → ล็อกอินได้, เห็นแถบเตือนพร้อมปุ่มส่งอีเมลยืนยันอีกครั้ง (กดแล้ว MailService ได้เมลใหม่), สร้างลิงก์ไม่ได้และเห็นข้อความจาก `EMAIL_NOT_VERIFIED` → ยืนยันแล้วแถบหายและสร้างได้ | P1  |
| E2E-03  | ลืมรหัส → รีเซ็ต → ล็อกอินรหัสใหม่; session เดิมในอีกแท็บถูกเด้งออกเมื่อ refresh                                                                                              | P1  |
| E2E-04  | สร้าง alias ตัวพิมพ์ผสม → ค้นหา → แก้ปลายทาง → ปิด (เปิดลิงก์ได้ 410) → เปิด → ลบ (404) → สร้าง alias เดิมอีกครั้งไม่ได้                                                          | P1  |
| E2E-04b | ลิงก์ flagged: เปิดแล้วเห็นหน้าเตือน → กดยืนยัน → ถึงปลายทาง; ลิงก์ blocked เห็นหน้าระงับ                                                                                     | P1  |
| E2E-05  | คลิกลิงก์ 3 ครั้ง → Dashboard เห็นยอดหลัง worker ทำงาน (รอแบบ poll ไม่ใช่ sleep ตายตัว)                                                                                  | P1  |
| E2E-06  | ดาวน์โหลด QR PNG/SVG                                                                                                                                            | P2  |
| E2E-07  | access token หมดอายุระหว่างใช้งาน → FE refresh เงียบ ๆ ไม่เด้งออก                                                                                                    | P1  |
| E2E-08  | ออกจากระบบ → กด Back ไม่เห็นข้อมูลเดิม                                                                                                                              | P2  |
| E2E-09  | ลบบัญชี → ล็อกอินไม่ได้, ลิงก์เดิม 404                                                                                                                                  | P1  |
| E2E-10  | ข้อความ error ภาษาไทย/อังกฤษตามที่ออกแบบ ไม่ใช่ code ดิบ                                                                                                              | P3  |

---

## 5) Load test (k6) เฉพาะ redirect

| Scenario                                           | โหลด                                                                                  | เกณฑ์ผ่าน                                                                                         |
| -------------------------------------------------- | ------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| L1 cache hit (code ร้อน 100 ตัว)                     | 200 RPS คงที่ 5 นาที, หลาย IP จำลอง (ปิด rate limit redirect ใน env load หรือใช้ allowlist) | p95 < 50ms ที่ API (เป้าของภูมิ), p99 < 150ms, error < 0.1%                                          |
| L2 cache miss (code สุ่ม 10,000 ตัว, flush Redis ก่อน) | 100 RPS 5 นาที                                                                         | p95 < 150ms, error < 0.1%                                                                       |
| L3 ramp                                            | 0 → 500 RPS ใน 10 นาที                                                                 | หาจุดที่ p95 เกิน 200ms หรือ error > 1% แล้วบันทึกเป็นเพดาน                                              |
| L4 คิวคลิก (Redis ปกติ)                               | หลัง L1 จบ                                                                             | จำนวน docs ใน `clicks` และผลรวม `clickCount` = จำนวน 302 ที่ k6 นับ (ต่างได้ 0) ภายใน 2 นาที, คิวไม่ค้าง |
| L5 rate limit                                      | 1 IP ยิง 400 req/นาที                                                                   | 300 แรก 302, ที่เหลือ 429                                                                          |
| L6 404 code มั่ว                                     | 200 RPS                                                                               | ไม่ query Mongo ทุกครั้งจนช้า (พิจารณา negative cache), p95 < 100ms                                   |
| L7 Redis ล่ม (staging, แจ้งเจ็ทก่อน)                   | 100 RPS, หยุด Redis กลางรอบ 1 นาที                                                      | redirect ยัง 302 (fail-open), p95 < 300ms ช่วง Redis ล่ม, กลับสู่ปกติภายใน 1 นาทีหลัง Redis กลับ          |
| Smoke (CI)                                         | 20 RPS 30 วินาที บน service containers                                                  | error = 0%, p95 < 200ms (ใช้กันถอยหลัง ไม่ใช้วัดประสิทธิภาพจริง)                                         |

- ที่รัน: smoke ใน CI (service containers) ทุก PR ที่แตะ redirect; L1–L7 บน staging ในระยะ 4 (local ด้วย `npm run dev:stack` ใช้ลองสคริปต์เท่านั้น ไม่ใช้ตัวเลขตัดสิน); ไม่ยิง production; ถ้ายิง staging บนผู้ให้บริการฟรี (Render/Upstash/Atlas M0) ต้องเช็กโควตาก่อน และแจ้งเจ็ท
- รายงาน: k6 summary JSON + กราฟ p95/RPS แนบในรายงานผล
- การตัดสิน middleware vs proxy (ARCHITECTURE §2) ในระยะ 2: ใช้ผลวัดของภูมิ + k6 smoke เทียบ 2 แบบบนสภาพแวดล้อมเดียวกัน (ตัวเลขเปรียบเทียบได้ แต่ไม่ใช่ค่าจริงของ production)

---

## 6) เกณฑ์ผ่านแต่ละระยะ (Entry / Exit)

ระดับความรุนแรงบั๊ก: **Critical** = ข้อมูลรั่ว/ข้ามสิทธิ์/ระบบล่ม/ข้อมูลหาย, **High** = ฟีเจอร์หลักใช้ไม่ได้ไม่มีทางเลี่ยง หรือช่องโหว่ใน §3, **Medium** = ใช้ได้แต่ผิด มีทางเลี่ยง, **Low** = ความสวยงาม/ข้อความ

| ระยะ        | เริ่มได้เมื่อ (Entry)                              | ผ่านเมื่อ (Exit)                                                                                                                                                                                                                                                                                                                                                                                 |
| ----------- | --------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1 รากฐาน    | PLAN/ARCHITECTURE v1                          | ☐ Test plan นี้ไผ่ approve ☐ `openapi.yaml` มีครบทุก endpoint §5 ☐ CI รัน `npm test` ได้ (แม้ยังไม่มี test) ☐ `npm run dev:stack` รันบนเครื่องนี้ได้โดยไม่ใช้ Docker และไม่แตะ Mongo ของระบบ ☐ CI มี service containers mongo + redis ☐ `errors.ts` และ `reserved.ts` อยู่ใน `packages/shared` ☐ design tokens 2 โหมดผ่าน contrast AA (แพรตรวจตาราง tokens ของขวัญ) ☐ index ตาม PLAN §3 มีจริง (integration test ของบอส) |
| 2 หลังบ้านหลัก | โค้ด Auth/Links/Redirect ขึ้น PR                 | ☐ unit + integration + API test ของ Auth, Links, Redirect ผ่าน 100% ใน CI ☐ SEC-IDOR ของ links ครบ ☐ SEC-NOSQL, SEC-SSRF, SEC-RT, SEC-ENUM-01..04 ผ่าน ☐ กรณี Redis ล่ม (API-LNK-17, API-R-09) ผ่าน ☐ coverage ตามเป้า §1 ☐ k6 smoke ใน CI เขียว ☐ ไม่มีบั๊ก Critical/High ค้าง                                                                                                                           |
| 3 ฟีเจอร์ครบ  | Analytics, Rate limit, หน้า Links/Dashboard ขึ้น | ☐ API-ST ทั้งหมดผ่าน (รวมตัดวัน Bangkok) ☐ SEC-RL, SEC-BF, SEC-XSS, SEC-CSRF ผ่าน ☐ E2E-01..05 ผ่านบน Chromium ☐ axe ไม่มี serious/critical ทั้ง 2 โหมด ☐ ไม่มี Critical/High ค้าง                                                                                                                                                                                                                          |
| 4 ทดสอบ     | ฟีเจอร์ MVP ครบบน staging                       | ☐ test case P1 ผ่าน 100%, P2 ผ่าน ≥ 95% (ที่เหลือมีบั๊กเปิดและเจ้าของ) ☐ E2E ครบ 3 browser × 2 ธีม × มือถือ/เดสก์ท็อป ☐ k6 L1–L7 บน staging ผ่านเกณฑ์ §5 ☐ ZAP baseline ไม่มี High ☐ Critical/High = 0, Medium มีแผนแก้ ☐ รายงานผลทดสอบ + บั๊กลิสต์ส่งไผ่                                                                                                                                                                |
| 5 ปล่อยใช้    | Exit ระยะ 4 ผ่าน + ผู้ใช้อนุมัติ deploy              | ☐ smoke test บน production (เมื่อผู้ใช้อนุมัติ, ใช้บัญชีทดสอบ ลบหลังเสร็จ): health, สมัคร→ยืนยัน→สร้าง→redirect, Dark mode ☐ HTTPS + security headers ☐ Turnstile ไม่ใช่ test key ☐ Sentry รับ error ทดสอบได้ ☐ ไม่ยิง load test บน production                                                                                                                                                                       |

---

## 7) ข้อตกลงและคำถามที่เหลือ

### 7.1 ตกลงแล้ว (ARCHITECTURE §9, ใส่ใน test case ข้างบนแล้ว)

| เรื่อง                | ข้อตกลง                                                                                                                                               | Test ID                                           |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------- |
| อีเมลซ้ำตอนสมัคร       | 201 body เดียวกับกรณีปกติ + เมลแจ้งเจ้าของเดิม                                                                                                              | API-REG-04, SEC-ENUM-04                           |
| ยังไม่ยืนยันอีเมล        | ล็อกอินได้, POST /links → 403 `EMAIL_NOT_VERIFIED`                                                                                                      | API-LOG-03, API-LNK-02, E2E-02                    |
| code/alias          | ไม่แยกตัวพิมพ์ เก็บตัวเล็ก, code base36 7 ตัว, alias `^[a-z0-9_-]{3,32}$` ห้ามขึ้นต้น/ลงท้าย `-` `_`, คำสงวนใน `reserved.ts`                                      | API-LNK-01, 05–09, API-R-06                       |
| สถานะ redirect      | ลบ (soft) 404 ห้ามใช้ code ซ้ำ, ปิด 410, blocked 410, flagged 200 หน้าเตือน                                                                                | API-R-02–05, API-ID-08b                           |
| Error codes         | `packages/shared/src/errors.ts`                                                                                                                      | §2.14                                             |
| limit > 100         | 400 `VALIDATION_ERROR`                                                                                                                               | API-LST-02                                        |
| series              | เติม 0 ทุกวัน (Bangkok)                                                                                                                                 | API-ST-06                                         |
| Redis ล่ม            | redirect fail-open, auth/สร้างลิงก์ 503, /health redis=down                                                                                             | API-R-09, API-LNK-17, API-H-02, SEC-RL-05         |
| สภาพแวดล้อม          | `dev:stack` (local), service containers (CI), k6 เต็มบน staging                                                                                       | §0, §5                                            |
| ล็อกบัญชี (§10.4)      | 423 `ACCOUNT_LOCKED`                                                                                                                                 | API-LOG-04, SEC-BF                                |
| ลบบัญชี (§10.3–10.4)  | `POST /me/delete` body `{password}`, code ไป `retiredCodes` ใช้ซ้ำไม่ได้                                                                                 | API-ME-03–06, SEC-IDOR-08                         |
| Stats (§10.1)       | breakdown เป็นอาร์เรย์ `[{key,count}]`                                                                                                                  | API-ST-10                                         |
| Contract อื่น (§10.4) | 401 `INVALID_CREDENTIALS` ตอนล็อกอิน (ลบบัญชีรหัสผิด 403), 409 `ALIAS_TAKEN`, `sort` ±createdAt/±clickCount, cookie `refresh_token`, `/health` ok/degraded | API-LOG-01/02, API-ME-04, API-LST-06, API-H-01/02 |

### 7.2 คำถามที่เหลือ (ไม่บล็อกการเขียน test plan)

1. ~~`ACCOUNT_LOCKED` 423 หรือ 429~~ ตกลงแล้ว 423 (§10.4)
2. สุ่ม code ชนครบ 5 ครั้งแล้วตอบอะไร (แนะนำ 503 `SERVICE_UNAVAILABLE` หรือ 500 `INTERNAL_ERROR`)?
3. ลิงก์ flagged: นับคลิกตอนเปิดหน้าเตือน หรือหลังกดยืนยัน (แนะนำ: หลังกดยืนยัน)?
4. ~~`/health` ตอน Redis ล่ม~~ ตกลงแล้ว: Redis ล่ม 200 degraded, Mongo ล่ม 503 (ไผ่ 2026-12-17)
5. PLAN.md §1, §5 และ ARCHITECTURE §6 ยังเขียนว่า base62; ขอแก้ให้ตรงกับ §9 กันสับสน
6. เรื่องเล็ก (P2–P3) ที่แพรจะใช้ค่าที่แนะนำ ถ้าไม่มีใครค้าน: refresh พร้อมกันด้วย cookie เดียว (API-REF-06) ได้ชุดที่ใช้ได้ชุดเดียว, ขอรีเซ็ตใหม่แล้ว token เก่าใช้ไม่ได้ (API-PW-06), PATCH body ว่าง → 400 (API-ID-07), QR ไม่ส่ง format → png (API-QR-02)
7. ~~`DELETE /me` ใน openapi~~ แก้แล้วเป็น `POST /me/delete`, รหัสผิด 403 `INVALID_CREDENTIALS`
8. ~~prefix ของ redirect~~ ตอนนี้ `/api/v1/r/:code` (ดูใหม่หลัง load test ของภูมิ)
9. ตาราง `blockedDomains` (มีใน schema และ seed) ยังไม่ถูกใช้ตอนตรวจ URL แอปใช้แค่ `URL_BLOCKLIST` จาก env ตั้งใจแบบนี้หรือไม่? (ถ้าจะใช้ตาราง ต้องเพิ่ม test ให้ admin เพิ่มโดเมนได้โดยไม่ต้อง deploy)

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

## 10) Test code (ระยะ 2)

- ที่อยู่: `apps/api/test/api/` ใน branch `test/phase2` (วิธีรันและ contract ที่แอปต้องมีอยู่ใน `README.md` ข้างใน)
- เขียนตาม contract ก่อนมีโค้ดจริง แล้วปรับตามโค้ดของบอส: ใช้ `AppModule.forRoot(config)` + `configureApp(app, config)`; endpoint ที่ยังไม่มี (redirect, health) ข้ามเองโดยดู controller ใน `src/` (บังคับรันด้วย `API_TEST_FEATURES=all`)
- ใช้ Mongo/Redis ชั่วคราวเท่านั้น (mongodb-memory-server, redis-memory-server หรือ service container ใน CI) มีตัวกันใช้ DB ผิดตัวตาม §0
- บริการภายนอกเป็นของปลอมทั้งหมด (อีเมล, captcha, Safe Browsing, DNS) ผ่าน provider: `MailService`, `CaptchaService`, `SafeBrowsingService`, `DnsResolver`

| ไฟล์                                     | Test ID                                                                          |
| --------------------------------------- | -------------------------------------------------------------------------------- |
| `infra.test.ts`                         | ตัวกัน DB ผิดตัว (§0), เปิด/ปิด Redis ชั่วคราว                                           |
| `auth.api.test.ts`                      | API-REG, VER, LOG, REF, PW, ME-01/02/04/05, SEC-RT-01/03, SEC-BF-04, SEC-ENUM-04 |
| `links.api.test.ts`                     | API-LNK-01–16, API-LST-01–06, API-ID-01–09, API-ID-08b                           |
| `redirect.api.test.ts`                  | API-R-01–08, R-10, API-H-01 (รอ controller ของภูมิ)                                |
| `security/idor.api.test.ts`             | SEC-IDOR-01–07, 09, 11 (04, 05, 07 รอระยะ 3)                                     |
| `security/nosql.api.test.ts`            | SEC-NOSQL-01–06, API-LST-07                                                      |
| `security/ssrf.api.test.ts`             | SEC-SSRF-01–08                                                                   |
| `security/account-deletion.api.test.ts` | API-ME-03, API-ME-06, SEC-IDOR-08, SEC-RT-04                                     |
| `security/redis-down.api.test.ts`       | API-LNK-17, SEC-RL-05; API-R-09 และ API-H-02 รอ redirect/health                  |

ยังไม่มี test code: API-LOG-05, API-REF-04 (ต้องใช้ fake time), API-LNK-15b, API-H-02 กรณี Mongo ล่ม, QR/Stats (ระยะ 3), UI/E2E นอกจาก E2E-FLOW-01 (§11.6), k6

---

## 11) ระยะ 3 (ฟีเจอร์ครบ)

อ้างอิง: งานระยะ 3 ของไผ่ (ภูมิ: Analytics API + job รายวัน, มายด์: หน้าลิงก์ + Dashboard, บอส: audit ความปลอดภัย, ขวัญ: รีวิว UI) และ ARCHITECTURE §5, §10.1, §11

### 11.1 เกณฑ์ออกจากระยะ 3

- test เดิม (ระยะ 1–2) ผ่านทั้งหมด และ `npm test` ที่ root จบเอง (ห้ามใช้ `--forceExit`)
- API-ST-01–10 และ ST-11–20 ข้างล่างผ่าน ไม่มีบัคค้างระดับวิกฤต/สูง
- E2E-FLOW-01 ผ่านครบทุกขั้นบน API จริง ทั้งขั้นที่ผ่าน UI และขั้นสถิติ (§11.6) ไม่มีขั้นที่ข้าม
- UI-A11Y-01/02 และ UI-CH-01–06 ผ่านทั้ง Light และ Dark (ใช้รายการจุดแก้ของขวัญเป็น checklist)
- checklist ใน §11.5 ครบ และมี test อัตโนมัติรองรับทุกข้อที่ทำได้

### 11.2 Analytics API และ job สรุปรายวัน (ภูมิ) — เพิ่มจาก §2.11

| ID        | กรณี                                                        | คาดหวัง                                                                      | P   |
| --------- | ---------------------------------------------------------- | --------------------------------------------------------------------------- | --- |
| API-ST-11 | user B ขอ `/links/:id/stats` ของลิงก์ user A                 | 404 `NOT_FOUND` (เหมือน id ไม่มีจริง) ไม่บอกว่ามีลิงก์อยู่                             | P1  |
| API-ST-12 | id ผิดรูปแบบ / ลิงก์ที่ลบแล้ว                                     | 404 `NOT_FOUND` ไม่ 500                                                      | P1  |
| API-ST-13 | `from`/`to` ส่งเป็น object หรือ array (`from[$gt]=`)          | 400 `VALIDATION_ERROR` ไม่ส่งต่อเข้า query (ต่อจาก SEC-NOSQL)                    | P1  |
| API-ST-14 | job รายวันรันซ้ำวันเดิม 2 ครั้ง                                   | ยอดใน `linkDailyStats` ไม่เบิ้ล (upsert ตาม `{linkId, date}`)                  | P1  |
| API-ST-15 | คลิกเวลา 23:59:59 และ 00:00:00 ตามเวลาไทย แล้วรัน job ของวันนั้น | แยกวันถูกต้อง ยอดรวมของ job เท่ากับยอดดิบจาก `clicks`                             | P1  |
| API-ST-16 | job เขียน `userId` ของเจ้าของลิงก์ลงทุกแถว ผ่าน OwnedRepository  | ไม่มีแถวที่ไม่มี `userId` หรือ `userId` ผิดคน                                       | P1  |
| API-ST-17 | ลิงก์ที่ไม่มีคลิก                                                 | 200, series เป็น 0 ทุกวัน, breakdown เป็นอาร์เรย์ว่าง                              | P2  |
| API-ST-18 | redirect 1 ครั้งจาก IP ภายใน แล้วรอ worker                    | `byCountry = [{key:"ZZ",count:1}]`, ผลรวม byDevice/byBrowser/byReferrer = 1 | P1  |
| API-ST-19 | ไม่มี token / token ของ user ที่ลบบัญชีแล้ว                       | 401 `UNAUTHORIZED`                                                          | P1  |
| API-ST-20 | ลิงก์ที่มี 100,000 คลิก ช่วง 30 วัน (ข้อมูลสร้างใน memory DB)         | ตอบภายใน 1 วินาทีบนเครื่อง CI (P95 ของ 20 ครั้ง) เป็นตัวเลขเทียบรอบต่อรอบ ไม่ใช่ SLA    | P3  |

### 11.3 หน้าจัดการลิงก์ (มายด์)

| ID        | กรณี                                                                                                | คาดหวัง                                                                         | P   |
| --------- | -------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ | --- |
| UI-LNK-01 | สร้างลิงก์จากฟอร์ม (มี/ไม่มี alias)                                                                       | ลิงก์ใหม่ขึ้นบนสุดของตาราง, คัดลอก shortUrl ได้                                        | P1  |
| UI-LNK-02 | ค้นหาด้วยบางส่วนของ URL/ชื่อ/alias และ query พิเศษ (`.*`, `$`, ภาษาไทย)                                  | ผลตรง ไม่ error (ต่อจาก API-LST-07)                                              | P1  |
| UI-LNK-03 | แก้ปลายทาง / ปิด-เปิดลิงก์ / ลบ (มีหน้าต่างยืนยัน)                                                           | ตารางอัปเดตโดยไม่ต้อง reload, ลบแล้ว redirect 404                                  | P1  |
| UI-LNK-04 | error ทุก code ที่ API ตอบตอนสร้าง/แก้ (`URL_INVALID`, `URL_UNSAFE`, `ALIAS_TAKEN`, `RATE_LIMITED` ฯลฯ) | แสดงข้อความไทยจาก `ERROR_MESSAGES_TH` ตรงช่องที่เกี่ยวข้อง ไม่แสดง code ดิบ (UI-ERR-01) | P1  |
| UI-LNK-05 | ดู/ดาวน์โหลด QR (PNG/SVG) ใน Dark mode                                                               | QR มีพื้นขาว สแกนได้ (UI-QR-01)                                                    | P1  |
| UI-LNK-06 | รายการ > 1 หน้า, ไม่มีลิงก์เลย                                                                          | แบ่งหน้าถูกต้อง, มี empty state                                                     | P2  |
| UI-LNK-07 | 375px                                                                                              | ตารางเป็น card หรือ scroll ในกล่อง ไม่มี scroll แนวนอนทั้งหน้า (UI-RWD-01)             | P1  |
| UI-LNK-08 | ชื่อลิงก์มี `<script>` / `<img onerror>`                                                                | แสดงเป็นข้อความ ไม่รัน (SEC-XSS)                                                   | P1  |

หมายเหตุ: ตอนนี้มี unit test `apps/web/test/errors.test.ts` เช็กแล้วว่าทุก code ใน `ERROR_CODES` มีข้อความไทย UI-LNK-04 จะเช็กเพิ่มว่าหน้าจอแสดงข้อความนั้นจริง

### 11.4 Dashboard และกราฟ (มายด์ + ภูมิ)

| ID       | กรณี                                                                                | คาดหวัง                                        | P   |
| -------- | ---------------------------------------------------------------------------------- | --------------------------------------------- | --- |
| UI-DB-01 | ตัวเลขบน Dashboard (คลิกรวม, จำนวนลิงก์, top links) เทียบกับ `/stats/overview` ช่วงเดียวกัน | ตรงกันทุกตัว                                     | P1  |
| UI-DB-02 | เปลี่ยนช่วงวัน (7/30/90 วัน)                                                            | ยิง API ด้วย from/to ตามเวลาไทย กราฟเปลี่ยนตาม    | P1  |
| UI-DB-03 | API stats ตอบ 503 / ช้า 5 วินาที                                                      | มี loading และข้อความ error ภาษาไทย ไม่ค้างหน้าขาว | P2  |
| UI-DB-04 | กราฟทั้ง 2 โหมดสี                                                                     | ตาม UI-CH-01–06 และรายการจุดแก้ของขวัญ           | P1  |

### 11.5 Audit ความปลอดภัย (บอสทำ, แพรเช็กซ้ำ)

| ID           | สิ่งที่ตรวจ                                                                                                                               | วิธีตรวจ                                                  | P   |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------- | --- |
| SEC-HDR-01   | API: Helmet ครบ (`X-Content-Type-Options`, `Referrer-Policy`, `X-Frame-Options`/`frame-ancestors`) ทุก endpoint รวม redirect และ error | supertest ไล่ทุก route ที่ลงทะเบียน                          | P1  |
| SEC-HDR-02   | Web: CSP (ไม่มี `unsafe-eval`, `frame-ancestors 'none'`), `X-Content-Type-Options`, `Referrer-Policy` ทุกหน้า                             | Playwright อ่าน response headers ของทุกหน้าใน §4.1         | P1  |
| SEC-CORS-01  | CORS ยอมแค่ `APP_URL`; origin อื่นไม่มี `Access-Control-Allow-Origin` และไม่มี credentials                                                   | supertest ส่ง Origin ปลอม                                | P1  |
| SEC-CSRF-01  | endpoint ที่ใช้ cookie (`/auth/refresh`, `/auth/logout`) ปฏิเสธ `Origin` อื่นและ `Sec-Fetch-Site: cross-site`                               | มีแล้วบางส่วนใน auth test, เติมให้ครบทุก endpoint ที่อ่าน cookie | P1  |
| SEC-RL-06    | rate limit redirect ต่อ IP ทำงาน และ Redis ล่มแล้วปล่อยผ่าน (fail-open)                                                                    | ต่อจาก API-R-09                                          | P1  |
| SEC-NOSQL-07 | query/body ของ endpoint ใหม่ระยะ 3 (stats) ส่ง object แทน string                                                                        | 400 ทุกตัว (API-ST-13)                                    | P1  |

### 11.6 E2E full-stack (Playwright บน API จริง)

- **E2E-FLOW-01** (`apps/web/e2e-full/flow.spec.ts`): สมัคร → เปิดลิงก์ยืนยันจากเมล → ล็อกอิน + reload → สร้างลิงก์ → redirect ถึงปลายทาง → นับคลิก (`clickCount = 1`) → สถิติของลิงก์ (ครอบคลุม E2E-01 และ E2E-05 ใน §4.3)
- รันด้วย `npm run test:e2e:full` ไม่ใช้ MSW: web build จริง และ API จริงจาก `apps/api/test/e2e-server/server.ts`
  - API ใช้ mongodb-memory-server + redis-memory-server (ใน CI ใช้ Redis service) ไม่ใช้ MongoDB ของ OpenBot
  - ของปลอม: captcha, DNS, Safe Browsing, กล่องเมลใน memory
  - ปลายทางของลิงก์ `http://dest.e2e.test` ถูก map เข้าหน้าในเครื่อง ไม่ออกอินเทอร์เน็ต
- E2E-FLOW-01 ใช้ UI จริงทุกขั้นแล้ว (main fa9148e): สร้างลิงก์ผ่าน dialog ในหน้า `/app/links` แล้วเปิดหน้ารายละเอียดลิงก์ ตรวจยอดคลิก 1 และสถิติประเทศ "ไม่ทราบ" 100% ส่วน API ใช้แค่หา id และเทียบตัวเลข (stats ต้องส่ง `from`/`to` ตาม ARCHITECTURE §5)
- redirect เปิด `shortUrl` จริง (`APP_URL/:code` ผ่าน Next rewrite ของ #11, main 4f8135e) แบบเดียวกับที่ผู้ใช้คัดลอกไปใช้ (§11.7 ข้อ 1)
- **E2E-11 (ใหม่, P1, บัค ตามคำตอบ §11.7 ข้อ 3):** เปิด 2 แท็บแล้ว reload พร้อมกัน ทั้งคู่ refresh ด้วย cookie เดียวกัน **คาดว่าทั้ง 2 แท็บยังล็อกอินอยู่** (server มี grace window 10 วินาที: token ใบเดิมที่เพิ่ง rotate ถูกใช้ซ้ำภายใน 10 วินาที ได้ token ใหม่ใน family เดิม ไม่ revoke) **อัตโนมัติแล้ว:** `apps/web/e2e-full/session-tabs.spec.ts` (กั้น refresh 2 คำขอให้ถือ cookie ใบเดียวกันจริงก่อนปล่อย)
- **E2E-11b (ใหม่, P1):** ใช้ refresh token ใบเดิมซ้ำ **หลัง** rotate เกิน 10 วินาที ต้องได้ 401 และ revoke ทั้ง family (ผู้ใช้หลุดทุกแท็บ) เหมือนเดิม **อัตโนมัติแล้ว:** ใน spec เดียวกัน (รอจริง 11 วินาที แล้วใส่ cookie ใบเก่ากลับ แท็บที่ถือ token ใหม่ล่าสุดก็ต้องหลุดด้วย)
- หมายเหตุ E2E full-stack: endpoint auth จำกัด 10 ครั้ง/นาที/IP และทุก test มาจาก 127.0.0.1 จึงให้แต่ละ test ใช้ IP ของตัวเองผ่าน `X-Forwarded-For` (ช่วง 198.18.0.0/15, server ของ E2E เชื่อ proxy จาก loopback)
- **API-AUTH-GRACE (ใหม่, P1):** ระดับ API ทดสอบขอบ 10 วินาที (ใช้ fake clock): ใช้ซ้ำที่ ~9.9 วิ ผ่าน, ~10.1 วิ ถูก revoke, ใช้ซ้ำในช่วง grace หลายครั้งไม่สร้าง family ใหม่
- ลำดับถัดไปตามงานที่ทยอยเสร็จ: E2E-02 (ยังไม่ยืนยันอีเมล), E2E-03 (รีเซ็ตรหัส), E2E-04 (จัดการลิงก์ครบวงจร), E2E-06 (QR), E2E-09 (ลบบัญชี)

### 11.7 คำตอบจากไผ่ (ตัดสินแล้ว)

1. **shortUrl `/:code`:** ภูมิเพิ่ม Next rewrite ใน `next.config` จาก `/:code` ไป `/api/v1/r/:code` (rewrite ไม่ใช่ middleware) จำกัด pattern ให้ตรงชุดตัวอักษรของ code และไม่ชนคำสงวน ใช้ทั้ง dev และเป็นทางสำรองของ prod ส่วน Cloudflare Worker ตัดสินตอน deploy → เมื่อ rewrite เข้า main แล้ว E2E-FLOW-01 เปลี่ยนไปเปิด `shortUrl` จริง และเพิ่มเคส: คำสงวน (เช่น `/app`, `/auth`) ไม่ถูก rewrite, code ที่มีตัวอักษรนอกชุดได้ 404
2. **CI:** e2e-full อยู่เป็น step ใน job `e2e` เดิม ถ้า job รวมเกิน 15 นาทีค่อยแยก job
3. **E2E-11:** นับเป็นบัค บอสแก้ฝั่ง server ด้วย grace window 10 วินาที → ดู E2E-11, E2E-11b, API-AUTH-GRACE ใน §11.6

## 12) ผลระยะ 4

ผลจริง บัค ข้อที่ยังขาด และสิ่งที่ต้องรอ staging อยู่ใน [TEST-REPORT.md](TEST-REPORT.md)
