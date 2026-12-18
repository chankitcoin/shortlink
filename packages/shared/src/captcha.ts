/**
 * Turnstile `action` of each form. The web widget sets it and the API checks it, so a token solved
 * on one form is worth nothing on another. Cloudflare allows letters, digits, `_` and `-` (max 32).
 */
export const CAPTCHA_ACTIONS = [
  'register',
  'resend-verification',
  'forgot-password',
  'login',
] as const;

export type CaptchaAction = (typeof CAPTCHA_ACTIONS)[number];
