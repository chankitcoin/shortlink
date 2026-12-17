import { ArrowDown, ArrowUp, Minus } from 'lucide-react';
import { cn } from '@/lib/utils';

/** "▲ 12% จากช่วงก่อน": arrow + word + number, so the change never depends on colour. */
export function Delta({
  current,
  previous,
  label,
}: {
  current: number;
  previous: number;
  label: string;
}) {
  if (previous === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        {current > 0 ? `ไม่มีคลิก${label}ให้เทียบ` : `ไม่เปลี่ยนแปลง${label}`}
      </p>
    );
  }
  const change = Math.round(((current - previous) / previous) * 100);
  if (change === 0) {
    return (
      <p className="flex items-center gap-1 text-sm text-muted-foreground">
        <Minus className="size-4" aria-hidden="true" />
        เท่าเดิม{label}
      </p>
    );
  }
  const up = change > 0;
  const Icon = up ? ArrowUp : ArrowDown;
  return (
    <p
      className={cn(
        'flex items-center gap-1 text-sm font-medium',
        up ? 'text-success' : 'text-destructive',
      )}
    >
      <Icon className="size-4" aria-hidden="true" />
      {up ? 'เพิ่มขึ้น' : 'ลดลง'} {Math.abs(change)}%{label}
    </p>
  );
}
