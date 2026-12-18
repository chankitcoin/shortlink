'use client';

import { useId, useState } from 'react';
import { BarChart3, Table2 } from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
  type TooltipContentProps,
} from 'recharts';
import { Button } from '@/components/ui/button';
import type { StatsSeriesPoint } from '@shortlink/shared';
import { formatDate, formatLongDate, formatShortDate, numberTh } from '@/lib/dates';

function ChartTooltip({ active, payload }: Pick<TooltipContentProps, 'active' | 'payload'>) {
  const point = (payload?.[0] as { payload?: StatsSeriesPoint } | undefined)?.payload;
  if (!active || !point) return null;
  return (
    <div className="rounded-lg border bg-popover px-3 py-2 text-sm text-popover-foreground shadow-lg">
      <p className="font-medium">{formatDate(point.date)}</p>
      <p>{numberTh(point.clicks)} คลิก</p>
    </div>
  );
}

/** Summary for screen readers: total, busiest day and the date range. */
export function seriesSummary(series: StatsSeriesPoint[]): string {
  const total = series.reduce((sum, p) => sum + p.clicks, 0);
  if (series.length === 0) return 'ไม่มีข้อมูล';
  const peak = series.reduce((a, b) => (b.clicks > a.clicks ? b : a));
  const range = `${formatLongDate(series[0]!.date)} ถึง ${formatLongDate(series[series.length - 1]!.date)}`;
  return `กราฟแท่งคลิกรายวัน ${range} รวม ${numberTh(total)} คลิก วันที่มากที่สุดคือ ${formatLongDate(peak.date)} ${numberTh(peak.clicks)} คลิก`;
}

/** Daily clicks bar chart with a table fallback. Colours come from the theme tokens. */
export function DailyChart({
  series,
  title = 'คลิกรายวัน',
}: {
  series: StatsSeriesPoint[];
  title?: string;
}) {
  const [asTable, setAsTable] = useState(false);
  const headingId = useId();
  const total = series.reduce((sum, p) => sum + p.clicks, 0);

  return (
    <section aria-labelledby={headingId} data-testid="daily-chart">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 id={headingId} className="text-lg font-semibold">
          {title}
        </h2>
        {total > 0 && (
          <Button
            variant="secondary"
            size="sm"
            aria-pressed={asTable}
            onClick={() => setAsTable((v) => !v)}
          >
            {asTable ? <BarChart3 aria-hidden="true" /> : <Table2 aria-hidden="true" />}
            {asTable ? 'ดูเป็นกราฟ' : 'ดูเป็นตาราง'}
          </Button>
        )}
      </div>

      {total === 0 ? (
        <p
          className="flex h-40 items-center justify-center rounded-lg border border-dashed text-muted-foreground"
          data-testid="chart-empty"
        >
          ยังไม่มีคลิกในช่วงนี้
        </p>
      ) : asTable ? (
        <div className="max-h-72 overflow-y-auto rounded-lg border">
          <table className="w-full text-left text-sm" data-testid="chart-table">
            <caption className="sr-only">{title} (ตาราง)</caption>
            <thead className="sticky top-0 bg-card text-muted-foreground">
              <tr>
                <th scope="col" className="px-3 py-2 font-medium">
                  วันที่
                </th>
                <th scope="col" className="px-3 py-2 text-right font-medium">
                  คลิก
                </th>
              </tr>
            </thead>
            <tbody>
              {[...series].reverse().map((p) => (
                <tr key={p.date} className="border-t">
                  <td className="px-3 py-2">{formatDate(p.date)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{numberTh(p.clicks)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        // The wrapper is a named image and the table is the keyboard way in, so the svg itself must
        // not be a nameless Tab stop (accessibilityLayer).
        <div role="img" aria-label={seriesSummary(series)} className="h-56 w-full sm:h-64">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart
              data={series}
              margin={{ top: 12, right: 8, bottom: 0, left: 0 }}
              accessibilityLayer={false}
            >
              <CartesianGrid vertical={false} stroke="hsl(var(--border))" />
              <XAxis
                dataKey="date"
                tickFormatter={formatShortDate}
                tick={{ fill: 'hsl(var(--muted-foreground))', fontSize: 12 }}
                axisLine={{ stroke: 'hsl(var(--border))' }}
                tickLine={false}
                minTickGap={16}
              />
              <YAxis
                allowDecimals={false}
                tickFormatter={(v: number) => numberTh(v)}
                tick={{ fill: 'hsl(var(--muted-foreground))', fontSize: 12 }}
                axisLine={false}
                tickLine={false}
                width="auto"
              />
              <Tooltip
                cursor={{ fill: 'hsl(var(--secondary))' }}
                isAnimationActive={false}
                offset={12}
                allowEscapeViewBox={{ x: false, y: true }}
                content={({ active, payload }) => (
                  <ChartTooltip active={active} payload={payload} />
                )}
              />
              <Bar
                dataKey="clicks"
                name="คลิก"
                fill="hsl(var(--chart-1))"
                radius={[4, 4, 0, 0]}
                isAnimationActive={false}
              />
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}
      <p className="mt-2 text-xs text-muted-foreground">
        เขตเวลา Asia/Bangkok · มีตารางข้อมูลสำรองให้สลับดู
      </p>
    </section>
  );
}
