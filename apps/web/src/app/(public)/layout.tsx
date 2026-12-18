import { SiteFooter } from '@/components/site-footer';
import { SiteHeader } from '@/components/site-header';

export default function PublicLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <SiteHeader variant="public" />
      <main
        id="main"
        tabIndex={-1}
        className="mx-auto max-w-5xl scroll-mt-20 px-4 py-8 outline-none sm:px-5 sm:py-12"
      >
        {children}
      </main>
      <SiteFooter />
    </>
  );
}
