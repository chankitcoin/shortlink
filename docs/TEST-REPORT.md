# รายงานผลทดสอบ ระยะ 4 (แพร, QA)

วันที่ 2026-12-18 · ฐาน: `main` 3aef24a รวมกับ PR #23, #24, #29, #30, #31 ที่ยังรอ merge ณ วันเขียน

**สรุป:** ไม่พบบัคระดับ High หรือ Critical ที่ยังค้าง บัคที่พบในรอบนี้แก้แล้ว 4 จุด (3 จุดรอ merge) **ยังปิดระยะ 4 ไม่ได้** เพราะยังไม่มี staging และมีข้อ P1 ที่ตรวจได้แค่บางส่วน (§3)

## 1) ผลที่รันจริง

| ชุด                                 | ผล                                         | รันที่                                                                           |
| ---------------------------------- | ------------------------------------------ | ----------------------------------------------------------------------------- |
| Full-stack E2E, Chromium           | 24/24 ผ่าน (1 รอบ)                          | ในเครื่อง, 3aef24a + ทุก branch ข้างบน                                            |
| Full-stack E2E, Firefox และ WebKit | ผ่านทั้งสอง (ชุดของ #23 ยังไม่รวม #29, #30, #31) | [Browsers](https://github.com/chankitcoin/shortlink/actions/runs/50260481121) |
| axe 2 ธีม x มือถือ/เดสก์ท็อป            | ไม่มี serious/critical หลังแก้ B-1             | อยู่ในชุด full-stack (`a11y.spec.ts`)                                            |
| API (`npm test`)                   | 639/639 ผ่าน, 27 ชุด                         | ในเครื่อง, ฐาน ae9f4e5                                                          |
| Web unit                           | 114/114 ผ่าน                                | ในเครื่อง, #29 บนฐาน ae9f4e5                                                    |
| ZAP baseline                       | ผ่าน, ไม่มี High, ไม่มีกฎที่ตั้งให้ fail             | [ZAP](https://github.com/chankitcoin/shortlink/actions/runs/50260472801)      |
| `npm audit --omit=dev`             | 0 รายการ                                   | ในเครื่อง, 3aef24a                                                              |

Load test (k6) เป็นงานของเจ็ท ไม่รวมในรายงานนี้

## 2) บัคที่พบ

| #   | บัค                                                                        | ระดับ       | สถานะ                    |
| --- | ------------------------------------------------------------------------- | ---------- | ------------------------ |
| B-1 | สีข้อความสถานะอีเมลในหน้าตั้งค่า contrast 4.48:1 (ต้อง 4.5:1)                     | Low/Medium | แก้ใน #23                 |
| B-2 | กดส่งฟอร์มสมัครก่อน JS โหลดเสร็จ ชื่อ อีเมล และรหัสผ่านไปอยู่ใน URL (ลืมรหัสผ่านหลุดอีเมล) | Medium     | แก้ใน #29                 |
| B-3 | ชื่อลิงก์ยาวไม่มีเว้นวรรค ทำให้หน้า `/app` และหน้าลิงก์เลื่อนแนวนอนที่ 375px              | Low/Medium | แก้ใน #31                 |
| B-4 | ค้นหาด้วย alias ไม่เจอ (UI-LNK-02)                                           | Medium     | แก้แล้วใน #21, E2E-04 ยืนยัน |

### ต่างจาก test plan (รอไผ่ตัดสิน)

| ID         | แผน                                          | ของจริง                                                                                             | ระดับ   |
| ---------- | -------------------------------------------- | -------------------------------------------------------------------------------------------------- | ------ |
| SEC-XSS-08 | CSP บล็อก inline script                       | `script-src` มี `unsafe-inline` เพราะ Next ฝัง inline script; ถ้าใช้ nonce ทุกหน้าต้อง render แบบ dynamic | Medium |
| SEC-EV-04  | หน้า verify ใช้ `Referrer-Policy: no-referrer` | ใช้ `strict-origin-when-cross-origin`: token ไม่ไปเว็บอื่น แต่ไปกับ request ในเว็บเราเอง                   | Low    |

### ZAP: alert ที่เหลือ

รายการจาก run 50255550017 จำนวน = หน้าที่พบ

| ระดับ   | Alert                            | จำนวน | การจัดการ                                      |
| ------ | -------------------------------- | ----- | --------------------------------------------- |
| Medium | CSP `script-src 'unsafe-inline'` | 5     | เสนอยอมรับ (SEC-XSS-08)                        |
| Medium | CSP `style-src 'unsafe-inline'`  | 5     | เสนอยอมรับ, หน้าเว็บใช้ inline style              |
| Low    | ไม่มี Cross-Origin-Embedder-Policy | 4     | เสนอยอมรับ, อาจทำให้ Turnstile ไม่ขึ้น (ยังไม่ได้ลอง) |
| Low    | ไม่มี Cross-Origin-Resource-Policy | 5     | เสนอยอมรับ, เพิ่ม `same-origin` ภายหลังได้         |
| Info   | ข้อมูลสำคัญใน URL                   | 2     | แก้ใน #29, ต้องสแกนซ้ำหลัง merge                  |
| Info   | Non-storable content             | 2     | ไม่ต้องแก้                                       |
| Info   | Storable and cacheable content   | 5     | ไม่ต้องแก้, เป็นหน้าสาธารณะ                        |

## 3) ความครบของ P1/P2

เทียบ ID ใน `test-plan.md` กับ test จริง ข้อที่ test ไม่ได้อ้าง ID ตรวจจากเนื้อหา test ทีละข้อ ข้อ P1/P2 อื่นที่ไม่อยู่ในสองตารางล่างและ §4 มี test ที่อ้าง ID หรือมี test อัตโนมัติแล้ว

### มี test แล้ว แต่ไม่ได้อ้าง ID

| ID                                      | Test จริง                                                                          |
| --------------------------------------- | --------------------------------------------------------------------------------- |
| API-REF-04, API-PW-06, API-ME-05        | `auth.e2e.test.ts`, `auth.api.test.ts`                                            |
| API-ME-06                               | `security/account-deletion.api.test.ts`, `links.e2e.test.ts` (LNK-06)             |
| API-ST-07, 11–19                        | `stats.e2e.test.ts`, `idor.api.test.ts`                                           |
| SEC-NOSQL-07                            | `database-module.test.ts`, `owned-repository.test.ts`                             |
| SEC-HDR-01, SEC-CORS-01, SEC-RT-02      | `security/http-hardening.api.test.ts`, `auth.e2e.test.ts`                         |
| SEC-RL-06                               | `redirect-redis-down.test.ts`, `redirect.e2e.test.ts`                             |
| API-R-11                                | `e2e/redirect-rewrite.spec.ts`, `short-code-route.test.ts`                        |
| UI-TH-01, 02                            | `e2e/theme.spec.ts`                                                               |
| UI-LNK-01, 03, 04, 06, 07, UI-DB-02, 03 | `e2e/links.spec.ts`, `e2e/states.spec.ts`, `links.test.tsx`, `dashboard.test.tsx` |
| E2E-01, 05 / E2E-09                     | `flow.spec.ts`, `content.spec.ts` / `account.spec.ts`                             |
| SEC-XSS-01, 03, 04, 06                  | `content.spec.ts` (#31); อีเมลไม่ใส่ชื่อผู้ใช้                                            |

### ตรวจได้บางส่วน หรือยังไม่มี test

| ID               | สิ่งที่ขาด                                                                                                | ระดับงาน |
| ---------------- | ----------------------------------------------------------------------------------------------------- | ------- |
| UI-A11Y-02, 03   | axe ตรวจสถานะปกติ ไม่ได้วัดสี hover/focus และเส้นขอบ; คู่สีของ token คำนวณไว้ใน `design/contrast.md`            | P1      |
| UI-CH-01, 02, 04 | ตรวจสีกราฟตามธีมและการล้นจอแล้ว ยังไม่วัด contrast ของเส้น/tooltip และป้ายแกนทับกัน                              | P1      |
| UI-CH-03, 05     | มี empty state แล้ว ยังไม่ตรวจหลายหมวดและตัวเลขหลักล้านบนหน้าจอ                                               | P2      |
| UI-TH-05         | ไม่มี visual baseline มีแต่ภาพหน้าจอให้คนดู                                                                  | P2      |
| API-ST-20        | ยังไม่วัดความเร็วที่ 100,000 คลิก                                                                            | P3      |
| API-VER-06       | rate limit 10/นาที/IP ทดสอบผ่าน login ไม่ได้ยิง resend โดยตรง                                              | P2      |
| UI-ERR-02        | ฟอร์มบอกกฎ 3–32 ตัวแล้ว แต่**ไม่มีตัวอย่าง shortUrl ตัวเล็ก**ตามแผน (ตรวจจากโค้ด); ระบบเก็บเป็นตัวเล็กถูกต้อง ระดับ Low | P2      |
| SEC-XSS-02       | ตรวจ top links แล้ว ไม่ได้ตรวจ tooltip ของกราฟ                                                           | -       |
| SEC-MISC-01, 04  | CI ยังไม่รัน gitleaks และ `npm audit`; audit รันมือได้ 0                                                    | -       |
| SEC-XSS-08       | ไม่พบ `dangerouslySetInnerHTML` ในโค้ดเว็บ (ตรวจมือ) CI ยังไม่ตรวจให้                                        | -       |

## 4) ยังทดสอบไม่ได้เพราะไม่มี staging

- **Turnstile จริง** และการใช้ token ซ้ำ (SEC-CAP-02): E2E ใช้ตัวปลอม
- **Safe Browsing จริง**: ใช้ตัวปลอมเช่นกัน
- **อีเมลจริง**: การส่งถึงกล่องเมล, SPF/DKIM และการตกสแปม
- **Cloudflare**: IP จริงของผู้ใช้, ประเทศจาก `CF-IPCountry` และ rate limit หลัง proxy
- **TLS, HSTS และ cookie** บนโดเมนจริง (ในเครื่องใช้ใบรับรองชั่วคราว)
- **ZAP บน staging** (SEC-MISC-05): รอบนี้ยิงเฉพาะ stack ใน runner และหน้าที่ไม่ต้องล็อกอิน
- **อุปกรณ์จริง**: WebKit ของ Playwright ไม่ใช่ Safari บน iPhone

## 5) ขั้นต่อไป

1. Merge #23, #24, #29, #30, #31 แล้วสแกน ZAP ซ้ำเพื่อยืนยัน B-2
2. ไผ่ตัดสิน SEC-XSS-08 และ SEC-EV-04
3. เพิ่ม test ของ UI-A11Y-02/03, UI-CH-01/02/04 ก่อนปิดระยะ 4
4. เมื่อผู้ใช้อนุมัติ staging ให้ทดสอบ §4
