import { BarChart3, Link2, Settings } from 'lucide-react';

/** Signed-in navigation: header on desktop, bottom tab bar on mobile (3 tabs, design README). */
export const NAV_ITEMS = [
  { href: '/app/links', label: 'ลิงก์', Icon: Link2 },
  { href: '/app', label: 'สถิติ', Icon: BarChart3 },
  { href: '/app/settings', label: 'ตั้งค่า', Icon: Settings },
] as const;

export function isActive(pathname: string, href: string) {
  return href === '/app' ? pathname === '/app' : pathname.startsWith(href);
}
