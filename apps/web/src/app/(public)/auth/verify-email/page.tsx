import type { Metadata } from 'next';
import { Suspense } from 'react';
import { VerifyEmailView } from '@/features/auth/verify-email-view';

export const metadata: Metadata = { title: 'ยืนยันอีเมล' };

export default function Page() {
  // useSearchParams() needs a Suspense boundary for static rendering.
  return (
    <Suspense>
      <VerifyEmailView />
    </Suspense>
  );
}
