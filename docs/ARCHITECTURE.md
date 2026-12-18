# Shortlink: สถาปัตยกรรมและ API Contract (v1, ไผ่)
ทุกคนต้องยึดเอกสารนี้ หากต้องการเปลี่ยน contract ให้แจ้งไผ่ก่อน

## 1) โครงสร้าง repo (monorepo, npm workspaces)
```
shortlink/
  apps/
    web/      Next.js 15 App Router + TS + Tailwind + shadcn/ui + next-themes + Recharts  (มายด์)
    api/      NestJS + @nestjs/mongoose + BullMQ                                           (บอส, ภูมิ)
  packages/
    shared/   TypeScript types/DTO ที่ FE กับ BE ใช้ร่วมกัน, ค่าคงที่ (code length, limits)
  docs/       ARCHITECTURE.md, openapi.yaml, design/ (ขวัญ), test-plan.md (แพร)
  .github/workflows/ci.yml                                                                 (เจ็ท)
```
- Node 22 LTS, TypeScript strict, ESLint + Prettier, Conventional Commits
- Branch: `main` ล็อกด้วย GitHub ruleset (id 29878180, ผู้ใช้ตั้ง 2026-12-18): ห้าม push ตรง, ห้าม force push, ห้ามลบ, ต้องผ่าน PR (approvals 0) และ status check `ci` + `e2e` ต้องเขียว ไม่มี bypass ใช้กับทุกบัญชีรวมถึง app OpenBotGit และ SSH key
- ทุกงานทำบน `feat/*`, `fix/*`, `chore/*`, `docs/*`, `test/*` จาก main ล่าสุด → เปิด PR → CI เขียว → ไผ่รีวิวและรันทดสอบในเครื่อง → ไผ่ merge (rebase) ห้ามแก้ ruleset เอง ถ้ากฎทำให้ติดให้แจ้งไผ่

## 2) โดเมนและ URL
| ส่วน | URL (production, ยังไม่ตั้งค่า DNS) |
|---|---|
| ลิงก์สั้น + หน้าเว็บ | https://short.macdev.online  (`/{code}` redirect, `/app/*` หน้าเว็บ) |
| API | https://short.macdev.online/api/v1 (reverse proxy/rewrites ไปยัง NestJS) |

Redirect `/{code}` ให้ Next.js middleware ส่งต่อไป API `GET /r/{code}` หรือ proxy ตรง (ตัดสินในระยะ 2 ตามผล load test ของภูมิ) โดยต้องสงวนคำไว้ไม่ให้ใช้เป็น alias: `app, api, login, register, dashboard, settings, admin, _next, static, r, health`

## 3) Flow หลัก
```
Browser ──/{code}──> Redirect handler ──Redis hit?──> 302 Location
                           │ miss → MongoDB links (code) → set Redis (TTL 1h)
                           └─ push job "click" → BullMQ → worker insertMany → clicks (time series) + $inc links.clickCount
Nightly job (00:15 Asia/Bangkok) → aggregate clicks เมื่อวาน → linkDailyStats
```

## 4) Auth
- สมัคร: email + password (≥ 10 ตัว) + Turnstile token → ส่งอีเมลยืนยัน (token hash, TTL 24 ชม.) → ยังสร้างลิงก์ไม่ได้จนกว่าจะยืนยัน
- ยืนยันอีเมล: ต้องมีทั้ง token จากอีเมลและรหัสผ่านที่ตั้งตอนสมัคร กันคนอื่นสมัครด้วยอีเมลของเหยื่อแล้วรอให้เหยื่อกดลิงก์ให้ รหัสผิดตอบ 403 และลิงก์ยังใช้ได้ต่อ เจ้าของอีเมลที่ไม่ได้สมัครเองใช้ "ลืมรหัสผ่าน" ซึ่งตั้งรหัสใหม่ ยืนยันอีเมล และยกเลิกทุก session เดิม
- Access JWT 15 นาที (ส่งใน body, FE เก็บใน memory) + Refresh token 30 วัน ใน cookie `httpOnly; Secure; SameSite=Lax; Path=/api/v1/auth`, หมุนใหม่ทุกครั้ง (rotation) และตรวจการใช้ซ้ำ (reuse detection → revoke ทั้งชุด)
- รหัสผ่าน argon2id; ล็อกอินผิด 5 ครั้ง/15 นาที ต่อ email+IP → ล็อกชั่วคราว
- ล็อกอินผิด 10 ครั้ง/60 นาที ต่ออีเมล รวมทุก IP → ต้องผ่าน Turnstile ก่อน (403 `CAPTCHA_REQUIRED`) จนกว่าจะล็อกอินสำเร็จหรือครบเวลา ไม่ล็อกบัญชี เพราะจะทำให้ใครก็กันเจ้าของบัญชีออกได้ อีเมลที่ไม่มีบัญชีได้คำตอบเหมือนกัน
- Turnstile: API ตรวจว่า token มาจาก host ของ `APP_URL` และ `action` ตรงกับฟอร์ม (`packages/shared/src/captcha.ts`) ข้ามเฉพาะ test key ของ Cloudflare ซึ่ง production ไม่ยอมบูตด้วย
- อีเมล: ใช้ interface `MailService`; dev = log ลงไฟล์/console, prod = ผู้ให้บริการที่ผู้ใช้อนุมัติภายหลัง

## 5) API contract (v1) — รูปแบบ error: `{ "error": { "code": "STRING", "message": "..." } }`
| Method | Path | Auth | Body / Query | Response |
|---|---|---|---|---|
| POST | /auth/register | – | email, password, name, captchaToken | 201 {user} (ต้องยืนยันอีเมล) |
| POST | /auth/verify-email | – | token, password (ที่ตั้งตอนสมัคร) | 204 |
| POST | /auth/resend-verification | – | email, captchaToken | 204 (ตอบเหมือนกันเสมอ กันการเดาอีเมล) |
| POST | /auth/login | – | email, password, captchaToken? (เมื่อได้ `CAPTCHA_REQUIRED`) | 200 {accessToken, user} + set refresh cookie |
| POST | /auth/refresh | cookie | – | 200 {accessToken} + cookie ใหม่ |
| POST | /auth/logout | cookie | – | 204 |
| POST | /auth/forgot-password | – | email, captchaToken | 204 (ตอบเหมือนกันเสมอ) |
| POST | /auth/reset-password | – | token, newPassword | 204 (revoke refresh ทั้งหมด) |
| GET | /me | JWT | – | {user} |
| POST | /me/delete | JWT | password | 204 ลบบัญชี + ข้อมูลทุก collection |
| POST | /links | JWT, verified | originalUrl, alias?, title? | 201 {link} |
| GET | /links | JWT | q?, status?, page=1, limit=20 (≤100), sort=-createdAt | {items, total, page} |
| GET | /links/:id | JWT | – | {link} |
| PATCH | /links/:id | JWT | originalUrl?, title?, isActive? | {link} (ตรวจ URL ใหม่) |
| DELETE | /links/:id | JWT | – | 204 (ลบ cache ด้วย) |
| GET | /links/:id/qr | JWT | format=png\|svg | image |
| GET | /stats/overview | JWT | from, to | {totalClicks, totalLinks, series[{date,clicks}], topLinks[]} |
| GET | /links/:id/stats | JWT | from, to | {series, byCountry, byDevice, byBrowser, byReferrer} |
| GET | /r/:code | – | – | 302 / 404 / หน้าเตือน (flagged) / 410 (ปิดใช้งาน) |
| GET | /health | – | – | {status, mongo, redis} |

`link` = `{ id, code, shortUrl, originalUrl, title, isActive, status, clickCount, createdAt, updatedAt }`
Stats ทุกตัวแบ่งวันตาม Asia/Bangkok; ช่วงเกิน 90 วันอ่านจาก linkDailyStats

## 6) กฎความปลอดภัยที่ต้องทำทุก endpoint
- ทุก query ข้อมูลของ user ผ่าน `OwnedRepository` ที่ใส่ `userId` จาก JWT เสมอ ห้าม `findById` ตรง ๆ
- ValidationPipe `whitelist + forbidNonWhitelisted + transform`; Mongoose `sanitizeFilter: true`, `strictQuery: true`
- ตรวจ URL: http/https เท่านั้น, ยาว ≤ 2048, resolve DNS แล้วห้าม IP private/loopback/link-local, ห้ามโดเมน short.macdev.online, blocklist, Google Safe Browsing (ถ้าเรียกไม่ได้ → status=flagged ไว้ก่อน แล้ว job ตรวจซ้ำ)
- Rate limit (Redis): สร้างลิงก์ 30/ชม./user, 100/วัน/user; auth 10/นาที/IP; `/auth/refresh` และ `/auth/logout` ใช้โควตาร่วมกัน 120/นาที/IP แยกจาก auth (เบราว์เซอร์เรียก refresh เองทุกครั้งที่เปิดหน้า ออฟฟิศที่ใช้ IP เดียวจึงไม่หลุดจากระบบ และ logout ไม่โดน 429 จากคนอื่นจน session ค้างบนเครื่องสาธารณะ); redirect 300/นาที/IP (IPv6 นับเป็นวง /64); อีเมลแต่ละชนิด 5 ฉบับ/ชม./ที่อยู่ (เกินแล้วตอบเหมือนเดิมแต่ไม่ส่ง); รหัสผ่านผิดที่ `/me/delete` และ `/auth/verify-email` อย่างละ 5 ครั้ง/15 นาที/บัญชี → 423 (นับแยกกัน ไม่ล็อกการล็อกอิน)
- CSP ของหน้าเว็บใช้ nonce ต่อ request (`apps/web/src/middleware.ts`) เฉพาะเส้นทางที่ระบุใน matcher ไม่วิ่งบน `/:code` และ `/api`; หน้าเว็บจึง render ต่อ request และ CDN cache HTML ไม่ได้
- Sentry ปิดเป็นค่าเริ่มต้น: ไม่มี `SENTRY_DSN` / `NEXT_PUBLIC_SENTRY_DSN` = ไม่โหลด SDK และไม่ส่งอะไร เมื่อเปิด ส่งเฉพาะ error (ชนิด ข้อความที่ตัดข้อมูลแล้ว stack และ route pattern) ไม่มี IP, อีเมล, token, cookie, body, URL จริง หรือ breadcrumb (`packages/shared/src/error-report.ts`)
- Helmet + CSP, CORS เฉพาะโดเมนหน้าเว็บ, IP เก็บเป็น HMAC-SHA256 ด้วย secret
- Secrets อยู่ใน env เท่านั้น (`.env.example` มีแต่ชื่อตัวแปร), ห้าม commit

## 7) Environment variables (ชื่อเท่านั้น)
`MONGODB_URI, REDIS_URL, JWT_ACCESS_SECRET, REFRESH_TOKEN_SECRET, IP_HASH_SECRET, TURNSTILE_SECRET, SAFE_BROWSING_API_KEY, MAIL_PROVIDER, SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, SMTP_FROM, APP_URL, API_URL`
Dev ใช้ Turnstile test keys และ mock Safe Browsing ได้

## 8) Definition of Done (ทุกงาน)
- มี test (unit/integration) ผ่าน, lint ผ่าน, CI เขียว
- รองรับ Light/Dark (งาน FE), ไม่มี secret ในโค้ด
- PR อธิบายสิ่งที่ทำ + วิธีทดสอบ, ไผ่ approve

## 9) การตัดสินใจเพิ่มเติม (v1.1, ไผ่ตอบคำถามจาก test plan ของแพร)
1. **สมัครด้วยอีเมลซ้ำ:** ตอบ 201 ด้วย body เดียวกับกรณีปกติ และส่งอีเมลแจ้งเจ้าของบัญชีเดิมว่ามีคนพยายามสมัครด้วยอีเมลนี้ (กันการเดาอีเมล)
   - **ความเสี่ยงที่รับไว้ (2026-12-18):** คนที่ตั้งใจตรวจยังรู้ได้ว่าอีเมลหนึ่งมีบัญชีแล้ว โดยสมัครด้วยอีเมลนั้นแล้วลองล็อกอินด้วยรหัสที่เพิ่งตั้ง (เข้าได้ = ก่อนหน้านี้ไม่มีบัญชี) รับไว้เพราะต้องผ่าน Turnstile ทีละครั้ง มี rate limit 10/นาที/IP และเจ้าของอีเมลได้รับอีเมลแจ้ง
2. **ยังไม่ยืนยันอีเมล:** ล็อกอินได้ แต่ `POST /links` ตอบ 403 `EMAIL_NOT_VERIFIED` และหน้าเว็บแสดงแถบเตือนพร้อมปุ่มส่งอีเมลยืนยันอีกครั้ง
3. **กฎ code และ alias:** ไม่แยกตัวพิมพ์เล็ก/ใหญ่ทั้งระบบ เก็บเป็นตัวพิมพ์เล็กเสมอ และตอน redirect แปลง code เป็นตัวพิมพ์เล็กก่อนค้นหา
   - code สุ่ม: base36 (`a-z0-9`) ยาว 7 ตัว ถ้าชนกันให้สุ่มใหม่ไม่เกิน 5 ครั้ง (แทนที่ base62 ใน §6)
   - alias: `^[a-z0-9_-]{3,32}$` หลังแปลงเป็นตัวพิมพ์เล็กแล้ว ห้ามขึ้นต้นหรือลงท้ายด้วย `-` หรือ `_`
   - คำสงวนและคำต้องห้ามอยู่ที่ `packages/shared/src/reserved.ts` (รวมคำสงวนใน §2)
4. **สถานะลิงก์ตอน redirect:**
   - ลบแล้ว: soft delete (`deletedAt`) ตอบ 404 และห้ามนำ code นั้นกลับมาใช้อีก (กันการยึดลิงก์เก่า)
   - `isActive=false`: 410 พร้อมหน้า "ลิงก์ถูกปิดใช้งาน"
   - `status=blocked`: 410 พร้อมหน้า "ลิงก์ถูกระงับเพราะไม่ปลอดภัย" (ไม่ใช้ 451 เพราะสาเหตุไม่ใช่กฎหมาย)
   - `status=flagged`: 200 แสดงหน้าเตือน และต้องกดยืนยันก่อนจึงไปปลายทาง
5. **Error codes:** อยู่ที่ `packages/shared/src/errors.ts` ได้แก่ `VALIDATION_ERROR, UNAUTHORIZED, FORBIDDEN, EMAIL_NOT_VERIFIED, INVALID_CREDENTIALS, ACCOUNT_LOCKED, CAPTCHA_FAILED, CAPTCHA_REQUIRED, TOKEN_INVALID, TOKEN_EXPIRED, NOT_FOUND, ALIAS_TAKEN, ALIAS_RESERVED, URL_INVALID, URL_UNSAFE, URL_PRIVATE_NETWORK, URL_SELF_REFERENCE, RATE_LIMITED, SERVICE_UNAVAILABLE, INTERNAL_ERROR` ถ้าต้องเพิ่ม ให้เสนอผ่าน PR
6. **`limit > 100`:** ตอบ 400 `VALIDATION_ERROR` ไม่ปัดค่าเงียบ ๆ
7. **Series ของสถิติ:** เติมวันที่ไม่มีคลิกด้วย 0 ให้ครบทุกวันในช่วง (ตามเวลา Asia/Bangkok)
8. **Redis ล่ม:**
   - redirect: ข้ามไปอ่าน Mongo ตรง ๆ ได้ (fail-open) ถ้าส่งคลิกเข้าคิวไม่ได้ ให้ข้ามการบันทึกคลิกนั้นและ log warning ส่วน rate limit ของ redirect ปล่อยผ่านชั่วคราว
   - auth และการสร้างลิงก์: ตอบ 503 `SERVICE_UNAVAILABLE` (fail-closed เพื่อไม่ให้หลบ rate limit ได้)
   - `/health` รายงาน redis=down
9. **สภาพแวดล้อมทดสอบ (เครื่องนี้ไม่มี Docker):**
   - local/dev/E2E: `mongodb-memory-server` + `redis-memory-server` เรียกผ่าน script `npm run dev:services` (สคริปต์ของเจ็ท รัน mongod/redis-server ที่พอร์ต 27018/6380) หรือ memory-server ใน test
   - CI (GitHub Actions): ใช้ service containers mongo + redis เพื่อรัน integration, E2E และ k6 smoke
   - k6 เต็มรูปแบบ: รันบน staging ในระยะ 4
   - Test setup ต้องหยุดทันทีถ้า URI ชี้ไปที่ Mongo ของระบบ OpenBot (ตามที่แพรกำหนดไว้)

## 10) การตัดสินใจจากรีวิว schema ของบอส (v1.2)
1. สถิติแยกตามประเทศ/อุปกรณ์/browser/referrer เก็บเป็นอาร์เรย์ `[{key, count}]` ทั้งใน DB และ API (`LinkStats`) เพราะ key บางตัวมีจุด เช่น `line.me`
2. อนุมัติฟิลด์และ index ที่เพิ่ม: `refreshTokens.familyId` + `tokenHash` unique, `tokenHash` unique ใน passwordResets/emailVerifications, links `{userId, deletedAt, createdAt:-1, _id:-1}` (แทน index เดิมที่ไม่มี `_id` ตั้งแต่ #41; ยังไม่เพิ่ม index ของ `clickCount` เพราะผู้ใช้ที่มีลิงก์ไม่กี่ร้อยลิงก์ไม่เห็นผล), clicks index `meta.userId`/`meta.linkId` + timestamp, `byBrowser`
3. ลบบัญชี: ย้าย code ของ user ไปเก็บใน collection `retiredCodes` `{ code (unique), retiredAt }` ซึ่งไม่มีข้อมูลส่วนตัว ก่อนลบลิงก์จริง และตอนสร้างลิงก์ต้องเช็กว่า code ไม่ซ้ำกับทั้ง `links` และ `retiredCodes` (ทำในระยะ 2 พร้อม Auth)
4. Contract: 401 `INVALID_CREDENTIALS`, 423 `ACCOUNT_LOCKED`, 409 `ALIAS_TAKEN`, `sort` = `±createdAt | ±clickCount`, cookie `refresh_token`, `/health` → `status: ok|degraded` และแต่ละบริการ `up|down`, **ลบบัญชีเปลี่ยนจาก `DELETE /me` เป็น `POST /me/delete`** (body: password)
5. คำสงวนเพิ่ม: auth, me, links, stats, docs, assets, public, about, terms, privacy, status, 404, 500 (หน้า error ของ Next ไม่ให้ชน rewrite `/:code`) | คำต้องห้ามเพิ่ม: macdev, www, mail, webmail, root, administrator, oauth, callback, payment, wallet
6. รับการแก้ไฟล์ root ของบอส: เรียง workspaces ให้ `packages/*` ก่อน, api ใช้ Jest, เพิ่ม `SEED_PASSWORD` ใน .env.example
7. ~~ขั้นตอน merge ระหว่างที่เปิด PR ไม่ได้ (ไผ่ merge แบบ fast-forward เข้า main)~~ ยกเลิกแล้ว ตั้งแต่ 2026-12-18 main รับเฉพาะ PR ตาม ruleset ใน §1
