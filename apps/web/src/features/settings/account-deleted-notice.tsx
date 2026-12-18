'use client';

import { useEffect, useRef } from 'react';
import { Alert } from '@/components/ui/alert';
import { useAuth } from '@/lib/auth/auth-provider';

/** Landing-page confirmation right after the account was deleted (gone after a reload). */
export function AccountDeletedNotice() {
  const { status } = useAuth();
  const ref = useRef<HTMLDivElement>(null);
  const show = status === 'deleted';

  // The page changed under the user: move focus here so it is announced and scrolled into view.
  useEffect(() => {
    if (show) ref.current?.focus();
  }, [show]);

  if (!show) return null;
  return (
    <Alert ref={ref} tabIndex={-1} variant="success" data-testid="account-deleted">
      ลบบัญชีแล้ว ลิงก์และสถิติทั้งหมดของคุณถูกลบถาวร
    </Alert>
  );
}
