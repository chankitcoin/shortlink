import Link from 'next/link';
import { Link2 } from 'lucide-react';

/** "Shortlink" is a placeholder name (docs/design/README.md). */
export function Logo({ href = '/' }: { href?: string }) {
  return (
    <Link
      href={href}
      className="inline-flex min-h-11 items-center gap-2 rounded-md text-lg font-semibold text-primary"
    >
      <Link2 className="size-5" aria-hidden="true" />
      Shortlink
    </Link>
  );
}
