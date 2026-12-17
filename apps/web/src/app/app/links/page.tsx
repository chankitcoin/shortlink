import type { Metadata } from 'next';
import { ComingSoon } from '@/components/coming-soon';

export const metadata: Metadata = { title: 'ลิงก์ของฉัน' };

export default function LinksPage() {
  return <ComingSoon title="ลิงก์ของฉัน" text="รายการลิงก์ การค้นหา และ QR Code จะมาในระยะ 3" />;
}
