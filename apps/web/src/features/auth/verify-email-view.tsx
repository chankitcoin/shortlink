'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { CheckCircle2, Loader2, MailCheck, MailX } from 'lucide-react';
import { Captcha } from '@/components/captcha';
import { FormField } from '@/components/form-field';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { authApi } from '@/lib/api/auth';
import { ApiError } from '@/lib/api/client';
import { PENDING_EMAIL_KEY } from '@/lib/auth/pending-email';
import { AuthCard } from './auth-card';
import { FormError } from './form-error';
import { emailOnlySchema, type EmailOnlyInput } from './schemas';

type State = 'check-inbox' | 'verifying' | 'verified' | 'failed';

/**
 * /auth/verify-email            → "check your inbox" after sign-up, with resend
 * /auth/verify-email?token=...  → confirms the token from the email link
 */
export function VerifyEmailView() {
  const token = useSearchParams().get('token');
  const [state, setState] = useState<State>(token ? 'verifying' : 'check-inbox');
  const [failure, setFailure] = useState<string | null>(null);
  const [pendingEmail, setPendingEmail] = useState('');
  const started = useRef(false);

  useEffect(() => {
    setPendingEmail(sessionStorage.getItem(PENDING_EMAIL_KEY) ?? '');
  }, []);

  useEffect(() => {
    if (!token || started.current) return; // StrictMode runs effects twice; a token is single use
    started.current = true;
    authApi
      .verifyEmail(token)
      .then(() => {
        sessionStorage.removeItem(PENDING_EMAIL_KEY);
        setState('verified');
      })
      .catch((e: unknown) => {
        setFailure(e instanceof ApiError ? e.messageTh : 'ยืนยันอีเมลไม่สำเร็จ');
        setState('failed');
      });
  }, [token]);

  if (state === 'verifying') {
    return (
      <AuthCard title="กำลังยืนยันอีเมล">
        <p role="status" className="flex items-center gap-2 text-muted-foreground">
          <Loader2 className="size-5 animate-spin" aria-hidden="true" /> กรุณารอสักครู่…
        </p>
      </AuthCard>
    );
  }

  if (state === 'verified') {
    return (
      <AuthCard title="ยืนยันอีเมลสำเร็จ">
        <div className="flex flex-col items-center gap-3 text-center">
          <CheckCircle2 className="size-12 text-success" aria-hidden="true" />
          <p>บัญชีของคุณพร้อมใช้งานแล้ว เริ่มสร้างลิงก์ได้เลย</p>
          <Button asChild block>
            <Link href="/app">ไปที่แดชบอร์ด</Link>
          </Button>
        </div>
      </AuthCard>
    );
  }

  return (
    <AuthCard title={state === 'failed' ? 'ยืนยันอีเมลไม่สำเร็จ' : 'ตรวจอีเมลของคุณ'}>
      <div className="flex flex-col items-center gap-3 text-center">
        {state === 'failed' ? (
          <MailX className="size-12 text-destructive" aria-hidden="true" />
        ) : (
          <MailCheck className="size-12 text-accent-text" aria-hidden="true" />
        )}
        {state === 'failed' ? (
          <Alert variant="error" className="w-full text-left">
            {failure}
          </Alert>
        ) : (
          <p>
            เราส่งลิงก์ยืนยันไปที่{' '}
            {pendingEmail ? <strong className="break-all">{pendingEmail}</strong> : 'อีเมลของคุณ'}{' '}
            ลิงก์ใช้ได้ 24 ชั่วโมง
          </p>
        )}
      </div>
      <ResendForm defaultEmail={pendingEmail} />
      <p className="mt-4 text-center">
        <Link
          href="/login"
          className="inline-flex min-h-11 items-center text-accent-text hover:underline"
        >
          ไปหน้าเข้าสู่ระบบ
        </Link>
      </p>
    </AuthCard>
  );
}

function ResendForm({ defaultEmail }: { defaultEmail: string }) {
  const [open, setOpen] = useState(false);
  const [captchaToken, setCaptchaToken] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<EmailOnlyInput>({
    resolver: zodResolver(emailOnlySchema),
    values: { email: defaultEmail },
  });

  if (sent) {
    return (
      <Alert variant="success" className="mt-4">
        ถ้าอีเมลนี้มีบัญชีที่ยังไม่ยืนยัน เราได้ส่งลิงก์ใหม่ไปแล้ว
      </Alert>
    );
  }

  if (!open) {
    return (
      <Button variant="secondary" block className="mt-4" onClick={() => setOpen(true)}>
        ส่งอีเมลอีกครั้ง
      </Button>
    );
  }

  const onSubmit = handleSubmit(async ({ email }) => {
    setError(null);
    if (!captchaToken) {
      setError('กรุณายืนยันว่าคุณไม่ใช่บอทก่อนส่ง');
      return;
    }
    try {
      await authApi.resendVerification({ email, captchaToken });
      setSent(true);
    } catch (e) {
      setError(e instanceof ApiError ? e.messageTh : 'ส่งอีเมลไม่สำเร็จ');
    }
  });

  return (
    <form method="post" onSubmit={onSubmit} noValidate className="mt-4 space-y-4">
      <FormField id="resend-email" label="อีเมล" error={errors.email?.message}>
        <Input type="email" autoComplete="email" inputMode="email" {...register('email')} />
      </FormField>
      <Captcha onToken={setCaptchaToken} />
      <FormError message={error} />
      <Button type="submit" block disabled={isSubmitting}>
        {isSubmitting ? 'กำลังส่ง…' : 'ส่งลิงก์ยืนยันใหม่'}
      </Button>
    </form>
  );
}
