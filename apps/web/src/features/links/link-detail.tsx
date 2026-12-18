'use client';

import { useMemo, useState, type Ref } from 'react';
import NextLink from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { ArrowRight, ChevronLeft, Pencil, Power, Trash2 } from 'lucide-react';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { BreakdownBars } from '@/features/stats/breakdown-bars';
import { DailyChart } from '@/features/stats/daily-chart';
import { browserLabel, countryLabel, deviceLabel, referrerLabel } from '@/features/stats/labels';
import { RangeSelect, useRange } from '@/features/stats/range-select';
import { ApiError } from '@/lib/api/client';
import { linksApi, type Link } from '@/lib/api/links';
import type { LinkStats } from '@shortlink/shared';
import { statsApi } from '@/lib/api/stats';
import { formatDateTime, lastDays, numberTh } from '@/lib/dates';
import { useAsync } from '@/lib/use-async';
import { useLoadRetry } from '@/lib/use-load-retry';
import { useReturnFocus } from '@/lib/use-return-focus';
import { CopyButton } from './copy-button';
import { DeleteLinkDialog } from './delete-link-dialog';
import { EditLinkDialog } from './link-form-dialog';
import { LinkStatusBadge, linkStatusView } from './link-status';
import { QrPanel } from './qr-dialog';

const backLink = (
  <NextLink
    href="/app/links"
    className="inline-flex min-h-11 items-center gap-1 text-accent-text hover:underline"
  >
    <ChevronLeft className="size-5" aria-hidden="true" />
    ลิงก์ทั้งหมด
  </NextLink>
);

export function LinkDetail() {
  const { id } = useParams<{ id: string }>();
  const link = useAsync<Link>((signal) => linksApi.get(id, signal), id);
  // The heading is the link's own code, so it is not there yet while loading: the page holds the focus.
  const { holdRef, retryRef, retry } = useLoadRetry<HTMLDivElement>(link.status, link.reload, 'h1');

  return (
    <div ref={holdRef} tabIndex={-1} role="group" aria-label="รายละเอียดลิงก์">
      {link.data ? (
        <LinkView data={link.data} onChange={link.setData} />
      ) : link.status === 'error' ? (
        <LinkLoadError error={link.error} retryRef={retryRef} onRetry={retry} />
      ) : (
        <div role="status" className="space-y-4" data-testid="link-loading">
          <span className="sr-only">กำลังโหลดลิงก์</span>
          <Skeleton className="h-8 w-40" />
          <Skeleton className="h-40 rounded-xl" />
        </div>
      )}
    </div>
  );
}

function LinkLoadError({
  error,
  retryRef,
  onRetry,
}: {
  error: ApiError;
  retryRef: Ref<HTMLButtonElement>;
  onRetry: () => void;
}) {
  const missing = error.code === 'NOT_FOUND';
  return (
    <div className="space-y-4">
      {backLink}
      <Card className="space-y-3" data-testid="link-error">
        <Alert variant="error">
          {missing ? 'ไม่พบลิงก์นี้ อาจถูกลบไปแล้ว หรือไม่ใช่ลิงก์ของคุณ' : error.messageTh}
        </Alert>
        {!missing && (
          <Button ref={retryRef} variant="secondary" onClick={onRetry}>
            ลองใหม่
          </Button>
        )}
      </Card>
    </div>
  );
}

function LinkView({ data, onChange }: { data: Link; onChange: (link: Link) => void }) {
  const router = useRouter();
  const [dialog, setDialog] = useState<'edit' | 'delete' | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [toggled, setToggled] = useState(false);
  const toggleRef = useReturnFocus(toggled && !busy);
  const [notice, setNotice] = useState<string | null>(null);

  const blocked = data.status === 'blocked';

  const toggle = async () => {
    setBusy(true);
    setToggled(true);
    setError(null);
    try {
      const saved = await linksApi.update(data.id, { isActive: !data.isActive });
      onChange(saved);
      setNotice(saved.isActive ? 'เปิดใช้งานลิงก์แล้ว' : 'ปิดใช้งานลิงก์แล้ว');
    } catch (e) {
      setError(e instanceof ApiError ? e.messageTh : 'บันทึกไม่สำเร็จ กรุณาลองใหม่');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      {backLink}
      <div className="flex flex-wrap items-center gap-3">
        <h1 tabIndex={-1} className="min-w-0 truncate text-2xl font-semibold">
          {data.code}
        </h1>
        <LinkStatusBadge link={data} />
      </div>
      {data.title && <p className="break-words text-muted-foreground">{data.title}</p>}

      {notice && <Alert variant="success">{notice}</Alert>}
      {error && <Alert variant="error">{error}</Alert>}

      <div className="grid grid-cols-1 gap-4 md:grid-cols-[minmax(0,1fr)_280px]">
        <Card className="flex flex-col gap-3">
          <p className="text-lg font-semibold break-all" data-testid="short-url">
            {data.shortUrl}
          </p>
          <p className="flex gap-2 text-sm text-muted-foreground">
            <ArrowRight className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <span className="break-all">{data.originalUrl}</span>
          </p>
          <p className="text-sm text-muted-foreground">{linkStatusView(data).hint}</p>
          <dl className="grid grid-cols-2 gap-2 text-sm">
            <div>
              <dt className="text-muted-foreground">คลิกทั้งหมด</dt>
              <dd className="font-semibold tabular-nums">{numberTh(data.clickCount)}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">สร้างเมื่อ</dt>
              <dd>{formatDateTime(data.createdAt)}</dd>
            </div>
          </dl>
          <div className="mt-auto flex flex-wrap gap-2 pt-2">
            <CopyButton text={data.shortUrl} />
            <Button variant="secondary" size="sm" onClick={() => setDialog('edit')}>
              <Pencil aria-hidden="true" />
              แก้ไข
            </Button>
            {!blocked && (
              <Button
                ref={toggleRef}
                variant="secondary"
                size="sm"
                onClick={toggle}
                disabled={busy}
              >
                <Power aria-hidden="true" />
                {data.isActive ? 'ปิดใช้งาน' : 'เปิดใช้งาน'}
              </Button>
            )}
            <Button
              variant="secondary"
              size="sm"
              className="border-destructive text-destructive"
              onClick={() => setDialog('delete')}
            >
              <Trash2 aria-hidden="true" />
              ลบ
            </Button>
          </div>
        </Card>
        <Card className="space-y-3">
          <h2 className="text-lg font-semibold">QR Code</h2>
          <QrPanel link={data} />
        </Card>
      </div>

      <LinkStatsSection id={data.id} />

      <EditLinkDialog
        open={dialog === 'edit'}
        onOpenChange={(open) => setDialog(open ? 'edit' : null)}
        link={data}
        onSaved={(saved) => {
          onChange(saved);
          setNotice('บันทึกแล้ว');
        }}
      />
      <DeleteLinkDialog
        open={dialog === 'delete'}
        onOpenChange={(open) => setDialog(open ? 'delete' : null)}
        link={data}
        onDeleted={() => router.replace('/app/links')}
      />
    </div>
  );
}

function LinkStatsSection({ id }: { id: string }) {
  const [days, setDays] = useRange();
  const range = useMemo(() => lastDays(days), [days]);
  const stats = useAsync<LinkStats>(
    (signal) => statsApi.link(id, range, signal),
    `${id}:${range.from}:${range.to}`,
  );
  const data = stats.data;
  const { holdRef, retryRef, retry } = useLoadRetry<HTMLHeadingElement>(stats.status, stats.reload);

  return (
    <section className="space-y-4" aria-label="สถิติของลิงก์">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 ref={holdRef} tabIndex={-1} className="text-xl font-semibold">
          สถิติ
        </h2>
        <RangeSelect value={days} onChange={setDays} />
      </div>
      {stats.status === 'error' && (
        <Card className="space-y-3" data-testid="stats-error">
          <Alert variant="error">โหลดสถิติไม่สำเร็จ: {stats.error.messageTh}</Alert>
          <Button ref={retryRef} variant="secondary" onClick={retry}>
            ลองใหม่
          </Button>
        </Card>
      )}
      {!data && stats.status === 'loading' && (
        <div role="status">
          <span className="sr-only">กำลังโหลดสถิติ</span>
          <Skeleton className="h-72 rounded-xl" />
        </div>
      )}
      {data && (
        <div className={stats.status === 'loading' ? 'space-y-4 opacity-70' : 'space-y-4'}>
          <Card>
            <DailyChart series={data.series} />
          </Card>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
            <Card>
              <h3 className="mb-3 text-lg font-semibold">ประเทศ</h3>
              <BreakdownBars
                items={data.byCountry.map((b) => ({ ...b, label: countryLabel(b.key) }))}
              />
            </Card>
            <Card className="space-y-4">
              <div>
                <h3 className="mb-3 text-lg font-semibold">อุปกรณ์</h3>
                <BreakdownBars
                  items={data.byDevice.map((b) => ({ ...b, label: deviceLabel(b.key) }))}
                />
              </div>
              <div>
                <h3 className="mb-3 text-lg font-semibold">เบราว์เซอร์</h3>
                <BreakdownBars
                  items={data.byBrowser.map((b) => ({ ...b, label: browserLabel(b.key) }))}
                />
              </div>
            </Card>
            <Card>
              <h3 className="mb-3 text-lg font-semibold">ที่มา</h3>
              <BreakdownBars
                items={data.byReferrer.map((b) => ({ ...b, label: referrerLabel(b.key) }))}
              />
            </Card>
          </div>
        </div>
      )}
    </section>
  );
}
