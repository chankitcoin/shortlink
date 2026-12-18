import Link from 'next/link';
import { cn } from '@/lib/utils';

export const LEGAL_LINKS = [
  { href: '/privacy', label: 'นโยบายความเป็นส่วนตัว' },
  { href: '/terms', label: 'ข้อกำหนดการใช้งาน' },
] as const;

export function SiteFooter({ className }: { className?: string }) {
  return (
    <footer className={cn('border-t', className)}>
      <nav
        aria-label="ข้อมูลทางกฎหมาย"
        className="mx-auto flex max-w-5xl flex-wrap gap-x-6 px-4 py-2 sm:px-5"
      >
        {LEGAL_LINKS.map(({ href, label }) => (
          <Link
            key={href}
            href={href}
            className="inline-flex min-h-11 items-center text-sm text-muted-foreground hover:text-foreground hover:underline"
          >
            {label}
          </Link>
        ))}
      </nav>
    </footer>
  );
}
