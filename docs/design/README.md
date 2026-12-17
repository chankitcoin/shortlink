# Design handoff: Shortlink ระยะ 1 (ขวัญ → มายด์)

- `tokens.css` : CSS variables แบบ shadcn (HSL) `:root` + `.dark` ใช้กับ next-themes `attribute="class"`; Tailwind map เป็น `hsl(var(--primary))`
- `tokens.json` : ค่าเต็ม (hex) light/dark, ฟอนต์, spacing, radius, shadow, breakpoints
- `contrast.md` : ตาราง contrast WCAG AA (ทุกคู่ผ่าน)
- `flows.md` : user flow (Mermaid)
- `mockups/index.html` : 11 หน้า × (สว่าง/มืด × เดสก์ท็อป/มือถือ) เป็น HTML เปิดดูได้ทันที
- `tokens.py`, `gen.py` : ตัวสร้างไฟล์ข้างต้น (รัน `python3 tokens.py && python3 gen.py`)

## กติกา

- ฟอนต์ IBM Plex Sans Thai (fallback Noto Sans Thai) 400/500/600, body 16px, line-height 1.6 (ภาษาไทยต้องไม่ต่ำกว่านี้)
- ปุ่ม/ช่องกรอก สูง ≥ 44px; ปุ่มหลักใช้ `primary` (มืด: ฟ้าอ่อนตัวอักษรเข้ม); `accent` ใช้เป็นพื้น/แถบเน้นเท่านั้น ตัวอักษรเน้นใช้ `accent-text`
- Focus ring 3px สี `ring` เสมอ ห้ามปิด outline; ขอบ input ใช้ `input` (borderStrong ≥ 3:1)
- สถานะ (ใช้งาน/ปิด/รอตรวจ/error) ต้องมีข้อความหรือไอคอนกำกับ ไม่ใช้สีอย่างเดียว; กราฟต้องมี aria-label และมุมมองตาราง
- มือถือ: ตารางลิงก์เปลี่ยนเป็นการ์ด, nav ล่าง 3 แท็บ (ลิงก์/สถิติ/ตั้งค่า), dialog เป็น bottom sheet
- Dark mode ตามระบบเป็นค่าเริ่มต้น + ปุ่มสลับ (ระบบ/สว่าง/มืด)
- Recharts: สีชุด `--chart-1..6`; เส้นกริดใช้ `border`

## ยังไม่แน่ชัด

- ยังไม่ได้ทำใน Figma (ไม่มีบัญชี/ไม่ใช้บริการเสียเงิน) ใช้ HTML mockup แทน ; ชื่อ/โลโก้ "Shortlink" เป็นตัวแทนชั่วคราว
- ยังไม่มีหน้า Admin (Nice-to-have); ไอคอนในมockup เป็นอีโมจิ แนะนำใช้ lucide-react ตอนทำจริง
