import { z } from 'zod';

// Limits from docs/openapi.yaml (register/reset: password 10–128, name 1–100, email ≤ 254).
const email = z
  .string()
  .trim()
  .min(1, 'กรุณากรอกอีเมล')
  .max(254, 'อีเมลยาวเกินไป')
  .pipe(z.email('รูปแบบอีเมลไม่ถูกต้อง'));

const newPassword = z
  .string()
  .min(10, 'รหัสผ่านต้องมีอย่างน้อย 10 ตัวอักษร')
  .max(128, 'รหัสผ่านต้องไม่เกิน 128 ตัวอักษร');

export const loginSchema = z.object({
  email,
  password: z.string().min(1, 'กรุณากรอกรหัสผ่าน'),
});

/** Opening the mailed link: the password chosen at sign-up, so no strength rules here. */
export const verifySchema = z.object({ password: z.string().min(1, 'กรุณากรอกรหัสผ่าน') });

export const registerSchema = z.object({
  name: z.string().trim().min(1, 'กรุณากรอกชื่อ').max(100, 'ชื่อต้องไม่เกิน 100 ตัวอักษร'),
  email,
  password: newPassword,
});

export const emailOnlySchema = z.object({ email });

export const resetSchema = z
  .object({ newPassword, confirmPassword: z.string().min(1, 'กรุณายืนยันรหัสผ่าน') })
  .refine((v) => v.newPassword === v.confirmPassword, {
    message: 'รหัสผ่านทั้งสองช่องไม่ตรงกัน',
    path: ['confirmPassword'],
  });

export type LoginInput = z.infer<typeof loginSchema>;
export type VerifyInput = z.infer<typeof verifySchema>;
export type RegisterInput = z.infer<typeof registerSchema>;
export type EmailOnlyInput = z.infer<typeof emailOnlySchema>;
export type ResetInput = z.infer<typeof resetSchema>;
