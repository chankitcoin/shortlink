import Link from 'next/link';
import { Button } from '@/components/ui/button';

export default function NotFound() {
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col items-center justify-center gap-4 px-4 text-center">
      <p className="text-5xl font-semibold text-accent-text">404</p>
      <h1 className="text-xl font-semibold">ไม่พบหน้าที่ต้องการ</h1>
      <Button asChild>
        <Link href="/">กลับหน้าแรก</Link>
      </Button>
    </main>
  );
}
