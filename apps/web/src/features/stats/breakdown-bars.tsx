import { numberTh } from '@/lib/dates';
import { cn } from '@/lib/utils';
import { percent } from './labels';

export interface BarItem {
  key: string;
  label: React.ReactNode;
  count: number;
}

/**
 * Horizontal %-bars. The share is always printed as text; the bar is decoration only, so it is
 * hidden from screen readers. Items past `max` are folded into "อื่น ๆ".
 */
export function BreakdownBars({
  items,
  max = 5,
  emptyText = 'ยังไม่มีข้อมูลในช่วงนี้',
  unit = 'คลิก',
  className,
  testId,
}: {
  items: BarItem[];
  max?: number;
  emptyText?: string;
  unit?: string;
  className?: string;
  testId?: string;
}) {
  const total = items.reduce((sum, i) => sum + i.count, 0);
  if (items.length === 0 || total === 0) {
    return <p className="text-sm text-muted-foreground">{emptyText}</p>;
  }
  const shown = items.slice(0, max);
  const rest = items.slice(max).reduce((sum, i) => sum + i.count, 0);
  if (rest > 0) shown.push({ key: '__rest', label: 'อื่น ๆ', count: rest });
  const top = Math.max(...shown.map((i) => i.count));

  return (
    <ul className={cn('space-y-3', className)} data-testid={testId}>
      {shown.map((item) => (
        <li key={item.key} className="space-y-1">
          <div className="flex items-baseline justify-between gap-3 text-sm">
            <span className="min-w-0 truncate">{item.label}</span>
            <span className="shrink-0 tabular-nums">
              <span className="font-semibold">{percent(item.count, total)}</span>{' '}
              <span className="text-muted-foreground">
                ({numberTh(item.count)} {unit})
              </span>
            </span>
          </div>
          <div aria-hidden="true" className="h-2 overflow-hidden rounded-full bg-secondary">
            <div
              className="h-full rounded-full bg-chart-1"
              style={{ width: `${Math.max(2, (item.count / top) * 100)}%` }}
            />
          </div>
        </li>
      ))}
    </ul>
  );
}
