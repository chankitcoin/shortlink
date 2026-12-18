'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { CircleUserRound, LogOut } from 'lucide-react';
import { Logo } from '@/components/logo';
import { ThemeToggle } from '@/components/theme-toggle';
import { NAV_ITEMS, isActive } from '@/components/nav-items';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { useAuth } from '@/lib/auth/auth-provider';
import { cn } from '@/lib/utils';

export function SiteHeader({ variant }: { variant: 'public' | 'app' }) {
  const pathname = usePathname();
  const { user, logout } = useAuth();

  return (
    <header className="sticky top-0 z-40 border-b bg-card">
      {/* First Tab stop: hidden until focused, then shown over the logo. */}
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:top-2 focus:left-4 focus:z-50 focus:inline-flex focus:min-h-11 focus:items-center focus:rounded-md focus:border focus:bg-card focus:px-4 focus:font-medium"
      >
        ข้ามไปที่เนื้อหา
      </a>
      <div className="mx-auto flex max-w-5xl items-center gap-3 px-4 py-2 sm:px-5">
        <Logo href={variant === 'app' ? '/app' : '/'} />
        {variant === 'app' && (
          <nav aria-label="เมนูหลัก" className="ml-4 hidden gap-1 md:flex">
            {NAV_ITEMS.map(({ href, label }) => {
              const active = isActive(pathname, href);
              return (
                <Link
                  key={href}
                  href={href}
                  aria-current={active ? 'page' : undefined}
                  className={cn(
                    'inline-flex min-h-11 items-center rounded-md px-3 text-muted-foreground hover:text-foreground',
                    active &&
                      'font-medium text-foreground underline decoration-accent decoration-2 underline-offset-8',
                  )}
                >
                  {label}
                </Link>
              );
            })}
          </nav>
        )}
        <span className="flex-1" />
        <ThemeToggle />
        {variant === 'public' ? (
          pathname !== '/register' && (
            <Button asChild>
              <Link href="/register">เริ่มใช้งาน</Link>
            </Button>
          )
        ) : (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="secondary" size="icon" aria-label="บัญชีของฉัน">
                <CircleUserRound aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {user && (
                <DropdownMenuLabel>
                  <span className="block font-medium text-foreground">{user.name}</span>
                  <span className="block break-all">{user.email}</span>
                </DropdownMenuLabel>
              )}
              <DropdownMenuSeparator />
              <DropdownMenuItem
                onSelect={async () => {
                  // RequireAuth sends the user to /login once the status is 'signed-out'.
                  await logout().catch(() => undefined);
                }}
              >
                <LogOut aria-hidden="true" />
                ออกจากระบบ
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
    </header>
  );
}
