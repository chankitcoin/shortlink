'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Captcha } from '@/components/captcha';
import { FormField } from '@/components/form-field';
import { PasswordInput } from '@/components/password-input';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ApiError } from '@/lib/api/client';
import { useAuth } from '@/lib/auth/auth-provider';
import { safeNextPath } from '@/lib/safe-next';
import { useReturnFocus } from '@/lib/use-return-focus';
import { AuthCard } from './auth-card';
import { FormError } from './form-error';
import { loginSchema, type LoginInput } from './schemas';

export function LoginForm() {
  const router = useRouter();
  const params = useSearchParams();
  const { login } = useAuth();
  const [error, setError] = useState<string | null>(null);
  // Shown once the API asks for it (too many failed logins for this email), then kept.
  const [needCaptcha, setNeedCaptcha] = useState(false);
  const [captchaToken, setCaptchaToken] = useState<string | null>(null);
  const [captchaKey, setCaptchaKey] = useState(0);
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<LoginInput>({
    resolver: zodResolver(loginSchema),
    defaultValues: { email: '', password: '' },
  });
  const retryRef = useReturnFocus(error !== null && !isSubmitting);

  const onSubmit = handleSubmit(async ({ email, password }) => {
    setError(null);
    if (needCaptcha && !captchaToken) {
      setError('กรุณายืนยันว่าคุณไม่ใช่บอทก่อนเข้าสู่ระบบ');
      return;
    }
    try {
      await login(email, password, captchaToken ?? undefined);
      router.replace(safeNextPath(params.get('next')));
    } catch (e) {
      setError(e instanceof ApiError ? e.messageTh : 'เข้าสู่ระบบไม่สำเร็จ');
      if (e instanceof ApiError && e.code === 'CAPTCHA_REQUIRED') setNeedCaptcha(true);
      // A Turnstile token is single use: get a fresh one for the next try.
      setCaptchaToken(null);
      setCaptchaKey((k) => k + 1);
    }
  });

  return (
    <AuthCard title="เข้าสู่ระบบ">
      {params.get('reset') === '1' && (
        <p role="status" className="mb-4 text-sm text-success">
          ตั้งรหัสผ่านใหม่แล้ว กรุณาเข้าสู่ระบบด้วยรหัสผ่านใหม่
        </p>
      )}
      <form method="post" onSubmit={onSubmit} noValidate className="space-y-4">
        <FormField id="email" label="อีเมล" error={errors.email?.message}>
          <Input type="email" autoComplete="email" inputMode="email" {...register('email')} />
        </FormField>
        <FormField id="password" label="รหัสผ่าน" error={errors.password?.message}>
          <PasswordInput autoComplete="current-password" {...register('password')} />
        </FormField>
        {needCaptcha && <Captcha key={captchaKey} action="login" onToken={setCaptchaToken} />}
        <FormError message={error} />
        <Button ref={retryRef} type="submit" block disabled={isSubmitting}>
          {isSubmitting ? 'กำลังเข้าสู่ระบบ…' : 'เข้าสู่ระบบ'}
        </Button>
      </form>
      <div className="mt-4 flex flex-col items-center gap-1 text-center">
        <Link
          href="/auth/forgot-password"
          className="inline-flex min-h-11 items-center text-accent-text hover:underline"
        >
          ลืมรหัสผ่าน?
        </Link>
        <p className="text-muted-foreground">
          ยังไม่มีบัญชี?{' '}
          <Link
            href="/register"
            className="inline-flex min-h-11 items-center text-accent-text hover:underline"
          >
            สมัครสมาชิก
          </Link>
        </p>
      </div>
    </AuthCard>
  );
}
