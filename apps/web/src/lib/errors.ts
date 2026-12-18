import type { ErrorCode } from '@shortlink/shared';

/** Thai text for every API error code in packages/shared/src/errors.ts. */
export const ERROR_MESSAGES_TH: Record<ErrorCode, string> = {
  VALIDATION_ERROR: 'ข้อมูลไม่ถูกต้อง กรุณาตรวจสอบแล้วลองใหม่',
  UNAUTHORIZED: 'กรุณาเข้าสู่ระบบอีกครั้ง',
  FORBIDDEN: 'คุณไม่มีสิทธิ์ทำรายการนี้',
  EMAIL_NOT_VERIFIED: 'กรุณายืนยันอีเมลก่อนใช้งานส่วนนี้',
  INVALID_CREDENTIALS: 'อีเมลหรือรหัสผ่านไม่ถูกต้อง (ล็อกอินผิดครบ 5 ครั้งจะถูกล็อกชั่วคราว 15 นาที)',
  ACCOUNT_LOCKED: 'บัญชีถูกล็อกชั่วคราวเพราะล็อกอินผิดหลายครั้ง กรุณารอ 15 นาทีแล้วลองใหม่',
  CAPTCHA_FAILED: 'ยืนยันว่าไม่ใช่บอทไม่สำเร็จ กรุณาลองใหม่',
  CAPTCHA_REQUIRED: 'มีการล็อกอินผิดหลายครั้ง กรุณายืนยันว่าไม่ใช่บอทแล้วเข้าสู่ระบบอีกครั้ง',
  TOKEN_INVALID: 'ลิงก์ไม่ถูกต้องหรือถูกใช้ไปแล้ว',
  TOKEN_EXPIRED: 'ลิงก์หมดอายุแล้ว กรุณาขอลิงก์ใหม่',
  NOT_FOUND: 'ไม่พบข้อมูลที่ต้องการ',
  LINK_DISABLED: 'ลิงก์นี้ถูกปิดใช้งานหรือหมดอายุแล้ว',
  LINK_BLOCKED: 'ลิงก์นี้ถูกระงับเพราะอาจไม่ปลอดภัย',
  ALIAS_TAKEN: 'ชื่อลิงก์นี้ถูกใช้แล้ว กรุณาเลือกชื่ออื่น',
  ALIAS_RESERVED: 'ชื่อลิงก์นี้สงวนไว้ใช้ในระบบ กรุณาเลือกชื่ออื่น',
  URL_INVALID: 'ลิงก์ไม่ถูกต้อง ต้องขึ้นต้นด้วย http:// หรือ https:// และโดเมนต้องมีอยู่จริง',
  URL_UNSAFE: 'ลิงก์นี้ไม่ปลอดภัย จึงย่อไม่ได้',
  URL_PRIVATE_NETWORK: 'ย่อลิงก์ที่ชี้ไปเครือข่ายภายในไม่ได้',
  URL_SELF_REFERENCE: 'ย่อลิงก์ของ Shortlink เองไม่ได้',
  RATE_LIMITED: 'ทำรายการบ่อยเกินไป กรุณารอสักครู่แล้วลองใหม่',
  SERVICE_UNAVAILABLE: 'ระบบไม่พร้อมใช้งานชั่วคราว กรุณาลองใหม่ภายหลัง',
  INTERNAL_ERROR: 'เกิดข้อผิดพลาดในระบบ กรุณาลองใหม่ภายหลัง',
};

export const NETWORK_ERROR_TH = 'เชื่อมต่อเซิร์ฟเวอร์ไม่ได้ กรุณาตรวจอินเทอร์เน็ตแล้วลองใหม่';

export function errorMessageTh(code: string | undefined): string {
  if (code && code in ERROR_MESSAGES_TH) return ERROR_MESSAGES_TH[code as ErrorCode];
  return ERROR_MESSAGES_TH.INTERNAL_ERROR;
}

const waitTh = (seconds: number) =>
  seconds < 60 ? `${seconds} วินาที` : `${Math.ceil(seconds / 60)} นาที`;

/** RATE_LIMITED with a Retry-After value, e.g. "ลองใหม่ในอีก 12 นาที". */
export function rateLimitedTh(seconds: number): string {
  return `ทำรายการบ่อยเกินไป ลองใหม่ในอีก ${waitTh(seconds)}`;
}

/** ACCOUNT_LOCKED outside login: only `action` is paused, logging in still works. */
export function passwordLockedTh(action: string, seconds = 15 * 60): string {
  return `ใส่รหัสผ่านผิดหลายครั้ง ${action}ได้อีกครั้งในอีก ${waitTh(seconds)}`;
}
