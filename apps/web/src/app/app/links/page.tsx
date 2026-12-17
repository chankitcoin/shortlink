import type { Metadata } from 'next';
import { Suspense } from 'react';
import { LinksPage } from '@/features/links/links-page';

export const metadata: Metadata = { title: 'ลิงก์ของฉัน' };

export default function Page() {
  return (
    <Suspense>
      <LinksPage />
    </Suspense>
  );
}
