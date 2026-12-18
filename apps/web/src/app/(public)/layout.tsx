import { SiteFooter } from '@/components/site-footer';
import { SiteHeader } from '@/components/site-header';

export default function PublicLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <SiteHeader variant="public" />
      <main id="main" className="mx-auto max-w-5xl px-4 py-8 sm:px-5 sm:py-12">
        {children}
      </main>
      <SiteFooter />
    </>
  );
}
