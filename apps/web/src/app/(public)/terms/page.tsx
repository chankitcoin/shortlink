import type { Metadata } from 'next';
import Link from 'next/link';
import { LegalPage, OwnerFact, Section } from '@/features/legal/legal-page';
import { EMAIL_OFF, PUBLIC_WITHOUT_KEYS } from '@/lib/env';

export const metadata: Metadata = { title: 'ข้อกำหนดการใช้งาน' };

/** Describes the rules the API enforces today. Change it together with those limits. */
export default function TermsPage() {
  return (
    <LegalPage
      title="ข้อกำหนดการใช้งาน"
      intro={
        <>
          ข้อกำหนดนี้ใช้กับการใช้งาน Shortlink ซึ่งให้บริการโดย <OwnerFact of="name" />
        </>
      }
    >
      <Section id="account" title="บัญชีของคุณ">
        <ul>
          {EMAIL_OFF ? (
            <li>ตอนนี้เว็บไม่ส่งอีเมล จึงไม่มีการยืนยันอีเมล และตั้งรหัสผ่านใหม่เองไม่ได้ถ้าลืม</li>
          ) : (
            <li>ต้องยืนยันอีเมลก่อนจึงจะสร้างลิงก์ได้</li>
          )}
          <li>โปรดเก็บรหัสผ่านเป็นความลับ ใส่ผิดหลายครั้งบัญชีจะถูกล็อกชั่วคราว 15 นาที</li>
          <li>
            อายุขั้นต่ำของผู้ใช้: <OwnerFact of="minAge" />
          </li>
        </ul>
      </Section>

      <Section id="limits" title="การสร้างลิงก์">
        <ul>
          <li>สร้างลิงก์ใหม่ได้ไม่เกิน 30 ลิงก์ต่อชั่วโมง และ 100 ลิงก์ต่อวัน</li>
          {PUBLIC_WITHOUT_KEYS && (
            <li>ทุกบัญชีที่ใช้เครือข่ายเดียวกันรวมกันสร้างได้ไม่เกิน 20 ลิงก์ต่อชั่วโมง และ 50 ลิงก์ต่อวัน</li>
          )}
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
        {PUBLIC_WITHOUT_KEYS ? (
          <p>
            ระบบไม่ได้ตรวจว่าเว็บปลายทางอันตรายหรือไม่ โปรดดูที่อยู่เว็บก่อนกรอกข้อมูลทุกครั้ง และแจ้งเราถ้าพบลิงก์อันตราย
          </p>
        ) : (
          <p>
            ระบบตรวจลิงก์ปลายทางตอนสร้างและตอนแก้ไข ถ้ายังตรวจไม่เสร็จ ผู้เข้าชมจะเห็นหน้าเตือนก่อนไปต่อ
            ถ้าพบว่าไม่ปลอดภัย ลิงก์จะถูกระงับและเปิดไม่ได้ การตรวจนี้ไม่ได้รับประกันว่าทุกลิงก์ปลอดภัย
          </p>
        )}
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
          เราให้บริการตามสภาพที่มีอยู่ และไม่รับประกันว่าเว็บจะใช้ได้ตลอดเวลาหรือไม่มีข้อผิดพลาด กฎหมายที่ใช้:{' '}
          <OwnerFact of="law" />
        </p>
        <p>เมื่อข้อกำหนดเปลี่ยน เราจะแก้หน้านี้และเปลี่ยนวันที่มีผลด้านบน</p>
      </Section>

      <Section id="contact" title="ติดต่อเรา">
        <p>
          ติดต่อหรือแจ้งลิงก์อันตราย: <OwnerFact of="contact" />
        </p>
      </Section>
    </LegalPage>
  );
}
