'use client';

import { useState } from 'react';
import { MailWarning } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Captcha } from '@/components/captcha';
import { authApi } from '@/lib/api/auth';
import { ApiError } from '@/lib/api/client';
import { EMAIL_OFF } from '@/lib/env';
import { useAuth } from '@/lib/auth/auth-provider';
import { useReturnFocus } from '@/lib/use-return-focus';

/** Shown to signed-in users whose email is not verified yet (ARCHITECTURE §9.2). */
export function VerifyBanner() {
  const { user } = useAuth();
  const [step, setStep] = useState<'idle' | 'captcha' | 'sending' | 'sent'>('idle');
  const [error, setError] = useState<string | null>(null);
  const retryRef = useReturnFocus(error !== null);

  if (EMAIL_OFF || !user || user.emailVerified) return null;

  const send = async (captchaToken: string | null) => {
    if (!captchaToken) return;
    setStep('sending');
    try {
      await authApi.resendVerification({ email: user.email, captchaToken });
      setStep('sent');
    } catch (e) {
      setError(e instanceof ApiError ? e.messageTh : 'ส่งอีเมลไม่สำเร็จ');
      // Not back to 'captcha': it usually solves itself, so a failing API would get request after request.
      setStep('idle');
    }
  };

  return (
    <section
      aria-label="ยืนยันอีเมล"
      className="border-b border-warning/60 bg-secondary"
      data-testid="verify-banner"
    >
      <div className="mx-auto flex max-w-5xl flex-wrap items-center gap-3 px-4 py-3 sm:px-5">
        <MailWarning className="size-5 shrink-0 text-warning" aria-hidden="true" />
        <p className="min-w-0 flex-1 basis-[calc(100%-2rem)] text-sm sm:basis-0">
          <strong className="font-semibold">ยังไม่ได้ยืนยันอีเมล</strong> ยืนยันที่{' '}
          <span className="break-words [overflow-wrap:anywhere]">{user.email}</span> เพื่อเริ่มสร้างลิงก์
        </p>
        {step === 'idle' && (
          <Button
            ref={retryRef}
            variant="secondary"
            size="sm"
            className="w-full sm:w-auto"
            aria-describedby={error ? 'verify-banner-error' : undefined}
            onClick={() => {
              setError(null);
              setStep('captcha');
            }}
          >
            {error ? 'ลองส่งอีกครั้ง' : 'ส่งอีเมลยืนยันอีกครั้ง'}
          </Button>
        )}
        {step === 'sending' && <p className="text-sm text-muted-foreground">กำลังส่ง…</p>}
        {step === 'sent' && (
          <p role="status" className="text-sm font-medium text-success">
            ส่งแล้ว ตรวจกล่องอีเมลของคุณ
          </p>
        )}
        {step === 'captcha' && (
          <div className="w-full">
            <Captcha action="resend-verification" onToken={send} />
          </div>
        )}
        {error && (
          <p id="verify-banner-error" role="alert" className="w-full text-sm text-destructive">
            {error}
          </p>
        )}
      </div>
    </section>
  );
}
