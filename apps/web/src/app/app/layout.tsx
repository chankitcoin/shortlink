import { BottomNav } from '@/components/bottom-nav';
import { RequireAuth } from '@/components/require-auth';
import { SiteHeader } from '@/components/site-header';
import { VerifyBanner } from '@/components/verify-banner';

export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <RequireAuth>
      <SiteHeader variant="app" />
      <VerifyBanner />
      <main
        id="main"
        className="mx-auto max-w-5xl px-4 pt-6 pb-[calc(6rem+env(safe-area-inset-bottom))] sm:px-5 md:pb-10"
      >
        {children}
      </main>
      <BottomNav />
    </RequireAuth>
  );
}
