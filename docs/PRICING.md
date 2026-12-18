# ราคาและข้อจำกัดผู้ให้บริการ (ดูเมื่อ 2026-12-18)

ตัวเลขทั้งหมดดึงจากหน้าทางการในวันที่ระบุ ราคาเป็น USD ยังไม่รวมภาษี ราคาและโควตาเปลี่ยนได้ ก่อนสมัครจริงให้เปิดลิงก์ตรวจซ้ำ เอกสารนี้ไม่ใช่การอนุมัติให้สมัครหรือจ่ายเงิน (ต้องให้ผู้ใช้อนุมัติก่อน)

| บริการ              | แผนฟรี                                                                               | แผนจ่ายที่เกี่ยวข้อง                                          | แหล่งที่มา                                                                                                                                      |
| ------------------ | ----------------------------------------------------------------------------------- | ------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| Render Web Service | Free: 512 MB RAM, CPU น้อยกว่า 1, 750 ชม./เดือน/workspace                              | Starter $7/เดือน (512 MB), $25/เดือน (1 CPU, 2 GB)        | [pricing](https://render.com/pricing), [docs/free](https://render.com/docs/free)                                                             |
| Render Key Value   | Free: 1 ตัว/workspace, เก็บในหน่วยความจำอย่างเดียว รีสตาร์ตแล้วข้อมูลหาย                      | ดูตารางบนหน้า pricing                                     | [docs/free](https://render.com/docs/free)                                                                                                    |
| MongoDB Atlas      | Free cluster: 0.5 GB, 100 ops/วินาที, 500 connections, พักอัตโนมัติถ้าไม่มี connection 30 วัน | แผนจ่ายเริ่มที่ M10 (ดูราคาบนหน้า pricing)                     | [pricing](https://www.mongodb.com/pricing), [free limits](https://www.mongodb.com/docs/atlas/reference/free-shared-limitations/)             |
| Upstash Redis      | Free: 250 MB, 10 GB bandwidth, **500K commands/เดือน**                               | Pay as you go $0.2/100K commands, Fixed 250 MB $10/เดือน | [pricing](https://upstash.com/pricing/redis)                                                                                                 |
| Vercel (เว็บ)       | Hobby: ฟรี, 100 GB Fast Data Transfer, 1M CDN requests/เดือน                          | Pro $20/เดือน                                            | [pricing](https://vercel.com/pricing), [hobby](https://vercel.com/docs/plans/hobby), [terms ข้อ 4](https://vercel.com/legal/terms)            |
| Resend (อีเมล)      | Free: 100 อีเมล/วัน, 3 โดเมน (โควตารายเดือนไม่ปรากฏบนหน้าที่ดึงมา)                          | Pro/Scale ไม่จำกัดรายวัน (ราคาดูหน้า pricing)                | [pricing](https://resend.com/pricing)                                                                                                        |
| Brevo (อีเมล)       | Free: ส่งได้ 300 อีเมล/วัน (หลังบัญชีผ่านการตรวจ)                                           | Starter $9/เดือน (5,000 อีเมล/เดือน)                       | [pricing](https://www.brevo.com/pricing)                                                                                                     |
| Cloudflare Workers | Free: 100,000 requests/วัน, CPU 10 ms/request, 50 subrequests                        | Paid $5/เดือน: 10M requests/เดือน, +$0.30/ล้าน             | [pricing](https://developers.cloudflare.com/workers/platform/pricing/), [limits](https://developers.cloudflare.com/workers/platform/limits/) |

## ข้อควรระวังสำหรับ Shortlink

1. **Render Free หลับเมื่อว่าง 15 นาที** ปลุกใหม่ใช้ราว 1 นาที ลิงก์สั้นครั้งแรกหลังว่างจะช้ามาก ใช้ได้กับ staging เท่านั้น ไม่เหมาะกับ production (หน้า docs เขียนเองว่า "Do not use them for production")
2. **Upstash Free มี 500K commands/เดือน** BullMQ ยิงคำสั่งไป Redis ตลอดแม้ไม่มีงาน และ redirect แต่ละครั้งใช้หลายคำสั่ง (cache, rate limit, enqueue) โควตาน่าจะหมดในไม่กี่วัน ถ้าใช้ staging จริงต้องวัดจำนวนคำสั่งต่อ redirect ก่อน หรือใช้ Render Key Value (ฟรี แต่ข้อมูลหายเมื่อรีสตาร์ต ซึ่งรับได้เพราะเป็น cache และคิวคลิก)
3. **Atlas Free จำกัด 100 ops/วินาที** และ 0.5 GB จึงยิง load test ระดับ L1–L3 ใส่ Atlas Free ไม่ได้ ผลทดสอบในเครื่องใช้เป็นตัวตัดสินเพดานของ staging ไม่ได้
4. **Vercel Hobby ใช้ได้เฉพาะส่วนตัวหรือไม่เชิงพาณิชย์** (terms ข้อ 4) และเนื้อหาของบัญชี Hobby อาจถูกนำไปเทรน AI ตามข้อตกลง ถ้าโปรเจกต์จะหารายได้หรือมีข้อมูลผู้ใช้จริง ต้องใช้ Pro ($20/เดือน) หรือโฮสต์ที่อื่น
5. **Cloudflare Workers Free: 100K requests/วัน** เกินแล้วจะตอบ error 1027 (ตามค่า fail open/close ของเส้นทาง) ใช้เป็นตัว redirect หน้าบ้านได้เฉพาะปริมาณต่ำ
6. **อีเมล:** Resend Free 100/วัน และ Brevo Free 300/วัน พอสำหรับ staging และการลงทะเบียนช่วงแรก ต้องยืนยันโดเมนผู้ส่ง (SPF/DKIM) ซึ่งต้องเพิ่ม DNS record จึงต้องรอผู้ใช้อนุมัติ
7. Atlas Free ไม่มี backup อัตโนมัติ ต้องใช้สคริปต์ `scripts/backup.sh` (ดู `docs/DEPLOY.md`)

## ประมาณการต้นทุนขั้นต่ำถ้าจะขึ้นจริง (ไม่ใช่การอนุมัติ)

| ชิ้นส่วน         | ทางเลือกที่ถูกที่สุดที่ไม่หลับ/ไม่ข้อมูลหาย                  | ต่อเดือน (USD)         |
| ------------- | ---------------------------------------------- | -------------------- |
| API (NestJS)  | Render Starter                                 | 7                    |
| เว็บ (Next.js) | Vercel Pro (ถ้าเชิงพาณิชย์) หรือ Hobby (ไม่เชิงพาณิชย์) | 20 หรือ 0             |
| Redis         | Upstash Fixed 250 MB                           | 10                   |
| MongoDB       | Atlas Free (ต้องทำ backup เอง) แล้วขยับ M10 เมื่อโต | 0 (M10 ดูหน้า pricing) |
| อีเมล          | Resend/Brevo Free                              | 0                    |
| รวมโดยประมาณ  |                                                | 17 ถึง 37             |

ยังไม่ได้ตรวจ: ราคา Atlas M10 (หน้า pricing ดึงมาแบบไม่มีตารางราคาชัด), โควตารายเดือนของ Resend Free, ราคา Render Key Value แบบจ่าย

## แผนที่เลือก: โฮสต์เองบนเครื่องนี้ (docs/SELF-HOST.md)

ไม่มีค่าบริการรายเดือนของ Render, Atlas, Upstash, Vercel หรือ Sentry ใช้ MongoDB, Redis, API และเว็บบนเครื่องนี้ผ่าน Cloudflare Tunnel (แผนฟรีของ Cloudflare). ต้นทุนจริงคือ RAM ราว 4.5 GB เพดาน, ดิสก์ และเครื่องต้องเปิดตลอด. สำรองข้อมูลอยู่ดิสก์เดียวกัน ถ้าต้องการสำเนานอกเครื่องอาจมีค่าใช้จ่าย (ยังไม่ได้เลือก). ตารางด้านบนใช้เมื่อกลับไปใช้แผนทางเลือก
