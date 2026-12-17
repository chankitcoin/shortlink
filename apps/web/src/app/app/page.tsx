import type { Metadata } from 'next';
import { ComingSoon } from '@/components/coming-soon';

export const metadata: Metadata = { title: 'สถิติ' };

export default function DashboardPage() {
  return <ComingSoon title="Dashboard" text="ภาพรวมคลิกและกราฟรายวันจะมาในระยะ 3" />;
}
