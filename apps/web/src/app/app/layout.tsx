import { BottomNav } from '@/components/bottom-nav';
import { RequireAuth } from '@/components/require-auth';
import { SiteFooter } from '@/components/site-footer';
import { SiteHeader } from '@/components/site-header';
import { VerifyBanner } from '@/components/verify-banner';

export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <RequireAuth>
      <SiteHeader variant="app" />
      <VerifyBanner />
      <main
        id="main"
        tabIndex={-1}
        className="mx-auto max-w-5xl scroll-mt-20 px-4 pt-6 pb-10 outline-none sm:px-5"
      >
        {children}
      </main>
      {/* Room for the fixed bottom tabs on phones. */}
      <SiteFooter className="pb-[calc(3.5rem+env(safe-area-inset-bottom))] md:pb-0" />
      <BottomNav />
    </RequireAuth>
  );
}
