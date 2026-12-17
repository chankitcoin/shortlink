import { z } from 'zod';
import { ALIAS_REGEX, MAX_URL_LENGTH, isReservedAlias, normalizeCode } from '@shortlink/shared';

// Same limits as the API (CreateLinkDto/UpdateLinkDto, docs/openapi.yaml). The API checks again.
const originalUrl = z
  .string()
  .trim()
  .min(1, 'กรุณากรอกลิงก์ปลายทาง')
  .max(MAX_URL_LENGTH, `ลิงก์ยาวเกิน ${MAX_URL_LENGTH} ตัวอักษร`)
  .refine((value) => {
    try {
      const url = new URL(value);
      return url.protocol === 'http:' || url.protocol === 'https:';
    } catch {
      return false;
    }
  }, 'ลิงก์ต้องขึ้นต้นด้วย http:// หรือ https://');

const title = z.string().trim().max(200, 'ชื่อต้องไม่เกิน 200 ตัวอักษร');

const alias = z
  .string()
  .trim()
  .transform(normalizeCode)
  .refine((v) => v === '' || ALIAS_REGEX.test(v), {
    message: 'ใช้ a-z, 0-9, - หรือ _ ยาว 3–32 ตัว และห้ามขึ้นต้นหรือลงท้ายด้วย - หรือ _',
  })
  .refine((v) => v === '' || !isReservedAlias(v), {
    message: 'ชื่อนี้สงวนไว้ใช้ในระบบ กรุณาเลือกชื่ออื่น',
  });

export const createLinkSchema = z.object({ originalUrl, alias, title });
export type CreateLinkForm = z.input<typeof createLinkSchema>;
export type CreateLinkValues = z.output<typeof createLinkSchema>;

export const editLinkSchema = z.object({ originalUrl, title });
export type EditLinkForm = z.input<typeof editLinkSchema>;
export type EditLinkValues = z.output<typeof editLinkSchema>;
