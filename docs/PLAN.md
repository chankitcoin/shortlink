# แผนโปรเจกต์: เว็บย่อลิงก์ (URL Shortener) — ผู้ใช้อนุมัติแล้ว (v3)
ผู้จัดทำ: ไผ่ (Dev Lead) | สถานะ: ฟีเจอร์และการทดสอบเสร็จ กำลังเตรียม deploy แบบโฮสต์เองบนเครื่องนี้ (docs/SELF-HOST.md, ยังไม่ได้ติดตั้งหรือเปิดสู่สาธารณะ ต้องขออนุมัติ)
เปลี่ยนแปลงล่าสุด: ฐานข้อมูลเปลี่ยนจาก PostgreSQL+Prisma เป็น MongoDB + Mongoose (ผู้ใช้สั่ง), ธีมแบบ A + Dark mode เป็น Must-have

## 1) ฟีเจอร์
### Must-have (MVP)
| ระบบ | รายละเอียด |
|---|---|
| Auth | สมัคร/ล็อกอินด้วยอีเมล+รหัสผ่าน, ออกจากระบบ, ลืมรหัสผ่าน (ส่งอีเมลรีเซ็ต) |
| แยกข้อมูลผู้ใช้ | ทุกลิงก์/สถิติผูกกับ userId, ดูหรือแก้ได้เฉพาะเจ้าของ (คุมในโค้ดทุก query) |
| ย่อลิงก์ | ใส่ URL ยาว → ได้ short code สุ่ม 7 ตัว (base36, ไม่แยกตัวพิมพ์), รับเฉพาะ http/https |
| Custom alias | ตั้งชื่อลิงก์เอง (เช็กซ้ำ, คำต้องห้าม) |
| Redirect | `/{code}` → 302 ไปปลายทาง, เร็ว (Redis cache) |
| จัดการลิงก์ | รายการ, ค้นหา, แก้ปลายทาง, เปิด/ปิด, ลบ |
| Dashboard | ยอดคลิกรวม, กราฟรายวัน, ลิงก์ยอดนิยม, แยกตาม referrer/อุปกรณ์/ประเทศ |
| ความปลอดภัยลิงก์ | Google Safe Browsing + blocklist โดเมน |
| Rate limit | จำกัดการสร้างลิงก์/การล็อกอินต่อ IP และต่อ user |
| QR Code | สร้าง QR ของลิงก์สั้น ดาวน์โหลดได้ |
| Responsive UI | มือถือและเดสก์ท็อป |
| ธีมสีแบบ A | น้ำเงินเข้ม + ขาว เป็นสีหลัก, ฟ้าสว่างเป็นสีเน้น (ปุ่ม/ลิงก์/กราฟ) |
| Dark mode | โทนมืดสบายตา (ไม่ดำสนิท), ค่าเริ่มต้นตามระบบเครื่อง, สลับได้และจำค่า, contrast ผ่าน WCAG AA ทั้ง 2 โหมด |

### Nice-to-have
- ล็อกอินด้วย Google/GitHub (OAuth)
- ลิงก์หมดอายุ / ตั้งรหัสผ่านเปิดลิงก์ / จำกัดจำนวนคลิก
- UTM builder, แท็ก/โฟลเดอร์ลิงก์
- API key + เอกสาร API (Swagger)
- Bulk import (CSV), Export สถิติ CSV
- Custom domain
- หน้า Admin: ดู/แบนลิงก์และผู้ใช้, ปุ่มรายงานลิงก์อันตราย
- CAPTCHA (Cloudflare Turnstile) ตอนสมัคร

## 2) Tech stack
| ส่วน | เลือก | เหตุผลสั้น ๆ |
|---|---|---|
| Frontend | Next.js + TypeScript + Tailwind + shadcn/ui, Recharts, next-themes | มาตรฐานตลาด, ทำ dashboard และ Dark mode ง่าย |
| Backend API | NestJS (TypeScript) + @nestjs/mongoose | โครงสร้างชัด, ภาษาเดียวกับ FE |
| Database | **MongoDB (Atlas) + Mongoose** | ผู้ใช้เลือก MongoDB; เลือก Mongoose แทน Prisma for MongoDB เพราะรองรับ TTL index, time series collection, aggregation pipeline และ transaction ได้ตรงกว่า, เอกสารเยอะ |
| Validation | class-validator (DTO) + Mongoose schema validation | กันข้อมูลแปลก/NoSQL injection |
| Cache/Rate limit/Queue | Redis (Upstash) + BullMQ | redirect เร็ว, บันทึกคลิกแบบ async |
| Auth | JWT access (สั้น) + refresh token ใน httpOnly cookie, argon2 | ปลอดภัย, อธิบายในสัมภาษณ์ได้ |
| ทดสอบ | Jest + mongodb-memory-server (unit/integration), Supertest, Playwright, k6 | ทดสอบ DB โดยไม่ต้องต่อของจริง |
| DevOps | Docker Compose (dev มี container mongo ของโปรเจกต์เอง), GitHub Actions, Vercel (FE) + Render/Fly.io (API) + **MongoDB Atlas M0 (ฟรี 512MB)** + Upstash | ฟรี/ถูก เหมาะพอร์ต — deploy ต้องรอผู้ใช้อนุมัติ |
| Monitoring | Sentry + health check | เห็น error จริง |

**ข้อห้าม:** MongoDB ที่รันอยู่บนเครื่อง OpenBot เป็นของระบบ ห้ามใช้กับโปรเจกต์นี้ — dev ใช้ container แยกใน Docker Compose (พอร์ตไม่ชนกัน), staging/prod ใช้ Atlas

## 3) โครงสร้างข้อมูล (MongoDB collections)
| Collection | ฟิลด์หลัก | Index |
|---|---|---|
| users | _id, email, passwordHash, name, role (user/admin), emailVerified, createdAt | email (unique) |
| refreshTokens | _id, userId, tokenHash, expiresAt, revokedAt | userId; expiresAt (TTL ลบอัตโนมัติเมื่อหมดอายุ) |
| passwordResets | _id, userId, tokenHash, expiresAt | expiresAt (TTL ~1 ชม.) |
| links | _id, userId, code, originalUrl, title, isActive, status (ok/flagged/blocked), clickCount, expiresAt (nice), createdAt, updatedAt | code (unique); {userId, deletedAt, createdAt:-1, _id:-1} (หน้ารายการลิงก์ ไม่ต้องเรียงในหน่วยความจำ) (ค้นหาใช้ regex ที่ escape แล้ว ภายในลิงก์ของเจ้าของเท่านั้น) |
| clicks (time series) | timestamp, meta: {linkId, userId}, ipHash, country, device, browser, referrer | timeField=timestamp, metaField=meta; **TTL เก็บข้อมูลดิบ 90 วัน** (expireAfterSeconds) |
| linkDailyStats | linkId, userId, date, total, byCountry{}, byDevice{}, byReferrer{} | {linkId, date} (unique); {userId, date} — เก็บถาวร |
| blockedDomains | domain, reason, createdAt | domain (unique) |
| reports (nice) | linkId, reason, reporterIpHash, createdAt | linkId |
| apiKeys (nice) | userId, keyHash, lastUsedAt | keyHash (unique) |

### การแยกข้อมูลระหว่าง user (คุมในโค้ด เพราะ MongoDB ไม่มี row-level security)
- ทุก query ของ links/clicks/stats ต้องมี `userId` จาก token เสมอ เช่น `findOne({ _id, userId })` ไม่ใช่ `findById(_id)`
- ทำ Repository/Service กลางที่ใส่ `userId` ให้อัตโนมัติ + Guard ของ NestJS เช็กความเป็นเจ้าของ
- ห้ามรับ `userId` จาก body/query ของ client
- ใช้ DTO whitelist + ปิด operator แปลก (`$where`, `$ne` ใน input) ด้วย `sanitizeFilter`/`strictQuery` ของ Mongoose กัน NoSQL injection
- แพรเขียน test ข้าม user (IDOR) ทุก endpoint

### Aggregation สำหรับ Dashboard
- ข้อมูลช่วงไม่เกิน 90 วัน: `$match {meta.userId, timestamp range}` → `$group` ตามวัน (`$dateTrunc`, timezone Asia/Bangkok) / ประเทศ / อุปกรณ์ / referrer
- ภาพรวมระยะยาวและหน้าแรก Dashboard: อ่านจาก `linkDailyStats` (เร็ว ไม่ต้อง aggregate ใหม่)
- Job รายคืน (BullMQ) สรุป clicks ของเมื่อวานเข้า `linkDailyStats`; `links.clickCount` เพิ่มด้วย `$inc` ตอน worker บันทึกคลิก
- Cache ผล Dashboard ใน Redis 1–5 นาที

### การเก็บคลิกจำนวนมาก
- Redirect ไม่เขียน DB เอง → ส่งเข้าคิว → worker `insertMany` ทีละชุด (batch)
- clicks เป็น time series collection (บีบอัดดี, query ช่วงเวลาเร็ว) + TTL 90 วัน
- เฝ้าขนาดข้อมูลให้อยู่ใต้ 512MB ของ Atlas ฟรี (ตั้ง alert)

## 4) งานย่อยและผู้รับผิดชอบ (ร่าง ยังไม่มอบหมาย)
| ระยะ | งาน | ผู้รับผิดชอบ | สิ่งที่ต้องส่งมอบ | ประมาณเวลา |
|---|---|---|---|---|
| 1 รากฐาน | Requirement, สถาปัตยกรรม, API contract | ไผ่ | เอกสารสถาปัตยกรรม + OpenAPI spec | 2–3 วัน |
| 1 รากฐาน | User flow, wireframe, UI kit ธีม A ทั้ง Light/Dark | ขวัญ | Figma + design tokens สี 2 โหมด | 4–5 วัน |
| 1 รากฐาน | Repo, Docker Compose (Mongo+Redis ของโปรเจกต์), CI | เจ็ท | repo พร้อมรัน, CI lint/test/build | 2–3 วัน |
| 1 รากฐาน | Mongoose schemas + index + seed | บอส | schemas, index, seed script | 2 วัน |
| 2 หลังบ้านหลัก | Auth API | บอส | สมัคร/ล็อกอิน/refresh/logout/รีเซ็ต + test | 3–4 วัน |
| 2 หลังบ้านหลัก | Links API + ตรวจ URL + Safe Browsing + blocklist + กันข้าม user | บอส | CRUD, alias + test | 3–4 วัน |
| 2 หลังบ้านหลัก | Redirect + Redis cache + คิวบันทึกคลิก | ภูมิ | redirect < 50ms (cache hit), worker batch insert | 3 วัน |
| 2 หลังบ้านหลัก | หน้า Auth + ระบบธีม Light/Dark | มายด์ | หน้า Login/Register/Reset, ปุ่มสลับธีม | 3–4 วัน |
| 3 ฟีเจอร์ครบ | Analytics API + job สรุปรายวัน | ภูมิ | aggregation endpoints, linkDailyStats | 3–4 วัน |
| 3 ฟีเจอร์ครบ | Rate limit, security headers, CORS, CSRF, NoSQL injection | บอส (ไผ่รีวิว) | middleware + test | 2 วัน |
| 3 ฟีเจอร์ครบ | หน้าจัดการลิงก์ + QR Code | มายด์ | ตาราง/ค้นหา/แก้/ลบ/QR | 3–4 วัน |
| 3 ฟีเจอร์ครบ | หน้า Dashboard + กราฟ (2 โหมดสี) | มายด์ + ภูมิ | Dashboard ใช้งานได้จริง | 3–4 วัน |
| 4 ทดสอบ | Test plan, E2E, IDOR/security test, load test, ตรวจ UI 2 โหมด | แพร | รายงานผลทดสอบ + บั๊กลิสต์ | 5 วัน (เริ่มเขียน test plan ตั้งแต่ระยะ 2) |
| 4 ทดสอบ | แก้บั๊ก + code review | ทุกคน / ไผ่ | บั๊กสำคัญปิดครบ | ต่อเนื่อง |
| 5 ปล่อยใช้ | Staging → (ผู้ใช้อนุมัติ) → Production: Atlas, Upstash, Vercel, Render, HTTPS, monitoring, backup | เจ็ท | เว็บออนไลน์ + monitoring | 2–3 วัน |
| 5 ปล่อยใช้ | README, สถาปัตยกรรม, demo สำหรับพอร์ต | ไผ่ (+ทุกคน) | README + ภาพหน้าจอ/วิดีโอ demo | 2 วัน |
| หลัง MVP | Nice-to-have ตามลำดับความสำคัญ | ตามความถนัด | ทีละฟีเจอร์ | ตามที่ตกลง |

รวม MVP ประมาณ 4–5 สัปดาห์ (ประเมินคร่าว ๆ, งานบางส่วนทำขนานกัน)

## 5) ความเสี่ยงและวิธีรับมือ
| ความเสี่ยง | วิธีรับมือ |
|---|---|
| ลิงก์ phishing/malware | Safe Browsing ตอนสร้าง + ตรวจซ้ำเป็นระยะ, blocklist, รายงาน, admin แบน, หน้าเตือนก่อน redirect |
| Spam สร้างลิงก์ | Rate limit, ต้องล็อกอิน, CAPTCHA, ยืนยันอีเมล |
| Open redirect / URL แปลก | รับเฉพาะ http/https, ห้าม localhost/IP ภายใน, ห้ามย่อโดเมนตัวเอง |
| ข้อมูลรั่วข้าม user (IDOR) | ไม่มี RLS ใน MongoDB → บังคับ userId ใน repository กลาง + guard + test |
| NoSQL injection | DTO whitelist, sanitizeFilter/strictQuery, ห้ามส่ง object ดิบจาก client เข้า query |
| Brute force | Rate limit ล็อกอิน, argon2, ล็อกชั่วคราว |
| XSS/CSRF | Escape output, httpOnly+SameSite cookie, Helmet/CSP |
| เดา short code | base36 สุ่ม 7 ตัว (~78 พันล้านแบบ) + rate limit redirect |
| Redirect ช้า | Redis cache + บันทึกคลิกแบบ async |
| คลิกเยอะจนเต็ม 512MB ของ Atlas ฟรี | time series + TTL 90 วัน, สรุปรายวัน, alert ขนาด, อัปเกรด tier ถ้าจำเป็น |
| Atlas ฟรีมีข้อจำกัด (connection, ไม่มี backup อัตโนมัติ) | จำกัด connection pool, export สำรองด้วย mongodump ตามรอบ |
| ใช้ MongoDB ของเครื่อง OpenBot ผิดตัว | ห้ามใช้; dev ใช้ container แยก, ตรวจ connection string ใน env |
| PDPA | Hash IP, Privacy Policy, ลบบัญชีได้ (ลบข้อมูลทุก collection ของ user) |
| Secrets หลุด | env/secret manager, secret scanning ใน CI |

## 6) สิ่งที่ผู้ใช้ตัดสินแล้ว
- ธีมสีแบบ A: น้ำเงินเข้ม + ขาว + ฟ้าสว่างเป็นสีเน้น
- Dark mode เป็น Must-have (โทนมืดสบายตา)
- ฐานข้อมูล MongoDB (ไผ่เลือก Mongoose), โฮสต์ MongoDB Atlas ฟรี

- โดเมนจริง: short.macdev.online (ยังไม่มี DNS record)
- แยก Next.js (หน้าเว็บ) / NestJS (หลังบ้าน)
- เปิดสมัครสาธารณะ → CAPTCHA (Turnstile), ยืนยันอีเมล, rate limit, ตรวจลิงก์อันตราย = Must-have
- Repo: git@github.com:chankitcoin/shortlink.git (push ผ่าน SSH ได้, เข้า `main` ผ่าน PR เท่านั้น)
- ไม่มีกรอบเวลา เน้นคุณภาพก่อนความเร็ว

## 7) ข้อห้าม (ต้องขออนุมัติผู้ใช้ผ่านมะลิก่อน)
- Deploy production, แก้ DNS/Cloudflare, สมัครบริการที่มีค่าใช้จ่าย, ใส่รหัสผ่าน/token สำคัญ (ห้ามขอในแชต)
- ห้ามใช้ MongoDB ของระบบ OpenBot บนเครื่องนี้
- บัญชีเครื่องนี้ใช้ Docker ไม่ได้ (สิทธิ์ไม่พอ) → เจ็ทเสนอทางเลือก

### โดเมน (Cloudflare)
- จัดการ DNS ผ่าน Cloudflare MCP: โซน macdev.online มีอยู่แล้ว ยังไม่มี record `short`
- โซนนี้ใช้ CNAME แบบ proxied ชี้ไปยัง Cloudflare Tunnel หลายชื่อ → ห้ามแก้หรือลบ record เดิม
- ห้ามใช้ tunnel ของระบบเดิมกับเว็บนี้ หากยังไม่ได้เสนอผู้ใช้
- ระยะ 5 (เจ็ท): เสนอแผนสร้าง record `short` ชี้ไปยังปลายทางที่เหมาะสม → ขออนุมัติผู้ใช้ผ่านมะลิก่อนแก้ DNS จริง

## 8) สถานะ
- ระยะ 1 (รากฐาน): เริ่มแล้ว 2026-12-17
  - ✓ สถาปัตยกรรม + API contract (ไผ่): ARCHITECTURE.md
  - ✓ ดีไซน์ (ขวัญ): design/ — HTML mockup 11 หน้า แทน Figma, tokens.css/json, contrast ผ่าน AA; ไผ่รีวิวแล้ว ใช้ lucide-react แทนอีโมจิ, ชื่อ Shortlink เป็นชื่อชั่วคราว
  - ✓ Test plan v0.1 (แพร): test-plan.md; ไผ่ตอบ 9 คำถามใน ARCHITECTURE §9
  - ✓ Repo + CI (เจ็ท): commit b045f0d, CI เขียว, dev services ไม่ใช้ Docker (27018/6380); docs sync b46ea81
  - ✓ Branch protection: ผู้ใช้ตั้ง ruleset ของ main เองแล้ว 2026-12-18 (ต้องผ่าน PR + ci/e2e, ห้าม force push/ลบ, ไม่มี bypass)
  - ✓ Schemas + OwnedRepository + seed + openapi (บอส): e84875c, ไผ่รีวิวและ merge แล้ว (+3003c71), test 43/43
- ระยะ 1 เสร็จ 2026-12-17
- ระยะ 2 และ 3 (ฟีเจอร์ทั้งหมด, หน้าเว็บ, สถิติ): เสร็จ 2026-12-18
- ระยะ 4 (ทดสอบและความปลอดภัย): ส่วนที่ทำได้โดยไม่มี staging สรุปใน TEST-REPORT.md ส่วนที่ต้องใช้ staging ยังไม่ได้ทดสอบ
- ระยะ 5 (ขึ้นระบบจริง): ยังไม่ได้ deploy เตรียมไฟล์และคู่มือไว้ใน DEPLOY.md และ DNS.md รอผู้ใช้อนุมัติบริการ ค่าใช้จ่าย และ DNS
