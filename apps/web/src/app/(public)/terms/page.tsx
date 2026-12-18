import type { Metadata } from 'next';
import Link from 'next/link';
import { LegalPage, Section, ToFill } from '@/features/legal/legal-page';

export const metadata: Metadata = { title: 'ข้อกำหนดการใช้งาน' };

/** Describes the rules the API enforces today. Change it together with those limits. */
export default function TermsPage() {
  return (
    <LegalPage
      title="ข้อกำหนดการใช้งาน"
      intro={
        <>
          ข้อกำหนดนี้ใช้กับการใช้งาน Shortlink ซึ่งให้บริการโดย <ToFill>ชื่อผู้ให้บริการ</ToFill>
        </>
      }
    >
      <Section id="account" title="บัญชีของคุณ">
        <ul>
          <li>ต้องยืนยันอีเมลก่อนจึงจะสร้างลิงก์ได้</li>
          <li>โปรดเก็บรหัสผ่านเป็นความลับ ใส่ผิดหลายครั้งบัญชีจะถูกล็อกชั่วคราว 15 นาที</li>
          <li>
            อายุขั้นต่ำของผู้ใช้: <ToFill>อายุขั้นต่ำ</ToFill>
          </li>
        </ul>
      </Section>

      <Section id="limits" title="การสร้างลิงก์">
        <ul>
          <li>สร้างลิงก์ใหม่ได้ไม่เกิน 30 ลิงก์ต่อชั่วโมง และ 100 ลิงก์ต่อวัน</li>
          <li>ชื่อลิงก์บางคำสงวนไว้ใช้ในระบบ</li>
          <li>ชื่อลิงก์ที่ลบแล้วนำกลับมาใช้ใหม่ไม่ได้ แม้เป็นลิงก์ของคุณเอง</li>
        </ul>
      </Section>

      <Section id="not-allowed" title="ลิงก์ที่ไม่อนุญาต">
        <ul>
          <li>ลิงก์อันตราย เช่น หลอกเอาข้อมูล (ฟิชชิง) หรือมีมัลแวร์</li>
          <li>ลิงก์ที่ชี้ไปเครือข่ายภายใน</li>
          <li>ลิงก์ที่ชี้กลับมาที่ Shortlink เอง</li>
        </ul>
        <p>
          ระบบตรวจลิงก์ปลายทางตอนสร้างและตอนแก้ไข ถ้ายังตรวจไม่เสร็จ ผู้เข้าชมจะเห็นหน้าเตือนก่อนไปต่อ
          ถ้าพบว่าไม่ปลอดภัย ลิงก์จะถูกระงับและเปิดไม่ได้ การตรวจนี้ไม่ได้รับประกันว่าทุกลิงก์ปลอดภัย
        </p>
      </Section>

      <Section id="end" title="การเลิกใช้งาน">
        <p>
          คุณลบบัญชีได้ทุกเมื่อที่หน้าตั้งค่า ลิงก์สั้นทั้งหมดจะใช้งานไม่ได้และกู้คืนไม่ได้ รายละเอียดข้อมูลที่ลบอยู่ใน{' '}
          <Link href="/privacy" className="text-accent-text underline underline-offset-4">
            นโยบายความเป็นส่วนตัว
          </Link>
        </p>
      </Section>

      <Section id="legal" title="ความรับผิดและกฎหมายที่ใช้">
        <p>
          <ToFill>ขอบเขตความรับผิด กฎหมายที่ใช้ และศาลที่มีอำนาจ</ToFill>
        </p>
        <p>
          การแจ้งเมื่อข้อกำหนดเปลี่ยน: <ToFill>วิธีแจ้งผู้ใช้</ToFill>
        </p>
      </Section>

      <Section id="contact" title="ติดต่อเรา">
        <p>
          ติดต่อหรือแจ้งลิงก์อันตราย: <ToFill>ช่องทางติดต่อ</ToFill>
        </p>
      </Section>
    </LegalPage>
  );
}
