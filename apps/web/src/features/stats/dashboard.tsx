'use client';

import { useMemo } from 'react';
import NextLink from 'next/link';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import type { StatsOverview } from '@shortlink/shared';
import { statsApi } from '@/lib/api/stats';
import { lastDays, numberTh } from '@/lib/dates';
import { useAsync } from '@/lib/use-async';
import { useLoadRetry } from '@/lib/use-load-retry';
import { BreakdownBars } from './breakdown-bars';
import { DailyChart } from './daily-chart';
import { Delta } from './delta';
import { countryLabel, deviceLabel } from './labels';
import { RangeSelect, useRange } from './range-select';

export function Dashboard() {
  const [days, setDays] = useRange();
  // "Today" is fixed per render of the range; the API is asked for Bangkok calendar dates.
  const range = useMemo(() => lastDays(days), [days]);
  const overview = useAsync<StatsOverview>(
    (signal) => statsApi.overview(range, signal),
    `${range.from}:${range.to}`,
  );
  const data = overview.data;
  const { holdRef, retryRef, retry } = useLoadRetry<HTMLHeadingElement>(
    overview.status,
    overview.reload,
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 ref={holdRef} tabIndex={-1} className="text-2xl font-semibold">
          ภาพรวมสถิติ
        </h1>
        <RangeSelect value={days} onChange={setDays} />
      </div>

      {overview.status === 'error' && (
        <Card className="space-y-3" data-testid="dashboard-error">
          <Alert variant="error">โหลดสถิติไม่สำเร็จ: {overview.error.messageTh}</Alert>
          <Button ref={retryRef} variant="secondary" onClick={retry}>
            ลองใหม่
          </Button>
        </Card>
      )}

      {!data && overview.status === 'loading' && <DashboardSkeleton />}

      {data && (
        <div
          className={overview.status === 'loading' ? 'space-y-4 opacity-70' : 'space-y-4'}
          aria-busy={overview.status === 'loading'}
        >
          <SummaryCards data={data} days={days} />
          <Card>
            <DailyChart series={data.series} />
          </Card>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
            <Card>
              <h2 className="mb-3 text-lg font-semibold">ลิงก์ยอดนิยม</h2>
              <BreakdownBars
                testId="top-links"
                items={data.topLinks.map((l) => ({
                  key: l.id,
                  count: l.clicks,
                  label: (
                    <NextLink
                      href={`/app/links/${l.id}`}
                      className="inline-flex min-h-11 max-w-full min-w-11 items-center text-accent-text hover:underline"
                    >
                      <span className="truncate">{l.title || l.code}</span>
                    </NextLink>
                  ),
                }))}
              />
            </Card>
            <Card>
              <h2 className="mb-3 text-lg font-semibold">ประเทศ</h2>
              <BreakdownBars
                testId="by-country"
                items={data.byCountry.map((b) => ({ ...b, label: countryLabel(b.key) }))}
              />
            </Card>
            <Card>
              <h2 className="mb-3 text-lg font-semibold">อุปกรณ์</h2>
              <BreakdownBars
                testId="by-device"
                items={data.byDevice.map((b) => ({ ...b, label: deviceLabel(b.key) }))}
              />
            </Card>
          </div>
        </div>
      )}
    </div>
  );
}

function SummaryCards({ data, days }: { data: StatsOverview; days: number }) {
  const today = data.series.at(-1)?.clicks ?? 0;
  const yesterday = data.series.at(-2)?.clicks ?? 0;
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4" data-testid="summary-cards">
      <Card className="col-span-2 space-y-1 sm:col-span-1">
        <h2 className="text-sm text-muted-foreground">คลิกรวม {days} วัน</h2>
        <p className="text-3xl font-semibold tabular-nums">{numberTh(data.totalClicks)}</p>
        <Delta current={data.totalClicks} previous={data.previousTotalClicks} label=" จากช่วงก่อน" />
      </Card>
      <Card className="space-y-1">
        <h2 className="text-sm text-muted-foreground">ลิงก์ทั้งหมด</h2>
        <p className="text-3xl font-semibold tabular-nums">{numberTh(data.totalLinks)}</p>
        <p className="text-sm text-muted-foreground">ใช้งานอยู่ {numberTh(data.activeLinks)} ลิงก์</p>
      </Card>
      <Card className="space-y-1">
        <h2 className="text-sm text-muted-foreground">คลิกวันนี้</h2>
        <p className="text-3xl font-semibold tabular-nums">{numberTh(today)}</p>
        <Delta current={today} previous={yesterday} label=" จากเมื่อวาน" />
      </Card>
    </div>
  );
}

function DashboardSkeleton() {
  return (
    <div role="status" data-testid="dashboard-loading" className="space-y-4">
      <span className="sr-only">กำลังโหลดสถิติ</span>
      <div className="grid gap-4 sm:grid-cols-3">
        {[0, 1, 2].map((i) => (
          <Skeleton key={i} className="h-28 rounded-xl" />
        ))}
      </div>
      <Skeleton className="h-72 rounded-xl" />
    </div>
  );
}
