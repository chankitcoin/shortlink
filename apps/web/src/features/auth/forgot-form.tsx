'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Captcha } from '@/components/captcha';
import { FormField } from '@/components/form-field';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { authApi } from '@/lib/api/auth';
import { ApiError } from '@/lib/api/client';
import { EMAIL_OFF } from '@/lib/env';
import { useReturnFocus } from '@/lib/use-return-focus';
import { AuthCard } from './auth-card';
import { FormError } from './form-error';
import { emailOnlySchema, type EmailOnlyInput } from './schemas';

export function ForgotForm() {
  const [captchaToken, setCaptchaToken] = useState<string | null>(null);
  const [captchaKey, setCaptchaKey] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<EmailOnlyInput>({
    resolver: zodResolver(emailOnlySchema),
    defaultValues: { email: '' },
  });
  const retryRef = useReturnFocus(error !== null && !isSubmitting);

  const onSubmit = handleSubmit(async ({ email }) => {
    setError(null);
    if (!captchaToken) {
      setError('กรุณายืนยันว่าคุณไม่ใช่บอทก่อนส่ง');
      return;
    }
    try {
      await authApi.forgotPassword({ email, captchaToken });
      setSent(true);
    } catch (e) {
      setError(e instanceof ApiError ? e.messageTh : 'ส่งคำขอไม่สำเร็จ');
      setCaptchaToken(null);
      setCaptchaKey((k) => k + 1);
    }
  });

  if (EMAIL_OFF) {
    return (
      <AuthCard title="ลืมรหัสผ่าน">
        <Alert variant="warning">
          ตอนนี้เว็บยังไม่ส่งอีเมล จึงตั้งรหัสผ่านใหม่เองไม่ได้ ดูช่องทางติดต่อได้ที่{' '}
          <Link href="/terms" className="underline underline-offset-4">
            ข้อกำหนดการใช้งาน
          </Link>
        </Alert>
        <p className="mt-4 text-center">
          <Link
            href="/login"
            className="inline-flex min-h-11 items-center text-accent-text hover:underline"
          >
            กลับไปหน้าเข้าสู่ระบบ
          </Link>
        </p>
      </AuthCard>
    );
  }

  return (
    <AuthCard title="ลืมรหัสผ่าน" description="กรอกอีเมลที่ใช้สมัคร เราจะส่งลิงก์ตั้งรหัสผ่านใหม่ให้">
      {sent ? (
        // Same answer whether or not the account exists (no account enumeration).
        <Alert variant="success">ถ้ามีบัญชีที่ใช้อีเมลนี้ เราได้ส่งลิงก์ตั้งรหัสผ่านใหม่ไปแล้ว ลิงก์ใช้ได้ 1 ชั่วโมง</Alert>
      ) : (
        <form method="post" onSubmit={onSubmit} noValidate className="space-y-4">
          <FormField id="email" label="อีเมล" error={errors.email?.message}>
            <Input type="email" autoComplete="email" inputMode="email" {...register('email')} />
          </FormField>
          <Captcha key={captchaKey} action="forgot-password" onToken={setCaptchaToken} />
          <FormError message={error} />
          <Button ref={retryRef} type="submit" block disabled={isSubmitting}>
            {isSubmitting ? 'กำลังส่ง…' : 'ส่งลิงก์ตั้งรหัสผ่านใหม่'}
          </Button>
        </form>
      )}
      <p className="mt-4 text-center">
        <Link
          href="/login"
          className="inline-flex min-h-11 items-center text-accent-text hover:underline"
        >
          กลับไปหน้าเข้าสู่ระบบ
        </Link>
      </p>
    </AuthCard>
  );
}
