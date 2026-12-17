import type { Metadata } from 'next';
import { Suspense } from 'react';
import { ResetForm } from '@/features/auth/reset-form';

export const metadata: Metadata = { title: 'ตั้งรหัสผ่านใหม่' };

export default function Page() {
  // useSearchParams() needs a Suspense boundary for static rendering.
  return (
    <Suspense>
      <ResetForm />
    </Suspense>
  );
}
