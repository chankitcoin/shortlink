'use client';

import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { RANGE_OPTIONS, type RangeDays } from '@/lib/dates';

/** Range in days from `?range=`, default 30. */
export function useRange(): [RangeDays, (days: RangeDays) => void] {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const raw = Number(params.get('range'));
  const days = (RANGE_OPTIONS as readonly number[]).includes(raw) ? (raw as RangeDays) : 30;
  const set = (next: RangeDays) => {
    const search = new URLSearchParams(params.toString());
    if (next === 30) search.delete('range');
    else search.set('range', String(next));
    const text = search.toString();
    router.replace(text ? `${pathname}?${text}` : pathname, { scroll: false });
  };
  return [days, set];
}

export function RangeSelect({
  value,
  onChange,
  id = 'stats-range',
}: {
  value: RangeDays;
  onChange: (days: RangeDays) => void;
  id?: string;
}) {
  return (
    <div className="flex items-center gap-2">
      <Label htmlFor={id} className="shrink-0 text-sm">
        ช่วงเวลา
      </Label>
      <Select
        id={id}
        value={value}
        onChange={(e) => onChange(Number(e.target.value) as RangeDays)}
        className="w-auto"
      >
        {RANGE_OPTIONS.map((days) => (
          <option key={days} value={days}>
            {days} วันล่าสุด
          </option>
        ))}
      </Select>
    </div>
  );
}
