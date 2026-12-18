# รายงานผลทดสอบ ระยะ 4 (แพร, QA)

วันที่ 2026-12-18 · ฐาน: `main` a5ec9b9 (รวม #23, #24, #29, #30, #31, #32 แล้ว)

**สรุป:** ไม่พบบัคระดับ High หรือ Critical ที่ยังค้าง บัคที่พบ 6 จุด: merge แล้ว 4 อีก 2 แก้แล้วรอ merge (#40) ช่องโหว่จากรีวิวความปลอดภัย (#32) merge แล้ว **ยังปิดระยะ 4 ไม่ได้** เพราะยังไม่มี staging และ #33, #40 ยังไม่ merge

## 1) ผลที่รันจริง

| ชุด                                 | ผล                                    | รันที่                                                                               |
| ---------------------------------- | ------------------------------------- | --------------------------------------------------------------------------------- |
| Full-stack E2E, Chromium           | 24/24 ผ่าน (1 รอบ)                     | ในเครื่อง, a5ec9b9                                                                  |
| Full-stack E2E, Firefox และ WebKit | ผ่านทั้งสอง (รันบน PR #23 ก่อนรวม #29–#32) | [Browsers](https://github.com/chankitcoin/shortlink/actions/runs/50260481121)     |
| axe 2 ธีม x มือถือ/เดสก์ท็อป            | ไม่มี serious/critical หลังแก้ B-1        | อยู่ในชุด full-stack (`a11y.spec.ts`)                                                |
| API (`npm test`)                   | 686/686 ผ่าน, 29 ชุด                    | ในเครื่อง, a5ec9b9 + test ใหม่ของ #35                                                |
| Web unit                           | 114/114 ผ่าน, 13 ชุด                    | ในเครื่อง, a5ec9b9                                                                  |
| ZAP baseline                       | ผ่าน, ไม่มี High, ไม่มีกฎที่ตั้งให้ fail        | [ZAP](https://github.com/chankitcoin/shortlink/actions/runs/50264056012), a5ec9b9 |
| `npm audit --omit=dev`             | 0 รายการ                              | ในเครื่อง, 3aef24a                                                                  |

Load test (k6) เป็นงานของเจ็ท ไม่รวมในรายงานนี้

## 2) บัคที่พบ

| #   | บัค                                                                        | ระดับ       | สถานะ                        |
| --- | ------------------------------------------------------------------------- | ---------- | ---------------------------- |
| B-1 | สีข้อความสถานะอีเมลในหน้าตั้งค่า contrast 4.48:1 (ต้อง 4.5:1)                     | Low/Medium | merge แล้ว (#23)              |
| B-2 | กดส่งฟอร์มสมัครก่อน JS โหลดเสร็จ ชื่อ อีเมล และรหัสผ่านไปอยู่ใน URL (ลืมรหัสผ่านหลุดอีเมล) | Medium     | merge แล้ว (#29)              |
| B-3 | ชื่อลิงก์ยาวไม่มีเว้นวรรค ทำให้หน้า `/app` และหน้าลิงก์เลื่อนแนวนอนที่ 375px              | Low/Medium | merge แล้ว (#31)              |
| B-4 | ค้นหาด้วย alias ไม่เจอ (UI-LNK-02)                                           | Medium     | merge แล้ว (#21), E2E-04 ยืนยัน |
| B-5 | เมนูแบบ dropdown ไม่มีกรอบ focus เมื่อใช้คีย์บอร์ด มีแค่พื้นหลังจาง (UI-A11Y-03)        | Low/Medium | แก้ใน #40, รอ merge           |
| B-6 | ตัวเลขแกนกราฟถูกตัดขอบตั้งแต่หกหลัก เช่น 1,400,000 (UI-CH-05)                     | Low        | แก้ใน #40, รอ merge           |

### รีวิวความปลอดภัยข้ามส่วน (ภูมิ, #32, merge แล้ว)

ระดับและผลการรีวิวมาจาก PR ของภูมิ ส่วนที่ฉันยืนยันเองคือ `security-review.e2e.test.ts` ผ่านในชุด API ข้างบน

| ระดับ        | สิ่งที่แก้                                                                                                                         |
| ----------- | ----------------------------------------------------------------------------------------------------------------------------- |
| Medium/High | rate limit ของ auth และการล็อก login นับ IPv6 ทั้งวง /64 จึงหมุน IP หลบไม่ได้                                                         |
| Medium      | การส่งเมลไม่ทำให้คำตอบช้าจนเดาได้ว่ามีบัญชี และจำกัด 5 ฉบับ/ชั่วโมง/ที่อยู่ ต่อประเภท                                                           |
| Medium      | `/me/delete` ล็อกหลังใส่รหัสผ่านผิด 5 ครั้ง (423)                                                                                     |
| Medium      | access token ที่ออกก่อนรีเซ็ตรหัสผ่านใช้ต่อไม่ได้                                                                                        |
| Medium      | การตรวจ DNS มี resolver ของตัวเอง จำกัด 3 วินาที                                                                                   |
| Low/Medium  | เจ้าของลิงก์ใช้ PATCH ปลดการบล็อกที่เกิดพร้อมกันไม่ได้                                                                                    |
| Low         | นับความพยายาม login ก่อนตรวจรหัส, รับเฉพาะ IPv6 สาธารณะ, ไม่รับ `null`, ลิงก์ไม่เหลือหลังลบบัญชี, refresh ล้าง cookie เฉพาะ session ที่ตายแล้ว |

รีวิวไม่พบช่องโหว่ใน IDOR, NoSQL injection, mass assignment, CSRF guard, JWT algorithm และการ hash token ข้อจำกัด: test ของ DNS ไม่ได้พิสูจน์ก่อน/หลังแก้อย่างแท้จริง และก่อน deploy ต้องตั้ง `TRUST_PROXY` ตาม `docs/STAGING.md`

### คำตัดสินของไผ่ (2026-12-18)

| ID                          | คำตัดสิน                                                                  | สถานะ        |
| --------------------------- | ----------------------------------------------------------------------- | ------------ |
| SEC-XSS-08                  | **ไม่รับ** `script-src 'unsafe-inline'` ให้ใช้ nonce; หน้า 404 ใช้ค่าเดิมได้     | #33 รอ merge |
| SEC-EV-04                   | หน้า `/auth/*` ต้องส่ง `Referrer-Policy: no-referrer`                      | #33 รอ merge |
| `style-src 'unsafe-inline'` | ยอมรับ: หน้าเว็บใช้ inline style และ style รันสคริปต์ไม่ได้                      | ปิด           |
| ไม่มี COEP                    | ยอมรับ: ไม่ได้ใช้ความสามารถที่ต้องมี COEP และอาจทำให้ Turnstile ไม่ขึ้น (ยังไม่ได้ลอง) | ปิด           |
| ไม่มี CORP                    | ยอมรับ: หน้าที่ ZAP พบเป็นหน้าสาธารณะ เพิ่ม `same-origin` ภายหลังได้              | ปิด           |

### อาการที่ยังไม่รู้สาเหตุ

`npm test -w @shortlink/api -- --shard=2/4`: test ผ่านหมดแต่ Jest ไม่จบเป็นบางครั้ง ไผ่พบในเครื่อง 2 ครั้ง รันซ้ำ 3 ครั้งไม่เกิด ตอนค้างไม่มี socket หรือ timer ค้างจริง รอบเต็มของฉัน (ไม่แบ่ง shard) จบเองตามปกติ 1 รอบ ไม่ใช้ `--forceExit` เพราะจะซ่อนปัญหา ถ้าเจอใน CI ให้แจ้งไผ่พร้อมลิงก์

### ZAP: alert ที่เหลือ

จำนวน = หน้าที่พบ ZAP รายงานสูงสุดราว 5 หน้าต่อ alert จึงใช้เทียบแนวโน้ม ไม่ใช่จำนวนหน้าทั้งหมด

- **ก่อน #29:** run 50255550017
- **main a5ec9b9:** [run 50264056012](https://github.com/chankitcoin/shortlink/actions/runs/50264056012)
- **a5ec9b9 + #33:** [run 50266401944](https://github.com/chankitcoin/shortlink/actions/runs/50266401944) (บน PR ยังไม่ใช่ main)

| ระดับ                  | Alert                             | ก่อน #29 | main  | + #33 | การจัดการ                                       |
| --------------------- | --------------------------------- | ------- | ----- | ----- | ---------------------------------------------- |
| Medium                | CSP `script-src 'unsafe-inline'`  | 5       | 4     | **1** | เหลือเฉพาะ `/sitemap.xml` ซึ่งเป็นหน้า 404 ที่ไผ่ยอมรับ |
| Medium                | CSP `style-src 'unsafe-inline'`   | 5       | 5     | 5     | ยอมรับ                                          |
| Medium (ความมั่นใจ Low) | ฟอร์มไม่มี anti-CSRF token           | 0       | 2     | 5     | false positive, เสนอยอมรับ (ดูข้างล่าง)            |
| Low                   | ไม่มี Cross-Origin-Embedder-Policy  | 4       | 3     | 2     | ยอมรับ                                          |
| Low                   | ไม่มี Cross-Origin-Resource-Policy  | 5       | 5     | 5     | ยอมรับ                                          |
| Info                  | ข้อมูลสำคัญใน URL (10024)            | 2       | **0** | 0     | B-2 แก้แล้ว; #37 ทำให้ alert นี้ fail ถ้ากลับมา       |
| Info                  | Authentication request identified | 0       | 0     | 1     | แค่บอกว่าเจอหน้า login                            |
| Info                  | Non-storable content              | 2       | 2     | 5     | ผลของ #33: HTML เก็บ cache ไม่ได้แล้ว              |
| Info                  | Storable and cacheable content    | 5       | 5     | 5     | ไม่ต้องแก้                                        |

Alert anti-CSRF เพิ่งขึ้นเพราะ #29 เปลี่ยนฟอร์มเป็น `method=post` (ZAP ไม่เตือนฟอร์มแบบ get) ฟอร์มจริงส่งด้วย JavaScript ไปที่ API ซึ่งมี `SameOriginGuard` ตรวจ Origin ส่วน POST ตรงไปที่หน้าเว็บไม่เปลี่ยนข้อมูลใด

## 3) ความครบของ P1/P2

เทียบ ID ใน `test-plan.md` กับ test จริง ข้อที่ test ไม่ได้อ้าง ID ตรวจจากเนื้อหา test ทีละข้อ ข้อ P1/P2 อื่นที่ไม่อยู่ในสองตารางล่างและ §4 มี test ที่อ้าง ID หรือมี test อัตโนมัติแล้ว

### มี test แล้ว แต่ไม่ได้อ้าง ID

| ID                                      | Test จริง                                                                                                          |
| --------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| API-REF-04, API-PW-06, API-ME-05        | `auth.e2e.test.ts`, `auth.api.test.ts`                                                                            |
| API-ME-06                               | `security/account-deletion.api.test.ts`, `links.e2e.test.ts` (LNK-06)                                             |
| API-ST-07, 11–19                        | `stats.e2e.test.ts`, `idor.api.test.ts`                                                                           |
| SEC-NOSQL-07                            | `database-module.test.ts`, `owned-repository.test.ts`                                                             |
| SEC-HDR-01, SEC-CORS-01, SEC-RT-02      | `security/http-hardening.api.test.ts`, `auth.e2e.test.ts`                                                         |
| SEC-RL-06                               | `redirect-redis-down.test.ts`, `redirect.e2e.test.ts`                                                             |
| API-R-11                                | `e2e/redirect-rewrite.spec.ts`, `short-code-route.test.ts`                                                        |
| UI-TH-01, 02                            | `e2e/theme.spec.ts`                                                                                               |
| UI-LNK-01, 03, 04, 06, 07, UI-DB-02, 03 | `e2e/links.spec.ts`, `e2e/states.spec.ts`, `links.test.tsx`, `dashboard.test.tsx`                                 |
| E2E-01, 05 / E2E-09                     | `flow.spec.ts`, `content.spec.ts` / `account.spec.ts`                                                             |
| SEC-XSS-01, 03, 04, 06                  | `content.spec.ts` (#31); อีเมลไม่ใส่ชื่อผู้ใช้                                                                            |
| UI-A11Y-02, 03, UI-CH-01, 02, 04, 05    | `e2e/contrast-states.spec.ts` (#40, รอ merge): สี hover/focus/ขอบ กราฟ tooltip และป้ายแกน ทั้งสองธีม ผ่าน 36/36 (3 รอบ) |

### ตรวจได้บางส่วน หรือยังไม่มี test

| ID              | สิ่งที่ขาด                                                                                                | ระดับงาน |
| --------------- | ----------------------------------------------------------------------------------------------------- | ------- |
| UI-CH-03        | มี empty state แล้ว ยังไม่ตรวจหลายหมวดบนหน้าจอ                                                             | P2      |
| UI-TH-05        | ไม่มี visual baseline มีแต่ภาพหน้าจอให้คนดู                                                                  | P2      |
| API-ST-20       | ยังไม่วัดความเร็วที่ 100,000 คลิก                                                                            | P3      |
| API-VER-06      | rate limit 10/นาที/IP ทดสอบผ่าน login ไม่ได้ยิง resend โดยตรง                                              | P2      |
| UI-ERR-02       | ฟอร์มบอกกฎ 3–32 ตัวแล้ว แต่**ไม่มีตัวอย่าง shortUrl ตัวเล็ก**ตามแผน (ตรวจจากโค้ด); ระบบเก็บเป็นตัวเล็กถูกต้อง ระดับ Low | P2      |
| SEC-XSS-02      | ตรวจ top links แล้ว ไม่ได้ตรวจ tooltip ของกราฟ                                                           | -       |
| SEC-MISC-01, 04 | CI ยังไม่รัน gitleaks และ `npm audit`; audit รันมือได้ 0                                                    | -       |
| SEC-XSS-08      | ไม่พบ `dangerouslySetInnerHTML` ในโค้ดเว็บ (ตรวจมือ) CI ยังไม่ตรวจให้                                        | -       |

## 4) ยังทดสอบไม่ได้เพราะไม่มี staging

- **Turnstile จริง** และการใช้ token ซ้ำ (SEC-CAP-02): E2E ใช้ตัวปลอม
- **Safe Browsing จริง**: ใช้ตัวปลอมเช่นกัน
- **อีเมลจริง**: การส่งถึงกล่องเมล, SPF/DKIM และการตกสแปม
- **Cloudflare**: IP จริงของผู้ใช้, ประเทศจาก `CF-IPCountry` และ rate limit หลัง proxy
- **TLS, HSTS และ cookie** บนโดเมนจริง (ในเครื่องใช้ใบรับรองชั่วคราว)
- **ZAP บน staging** (SEC-MISC-05): รอบนี้ยิงเฉพาะ stack ใน runner และหน้าที่ไม่ต้องล็อกอิน
- **อุปกรณ์จริง**: WebKit ของ Playwright ไม่ใช่ Safari บน iPhone

## 5) ขั้นต่อไป

1. Merge #33, #37 และ #40 (#40 ปิด P1 ที่เหลือ: UI-A11Y-02/03 และ UI-CH-01/02/04)
2. ไผ่ยืนยันว่ารับ alert anti-CSRF เป็น false positive ได้
3. เมื่อผู้ใช้อนุมัติ staging ให้ทดสอบ §4
