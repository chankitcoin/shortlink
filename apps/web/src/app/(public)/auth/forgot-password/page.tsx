import type { Metadata } from 'next';
import { Suspense } from 'react';
import { ForgotForm } from '@/features/auth/forgot-form';

export const metadata: Metadata = { title: 'ลืมรหัสผ่าน' };

export default function Page() {
  // useSearchParams() needs a Suspense boundary for static rendering.
  return (
    <Suspense>
      <ForgotForm />
    </Suspense>
  );
}
