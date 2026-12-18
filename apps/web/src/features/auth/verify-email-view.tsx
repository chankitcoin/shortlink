'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { CheckCircle2, MailCheck, MailX } from 'lucide-react';
import { Captcha } from '@/components/captcha';
import { FormField } from '@/components/form-field';
import { PasswordInput } from '@/components/password-input';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { authApi } from '@/lib/api/auth';
import { ApiError } from '@/lib/api/client';
import { EMAIL_OFF } from '@/lib/env';
import { PENDING_EMAIL_KEY } from '@/lib/auth/pending-email';
import { passwordLockedTh } from '@/lib/errors';
import { useReturnFocus } from '@/lib/use-return-focus';
import { AuthCard } from './auth-card';
import { FormError } from './form-error';
import { emailOnlySchema, verifySchema, type EmailOnlyInput, type VerifyInput } from './schemas';

type State = 'check-inbox' | 'confirm' | 'verified' | 'failed';

/**
 * /auth/verify-email            → "check your inbox" after sign-up, with resend
 * /auth/verify-email?token=...  → asks for the sign-up password, then confirms the mailed token
 */
export function VerifyEmailView() {
  const token = useSearchParams().get('token');
  const [state, setState] = useState<State>(token ? 'confirm' : 'check-inbox');
  const [failure, setFailure] = useState<string | null>(null);
  const [pendingEmail, setPendingEmail] = useState('');
  // A refused link removes the form that had the focus: go on to the next step.
  const resendRef = useReturnFocus(state === 'failed');

  useEffect(() => {
    setPendingEmail(sessionStorage.getItem(PENDING_EMAIL_KEY) ?? '');
  }, []);

  if (state === 'confirm' && token) {
    return (
      <ConfirmForm
        token={token}
        onVerified={() => {
          sessionStorage.removeItem(PENDING_EMAIL_KEY);
          setState('verified');
        }}
        onLinkRefused={(message) => {
          setFailure(message);
          setState('failed');
        }}
      />
    );
  }

  if (EMAIL_OFF && state === 'check-inbox') {
    return (
      <AuthCard title="รับข้อมูลสมัครแล้ว">
        <div className="flex flex-col items-center gap-3 text-center">
          <CheckCircle2 className="size-12 text-success" aria-hidden="true" />
          {/* Same words for a new and an existing address (no account enumeration). */}
          <p>เข้าสู่ระบบด้วยอีเมลและรหัสผ่านที่ตั้งไว้ได้เลย ถ้าเคยมีบัญชีอยู่แล้ว ให้ใช้รหัสผ่านเดิม</p>
          <Button asChild block>
            <Link href="/login">ไปหน้าเข้าสู่ระบบ</Link>
          </Button>
        </div>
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
      <ResendForm defaultEmail={pendingEmail} openRef={resendRef} />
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

/**
 * The link alone proves who reads the mailbox, not who chose the password: somebody else may have
 * signed up with this address. Both together prove it is the same person.
 */
function ConfirmForm({
  token,
  onVerified,
  onLinkRefused,
}: {
  token: string;
  onVerified: () => void;
  onLinkRefused: (message: string) => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    setError: setFieldError,
    formState: { errors, isSubmitting },
  } = useForm<VerifyInput>({
    resolver: zodResolver(verifySchema),
    defaultValues: { password: '' },
  });
  const retryRef = useReturnFocus(error !== null && !isSubmitting);

  const onSubmit = handleSubmit(async ({ password }) => {
    setError(null);
    try {
      await authApi.verifyEmail({ token, password });
      onVerified();
    } catch (e) {
      const code = e instanceof ApiError ? e.code : undefined;
      const message = e instanceof ApiError ? e.messageTh : 'ยืนยันอีเมลไม่สำเร็จ';
      if (code === 'TOKEN_INVALID' || code === 'TOKEN_EXPIRED') {
        onLinkRefused(message);
      } else if (code === 'INVALID_CREDENTIALS') {
        setFieldError('password', { message: 'รหัสผ่านไม่ตรงกับที่ตั้งตอนสมัคร' }, { shouldFocus: true });
      } else if (e instanceof ApiError && code === 'ACCOUNT_LOCKED') {
        setError(passwordLockedTh('ยืนยันอีเมล', e.retryAfter));
      } else {
        setError(message);
      }
    }
  });

  return (
    <AuthCard title="ยืนยันอีเมลของคุณ" description="ใส่รหัสผ่านที่ตั้งตอนสมัครเพื่อยืนยันว่าเป็นคุณ">
      <form method="post" onSubmit={onSubmit} noValidate className="space-y-4">
        <FormField id="password" label="รหัสผ่านที่ตั้งตอนสมัคร" error={errors.password?.message}>
          <PasswordInput autoComplete="current-password" {...register('password')} />
        </FormField>
        <FormError message={error} />
        <Button ref={retryRef} type="submit" block disabled={isSubmitting}>
          {isSubmitting ? 'กำลังยืนยัน…' : 'ยืนยันอีเมล'}
        </Button>
      </form>
      <p className="mt-4 text-center text-muted-foreground">
        จำรหัสผ่านไม่ได้ หรือไม่ได้เป็นคนสมัคร?{' '}
        <Link
          href="/auth/forgot-password"
          className="inline-flex min-h-11 items-center text-accent-text hover:underline"
        >
          ตั้งรหัสผ่านใหม่
        </Link>
      </p>
    </AuthCard>
  );
}

function ResendForm({
  defaultEmail,
  openRef,
}: {
  defaultEmail: string;
  openRef: React.Ref<HTMLButtonElement>;
}) {
  const [open, setOpen] = useState(false);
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
    values: { email: defaultEmail },
  });
  const retryRef = useReturnFocus(error !== null && !isSubmitting);

  if (sent) {
    return (
      <Alert variant="success" className="mt-4">
        ถ้าอีเมลนี้มีบัญชีที่ยังไม่ยืนยัน เราได้ส่งลิงก์ใหม่ไปแล้ว
      </Alert>
    );
  }

  if (!open) {
    return (
      <Button
        ref={openRef}
        variant="secondary"
        block
        className="mt-4"
        onClick={() => setOpen(true)}
      >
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
      // A Turnstile token is single use: get a fresh one for the next try.
      setCaptchaToken(null);
      setCaptchaKey((k) => k + 1);
    }
  });

  return (
    <form method="post" onSubmit={onSubmit} noValidate className="mt-4 space-y-4">
      <FormField id="resend-email" label="อีเมล" error={errors.email?.message}>
        <Input type="email" autoComplete="email" inputMode="email" {...register('email')} />
      </FormField>
      <Captcha key={captchaKey} action="resend-verification" onToken={setCaptchaToken} />
      <FormError message={error} />
      <Button ref={retryRef} type="submit" block disabled={isSubmitting}>
        {isSubmitting ? 'กำลังส่ง…' : 'ส่งลิงก์ยืนยันใหม่'}
      </Button>
    </form>
  );
}
