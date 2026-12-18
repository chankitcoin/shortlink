'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { FormField } from '@/components/form-field';
import { PasswordInput } from '@/components/password-input';
import { PasswordStrength } from '@/components/password-strength';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { authApi } from '@/lib/api/auth';
import { ApiError, setAccessToken } from '@/lib/api/client';
import { useReturnFocus } from '@/lib/use-return-focus';
import { AuthCard } from './auth-card';
import { FormError } from './form-error';
import { resetSchema, type ResetInput } from './schemas';

export function ResetForm() {
  const router = useRouter();
  const token = useSearchParams().get('token');
  const [error, setError] = useState<{ message: string; tokenProblem: boolean } | null>(null);
  const {
    register,
    handleSubmit,
    watch,
    formState: { errors, isSubmitting },
  } = useForm<ResetInput>({
    resolver: zodResolver(resetSchema),
    defaultValues: { newPassword: '', confirmPassword: '' },
  });
  const retryRef = useReturnFocus(error !== null && !isSubmitting);

  if (!token) {
    return (
      <AuthCard title="ตั้งรหัสผ่านใหม่">
        <Alert variant="error">ลิงก์ไม่ครบ กรุณาเปิดลิงก์จากอีเมลอีกครั้ง หรือขอลิงก์ใหม่</Alert>
        <Button asChild block className="mt-4">
          <Link href="/auth/forgot-password">ขอลิงก์ใหม่</Link>
        </Button>
      </AuthCard>
    );
  }

  const onSubmit = handleSubmit(async ({ newPassword }) => {
    setError(null);
    try {
      await authApi.resetPassword({ token, newPassword });
      setAccessToken(null); // the API revokes every session
      router.replace('/login?reset=1');
    } catch (e) {
      const apiError = e instanceof ApiError ? e : null;
      setError({
        message: apiError?.messageTh ?? 'ตั้งรหัสผ่านไม่สำเร็จ',
        tokenProblem: apiError?.code === 'TOKEN_EXPIRED' || apiError?.code === 'TOKEN_INVALID',
      });
    }
  });

  return (
    <AuthCard title="ตั้งรหัสผ่านใหม่" description="หลังบันทึก ทุกอุปกรณ์จะถูกออกจากระบบ">
      <form method="post" onSubmit={onSubmit} noValidate className="space-y-4">
        <FormField
          id="newPassword"
          label="รหัสผ่านใหม่ (อย่างน้อย 10 ตัว)"
          error={errors.newPassword?.message}
          hint={<PasswordStrength password={watch('newPassword')} />}
        >
          <PasswordInput autoComplete="new-password" {...register('newPassword')} />
        </FormField>
        <FormField
          id="confirmPassword"
          label="ยืนยันรหัสผ่านใหม่"
          error={errors.confirmPassword?.message}
        >
          <PasswordInput autoComplete="new-password" {...register('confirmPassword')} />
        </FormField>
        <FormError message={error?.message ?? null} />
        {error?.tokenProblem && (
          <Button asChild variant="secondary" block>
            <Link href="/auth/forgot-password">ขอลิงก์ใหม่</Link>
          </Button>
        )}
        <Button ref={retryRef} type="submit" block disabled={isSubmitting}>
          {isSubmitting ? 'กำลังบันทึก…' : 'บันทึกรหัสผ่านใหม่'}
        </Button>
      </form>
    </AuthCard>
  );
}
