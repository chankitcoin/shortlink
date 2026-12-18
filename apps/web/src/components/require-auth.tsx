'use client';

import { useEffect } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { Loader2 } from 'lucide-react';
import { useAuth } from '@/lib/auth/auth-provider';

/**
 * Client-side guard for /app/*. The refresh cookie is scoped to /api/v1/auth, so only the
 * browser can restore the session (POST /auth/refresh); the API still checks every request.
 */
export function RequireAuth({ children }: { children: React.ReactNode }) {
  const { status, ensureSession } = useAuth();
  const router = useRouter();
  const pathname = usePathname();

  useEffect(() => {
    if (status === 'idle') void ensureSession();
  }, [status, ensureSession]);

  useEffect(() => {
    if (status === 'anonymous') router.replace(`/login?next=${encodeURIComponent(pathname)}`);
    else if (status === 'signed-out') router.replace('/login');
    else if (status === 'deleted') router.replace('/');
  }, [status, router, pathname]);

  if (status !== 'authenticated') {
    return (
      <div
        role="status"
        className="flex min-h-dvh items-center justify-center gap-2 text-muted-foreground"
      >
        <Loader2 className="size-5 animate-spin" aria-hidden="true" />
        กำลังตรวจสอบการเข้าสู่ระบบ…
      </div>
    );
  }
  return children;
}
