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
- Branch: `main` (ป้องกันไว้) ← PR จาก `feat/*`, `fix/*`, `chore/*`; ทุก PR ผ่าน CI และไผ่รีวิวก่อน merge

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
- Access JWT 15 นาที (ส่งใน body, FE เก็บใน memory) + Refresh token 30 วัน ใน cookie `httpOnly; Secure; SameSite=Lax; Path=/api/v1/auth`, หมุนใหม่ทุกครั้ง (rotation) และตรวจการใช้ซ้ำ (reuse detection → revoke ทั้งชุด)
- รหัสผ่าน argon2id; ล็อกอินผิด 5 ครั้ง/15 นาที ต่อ email+IP → ล็อกชั่วคราว
- อีเมล: ใช้ interface `MailService`; dev = log ลงไฟล์/console, prod = ผู้ให้บริการที่ผู้ใช้อนุมัติภายหลัง

## 5) API contract (v1) — รูปแบบ error: `{ "error": { "code": "STRING", "message": "..." } }`
| Method | Path | Auth | Body / Query | Response |
|---|---|---|---|---|
| POST | /auth/register | – | email, password, name, captchaToken | 201 {user} (ต้องยืนยันอีเมล) |
| POST | /auth/verify-email | – | token | 204 |
| POST | /auth/resend-verification | – | email, captchaToken | 204 (ตอบเหมือนกันเสมอ กันการเดาอีเมล) |
| POST | /auth/login | – | email, password | 200 {accessToken, user} + set refresh cookie |
| POST | /auth/refresh | cookie | – | 200 {accessToken} + cookie ใหม่ |
| POST | /auth/logout | cookie | – | 204 |
| POST | /auth/forgot-password | – | email, captchaToken | 204 (ตอบเหมือนกันเสมอ) |
| POST | /auth/reset-password | – | token, newPassword | 204 (revoke refresh ทั้งหมด) |
| GET | /me | JWT | – | {user} |
| DELETE | /me | JWT | password | 204 ลบบัญชี + ข้อมูลทุก collection |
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
- Rate limit (Redis): สร้างลิงก์ 30/ชม./user, 100/วัน/user; auth 10/นาที/IP; redirect 300/นาที/IP
- Helmet + CSP, CORS เฉพาะโดเมนหน้าเว็บ, IP เก็บเป็น HMAC-SHA256 ด้วย secret
- Secrets อยู่ใน env เท่านั้น (`.env.example` มีแต่ชื่อตัวแปร), ห้าม commit

## 7) Environment variables (ชื่อเท่านั้น)
`MONGODB_URI, REDIS_URL, JWT_ACCESS_SECRET, REFRESH_TOKEN_SECRET, IP_HASH_SECRET, TURNSTILE_SECRET, SAFE_BROWSING_API_KEY, MAIL_PROVIDER_*, APP_URL, API_URL`
Dev ใช้ Turnstile test keys และ mock Safe Browsing ได้

## 8) Definition of Done (ทุกงาน)
- มี test (unit/integration) ผ่าน, lint ผ่าน, CI เขียว
- รองรับ Light/Dark (งาน FE), ไม่มี secret ในโค้ด
- PR อธิบายสิ่งที่ทำ + วิธีทดสอบ, ไผ่ approve
