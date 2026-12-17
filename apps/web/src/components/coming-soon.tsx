import { Construction } from 'lucide-react';
import { Card } from '@/components/ui/card';

export function ComingSoon({ title, text }: { title: string; text: string }) {
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-semibold">{title}</h1>
      <Card className="flex items-center gap-3">
        <Construction className="size-6 shrink-0 text-accent-text" aria-hidden="true" />
        <p className="text-muted-foreground">{text}</p>
      </Card>
    </div>
  );
}
