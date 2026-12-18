'use client';

import { Turnstile } from '@marsidev/react-turnstile';
import type { CaptchaAction } from '@shortlink/shared';
import { useTheme } from 'next-themes';
import { useEffect } from 'react';
import { LOCAL_ONLY_MODE, PUBLIC_WITHOUT_KEYS, TURNSTILE_SITE_KEY } from '@/lib/env';

interface CaptchaProps {
  /** The form it protects. The API refuses a token made for another form. */
  action: CaptchaAction;
  onToken: (token: string | null) => void;
  id?: string;
}

/** Local-only mode or PUBLIC_WITHOUT_KEYS: no widget, and the API accepts any token. */
function CaptchaOff({ onToken }: Pick<CaptchaProps, 'onToken'>) {
  // Once per mount, like a solved widget: some forms send as soon as they get the token.
  useEffect(() => onToken('captcha-off'), []);
  if (!LOCAL_ONLY_MODE) return null;
  return (
    <p className="text-sm text-muted-foreground" data-testid="captcha-off">
      โหมดใช้ในเครื่อง: ปิดการตรวจ CAPTCHA อยู่
    </p>
  );
}

/** Cloudflare Turnstile. Dev and tests use Cloudflare's public test sitekey (lib/env.ts). */
export function Captcha({ action, onToken, id }: CaptchaProps) {
  const { resolvedTheme } = useTheme();
  if (LOCAL_ONLY_MODE || PUBLIC_WITHOUT_KEYS) return <CaptchaOff onToken={onToken} />;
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
