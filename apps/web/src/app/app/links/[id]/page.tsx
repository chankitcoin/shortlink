import type { Metadata } from 'next';
import { Suspense } from 'react';
import { LinkDetail } from '@/features/links/link-detail';

export const metadata: Metadata = { title: 'รายละเอียดลิงก์' };

export default function LinkDetailPage() {
  return (
    <Suspense>
      <LinkDetail />
    </Suspense>
  );
}
