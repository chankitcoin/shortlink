'use client';

import { Turnstile } from '@marsidev/react-turnstile';
import type { CaptchaAction } from '@shortlink/shared';
import { useTheme } from 'next-themes';
import { TURNSTILE_SITE_KEY } from '@/lib/env';

interface CaptchaProps {
  /** The form it protects. The API refuses a token made for another form. */
  action: CaptchaAction;
  onToken: (token: string | null) => void;
  id?: string;
}

/** Cloudflare Turnstile. Dev and tests use Cloudflare's public test sitekey (lib/env.ts). */
export function Captcha({ action, onToken, id }: CaptchaProps) {
  const { resolvedTheme } = useTheme();
  if (!TURNSTILE_SITE_KEY) {
    return (
      <p role="alert" className="text-sm text-destructive">
        ยังไม่ได้ตั้งค่า NEXT_PUBLIC_TURNSTILE_SITE_KEY
      </p>
    );
  }
  return (
    <div className="min-h-[65px]" data-testid="captcha">
      <Turnstile
        id={id}
        siteKey={TURNSTILE_SITE_KEY}
        options={{
          action,
          theme: resolvedTheme === 'dark' ? 'dark' : 'light',
          language: 'th',
          size: 'flexible',
        }}
        onSuccess={(token) => onToken(token)}
        onExpire={() => onToken(null)}
        onError={() => onToken(null)}
      />
    </div>
  );
}
