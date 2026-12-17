/** Thai labels for stats keys (keys agreed with the analytics API). */
let regionNames: Intl.DisplayNames | null = null;

export function countryLabel(code: string): string {
  if (code === 'ZZ' || !/^[A-Z]{2}$/.test(code)) return 'ไม่ทราบ';
  try {
    regionNames ??= new Intl.DisplayNames(['th'], { type: 'region' });
    return regionNames.of(code) ?? code;
  } catch {
    return code;
  }
}

const DEVICE: Record<string, string> = {
  desktop: 'คอมพิวเตอร์',
  mobile: 'มือถือ',
  tablet: 'แท็บเล็ต',
  bot: 'บอท',
  other: 'อื่น ๆ',
};

export const deviceLabel = (key: string) => DEVICE[key] ?? key;
export const referrerLabel = (key: string) => (key === 'direct' ? 'เข้าตรง (ไม่มีที่มา)' : key);
export const browserLabel = (key: string) => (key === 'Other' ? 'อื่น ๆ' : key);

/** "12.5%" with at most one decimal; 0 when the total is 0. */
export function percent(part: number, total: number): string {
  if (total <= 0) return '0%';
  const value = (part / total) * 100;
  return `${value >= 10 ? Math.round(value) : Math.round(value * 10) / 10}%`;
}
