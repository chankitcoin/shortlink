import Link from 'next/link';
import { BarChart3, QrCode, ShieldCheck } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { AccountDeletedNotice } from '@/features/settings/account-deleted-notice';

const features = [
  { Icon: BarChart3, title: 'ดูสถิติคลิก', text: 'รายวัน แยกตามประเทศ อุปกรณ์ และแหล่งที่มา' },
  { Icon: QrCode, title: 'QR Code', text: 'สร้างและดาวน์โหลด QR ของทุกลิงก์' },
  { Icon: ShieldCheck, title: 'ปลอดภัย', text: 'ตรวจลิงก์อันตรายก่อนย่อทุกครั้ง' },
];

export default function LandingPage() {
  return (
    <div className="space-y-10">
      <AccountDeletedNotice />
      <section className="space-y-4 text-center">
        <h1 className="text-3xl leading-snug font-semibold text-balance sm:text-4xl">
          ย่อลิงก์ให้สั้น <span className="text-accent-text">ติดตามได้ทุกคลิก</span>
        </h1>
        <p className="mx-auto max-w-xl text-muted-foreground">
          สร้างลิงก์สั้น ตั้งชื่อเอง ดูสถิติ และแชร์ด้วย QR Code
        </p>
        <div className="flex flex-wrap justify-center gap-3">
          <Button asChild>
            <Link href="/register">เริ่มใช้งานฟรี</Link>
          </Button>
          <Button asChild variant="secondary">
            <Link href="/login">เข้าสู่ระบบ</Link>
          </Button>
        </div>
      </section>
      <section aria-label="ฟีเจอร์" className="grid gap-4 sm:grid-cols-3">
        {features.map(({ Icon, title, text }) => (
          <Card key={title}>
            <Icon className="size-6 text-accent-text" aria-hidden="true" />
            <h2 className="mt-2 font-semibold">{title}</h2>
            <p className="text-muted-foreground">{text}</p>
          </Card>
        ))}
      </section>
    </div>
  );
}
