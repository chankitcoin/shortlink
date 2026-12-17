import type { MailMessage } from './mail.service';

/**
 * Links are always built from APP_URL, never from the request Host header (test plan API-PW-07).
 * Web routes /auth/verify-email, /auth/reset-password, /auth/forgot-password (frontend routes,
 * ไผ่'s decision; "auth" is a reserved alias so it can never be a short code).
 */
export function verifyEmailMail(appUrl: string, to: string, token: string): MailMessage {
  const link = `${appUrl}/auth/verify-email?token=${encodeURIComponent(token)}`;
  return {
    kind: 'verify-email',
    to,
    subject: 'ยืนยันอีเมลของคุณ (Shortlink)',
    text: `กดลิงก์นี้เพื่อยืนยันอีเมล ลิงก์ใช้ได้ 24 ชั่วโมง:\n${link}\n\nถ้าคุณไม่ได้สมัคร ไม่ต้องทำอะไร`,
  };
}

export function passwordResetMail(appUrl: string, to: string, token: string): MailMessage {
  const link = `${appUrl}/auth/reset-password?token=${encodeURIComponent(token)}`;
  return {
    kind: 'password-reset',
    to,
    subject: 'ตั้งรหัสผ่านใหม่ (Shortlink)',
    text: `กดลิงก์นี้เพื่อตั้งรหัสผ่านใหม่ ลิงก์ใช้ได้ 1 ชั่วโมงและใช้ได้ครั้งเดียว:\n${link}\n\nถ้าคุณไม่ได้ขอ ไม่ต้องทำอะไร รหัสผ่านเดิมยังใช้ได้`,
  };
}

export function duplicateSignupMail(appUrl: string, to: string): MailMessage {
  return {
    kind: 'duplicate-signup',
    to,
    subject: 'มีคนพยายามสมัครด้วยอีเมลของคุณ (Shortlink)',
    text: `มีการสมัครบัญชีใหม่ด้วยอีเมลนี้ แต่อีเมลนี้มีบัญชีอยู่แล้ว\nถ้าเป็นคุณและลืมรหัสผ่าน ตั้งรหัสใหม่ได้ที่ ${appUrl}/auth/forgot-password\nถ้าไม่ใช่คุณ ไม่ต้องทำอะไร`,
  };
}
