import type { Metadata } from 'next';
import { ComingSoon } from '@/components/coming-soon';

export const metadata: Metadata = { title: 'ตั้งค่า' };

export default function SettingsPage() {
  return <ComingSoon title="ตั้งค่า" text="ข้อมูลบัญชีและการลบบัญชีจะมาในระยะถัดไป" />;
}
