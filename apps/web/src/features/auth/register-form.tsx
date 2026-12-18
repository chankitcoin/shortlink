'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Captcha } from '@/components/captcha';
import { FormField } from '@/components/form-field';
import { PasswordInput } from '@/components/password-input';
import { LEGAL_LINKS } from '@/components/site-footer';
import { PasswordStrength } from '@/components/password-strength';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { authApi } from '@/lib/api/auth';
import { ApiError } from '@/lib/api/client';
import { EMAIL_OFF } from '@/lib/env';
import { PENDING_EMAIL_KEY } from '@/lib/auth/pending-email';
import { useReturnFocus } from '@/lib/use-return-focus';
import { AuthCard } from './auth-card';
import { FormError } from './form-error';
import { registerSchema, type RegisterInput } from './schemas';

export function RegisterForm() {
  const router = useRouter();
  const [captchaToken, setCaptchaToken] = useState<string | null>(null);
  const [captchaKey, setCaptchaKey] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    watch,
    formState: { errors, isSubmitting },
  } = useForm<RegisterInput>({
    resolver: zodResolver(registerSchema),
    defaultValues: { name: '', email: '', password: '' },
  });
  const retryRef = useReturnFocus(error !== null && !isSubmitting);

  const onSubmit = handleSubmit(async (values) => {
    setError(null);
    if (!captchaToken) {
      setError('กรุณายืนยันว่าคุณไม่ใช่บอทก่อนสมัคร');
      return;
    }
    try {
      await authApi.register({ ...values, captchaToken });
      sessionStorage.setItem(PENDING_EMAIL_KEY, values.email);
      router.push('/auth/verify-email');
    } catch (e) {
      setError(e instanceof ApiError ? e.messageTh : 'สมัครสมาชิกไม่สำเร็จ');
      // A Turnstile token is single use: get a fresh one for the next try.
      setCaptchaToken(null);
      setCaptchaKey((k) => k + 1);
    }
  });

  return (
    <AuthCard title="สร้างบัญชี" description="ใช้เวลาไม่ถึงนาที">
      <form method="post" onSubmit={onSubmit} noValidate className="space-y-4">
        <FormField id="name" label="ชื่อ" error={errors.name?.message}>
          <Input autoComplete="name" {...register('name')} />
        </FormField>
        <FormField id="email" label="อีเมล" error={errors.email?.message}>
          <Input type="email" autoComplete="email" inputMode="email" {...register('email')} />
        </FormField>
        <FormField
          id="password"
          label="รหัสผ่าน (อย่างน้อย 10 ตัว)"
          error={errors.password?.message}
          hint={<PasswordStrength password={watch('password')} />}
        >
          <PasswordInput autoComplete="new-password" {...register('password')} />
        </FormField>
        {EMAIL_OFF && (
          <p className="text-sm text-muted-foreground">
            เก็บรหัสผ่านไว้ให้ดี ตอนนี้เว็บยังไม่ส่งอีเมล จึงตั้งรหัสผ่านใหม่เองไม่ได้ถ้าลืม
          </p>
        )}
        <Captcha key={captchaKey} action="register" onToken={setCaptchaToken} />
        <FormError message={error} />
        {/* New tab, so the form is not lost. */}
        <div className="text-sm text-muted-foreground">
          <p>อ่านก่อนสมัคร (เปิดแท็บใหม่)</p>
          <ul className="flex flex-wrap gap-x-4">
            {LEGAL_LINKS.map(({ href, label }) => (
              <li key={href}>
                <a
                  href={href}
                  target="_blank"
                  rel="noopener"
                  className="inline-flex min-h-11 items-center text-accent-text underline underline-offset-4"
                >
                  {label}
                </a>
              </li>
            ))}
          </ul>
        </div>
        <Button ref={retryRef} type="submit" block disabled={isSubmitting}>
          {isSubmitting ? 'กำลังสมัคร…' : 'สมัครสมาชิก'}
        </Button>
      </form>
      <p className="mt-4 text-center text-muted-foreground">
        มีบัญชีแล้ว?{' '}
        <Link
          href="/login"
          className="inline-flex min-h-11 items-center text-accent-text hover:underline"
        >
          เข้าสู่ระบบ
        </Link>
      </p>
    </AuthCard>
  );
}
