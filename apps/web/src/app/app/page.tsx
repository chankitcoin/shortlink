import type { Metadata } from 'next';
import { Suspense } from 'react';
import { Dashboard } from '@/features/stats/dashboard';

export const metadata: Metadata = { title: 'สถิติ' };

export default function DashboardPage() {
  return (
    <Suspense>
      <Dashboard />
    </Suspense>
  );
}
