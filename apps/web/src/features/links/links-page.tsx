'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import NextLink from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import {
  BarChart3,
  ChevronLeft,
  ChevronRight,
  Copy,
  Ellipsis,
  Link2Off,
  Pencil,
  Plus,
  Power,
  QrCode,
  Search,
  SearchX,
  Trash2,
} from 'lucide-react';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { ApiError } from '@/lib/api/client';
import {
  LINKS_PAGE_SIZE,
  linksApi,
  type Link,
  type LinkList,
  type LinkSort,
  type LinkStatus,
} from '@/lib/api/links';
import { EMAIL_OFF } from '@/lib/env';
import { useAuth } from '@/lib/auth/auth-provider';
import { bangkokDate, formatDate, numberTh } from '@/lib/dates';
import { useAsync } from '@/lib/use-async';
import { useLoadRetry } from '@/lib/use-load-retry';
import { CopyButton } from './copy-button';
import { DeleteLinkDialog } from './delete-link-dialog';
import { CreateLinkDialog, EditLinkDialog } from './link-form-dialog';
import { LinkStatusBadge } from './link-status';
import { QrDialog } from './qr-dialog';

type StatusFilter = '' | 'active' | 'off' | 'flagged' | 'blocked';

/** Same words and precedence as LinkStatusBadge (blocked > flagged > off > active). */
const STATUS_OPTIONS: { value: StatusFilter; label: string }[] = [
  { value: '', label: 'ทุกสถานะ' },
  { value: 'active', label: 'ใช้งาน' },
  { value: 'off', label: 'ปิดใช้งาน' },
  { value: 'flagged', label: 'รอตรวจสอบ' },
  { value: 'blocked', label: 'ถูกระงับ' },
];

/** Turns the filter into API query fields: status=ok plus isActive for the two "ok" states. */
function statusQuery(filter: StatusFilter): { status?: LinkStatus; isActive?: boolean } {
  if (filter === 'active') return { status: 'ok', isActive: true };
  if (filter === 'off') return { status: 'ok', isActive: false };
  if (filter === 'flagged' || filter === 'blocked') return { status: filter };
  return {};
}

const SORT_OPTIONS: { value: LinkSort; label: string }[] = [
  { value: '-createdAt', label: 'ใหม่สุดก่อน' },
  { value: 'createdAt', label: 'เก่าสุดก่อน' },
  { value: '-clickCount', label: 'คลิกมากสุด' },
  { value: 'clickCount', label: 'คลิกน้อยสุด' },
];

type Action = 'create' | 'edit' | 'delete' | 'qr';

function readFilters(params: URLSearchParams) {
  const status = params.get('status') ?? '';
  const sort = params.get('sort') ?? '';
  const page = Number(params.get('page'));
  return {
    q: params.get('q') ?? '',
    status: (STATUS_OPTIONS.some((o) => o.value === status) ? status : '') as StatusFilter,
    sort: (SORT_OPTIONS.some((o) => o.value === sort) ? sort : '-createdAt') as LinkSort,
    page: Number.isInteger(page) && page > 0 ? page : 1,
  };
}

export function LinksPage() {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const filters = readFilters(params);
  const { user } = useAuth();
  const canCreate = Boolean(user && (EMAIL_OFF || user.emailVerified));

  // router.replace finishes later, so the URL can be behind the last choice. Merge into the latest
  // filters instead of window.location, or two quick changes would drop the first one.
  const latest = useRef(filters);
  useEffect(() => {
    latest.current = readFilters(params);
  }, [params]);

  // Filters live in the URL so back/forward and shared links keep them.
  const setFilters = useCallback(
    (next: Partial<ReturnType<typeof readFilters>>) => {
      const merged = { ...latest.current, ...next };
      latest.current = merged;
      const search = new URLSearchParams();
      if (merged.q) search.set('q', merged.q);
      if (merged.status) search.set('status', merged.status);
      if (merged.sort !== '-createdAt') search.set('sort', merged.sort);
      if (merged.page > 1) search.set('page', String(merged.page));
      const text = search.toString();
      router.replace(text ? `${pathname}?${text}` : pathname, { scroll: false });
    },
    [pathname, router],
  );

  const [query, setQuery] = useState(filters.q);
  useEffect(() => {
    if (query.trim() === filters.q) return;
    const timer = setTimeout(() => setFilters({ q: query.trim(), page: 1 }), 300);
    return () => clearTimeout(timer);
  }, [query, filters.q, setFilters]);

  const key = JSON.stringify(filters);
  const list = useAsync<LinkList>(
    (signal) =>
      linksApi.list(
        {
          q: filters.q || undefined,
          ...statusQuery(filters.status),
          sort: filters.sort,
          page: filters.page,
          limit: LINKS_PAGE_SIZE,
        },
        signal,
      ),
    key,
  );
  const { holdRef, retryRef, retry } = useLoadRetry<HTMLHeadingElement>(list.status, list.reload);

  const total = list.data?.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / LINKS_PAGE_SIZE));
  useEffect(() => {
    // A page past the end (after deletes or an old URL) jumps to the last page.
    if (list.status === 'success' && filters.page > pages) setFilters({ page: pages });
  }, [list.status, filters.page, pages, setFilters]);

  const [dialog, setDialog] = useState<{ action: Action; link: Link | null; open: boolean }>({
    action: 'create',
    link: null,
    open: false,
  });
  const returnFocus = useRef<HTMLElement | null>(null);
  const [notice, setNotice] = useState<{ text: string; link?: Link } | null>(null);
  const [rowError, setRowError] = useState<string | null>(null);

  const openDialog = (action: Action, link: Link | null, trigger?: HTMLElement | null) => {
    returnFocus.current = trigger ?? (document.activeElement as HTMLElement | null);
    setRowError(null);
    setDialog({ action, link, open: true });
  };
  const dialogProps = (action: Action) => ({
    open: dialog.open && dialog.action === action,
    onOpenChange: (open: boolean) => setDialog((d) => ({ ...d, open })),
    onCloseAutoFocus: (event: Event) => {
      // Dialogs opened from a menu item: focus goes back to the menu's trigger button.
      const target = returnFocus.current;
      if (target?.isConnected) {
        event.preventDefault();
        target.focus();
      }
    },
  });

  const replaceLink = (link: Link) => {
    if (list.data)
      list.setData({
        ...list.data,
        items: list.data.items.map((l) => (l.id === link.id ? link : l)),
      });
  };

  const toggleActive = async (link: Link) => {
    setRowError(null);
    try {
      const saved = await linksApi.update(link.id, { isActive: !link.isActive });
      replaceLink(saved);
      setNotice({
        text: saved.isActive ? `เปิดใช้งาน ${saved.code} แล้ว` : `ปิดใช้งาน ${saved.code} แล้ว`,
      });
    } catch (e) {
      setRowError(e instanceof ApiError ? e.messageTh : 'บันทึกไม่สำเร็จ กรุณาลองใหม่');
    }
  };

  const hasFilters = Boolean(filters.q || filters.status);
  const items = list.data?.items ?? [];
  const firstLoad = list.status === 'loading' && !list.data;

  const rowActions = {
    onQr: (link: Link, el?: HTMLElement | null) => openDialog('qr', link, el),
    onEdit: (link: Link, el?: HTMLElement | null) => openDialog('edit', link, el),
    onDelete: (link: Link, el?: HTMLElement | null) => openDialog('delete', link, el),
    onToggle: toggleActive,
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 ref={holdRef} tabIndex={-1} className="text-2xl font-semibold">
          ลิงก์ของฉัน
        </h1>
        <div className="flex flex-col items-end gap-1">
          <Button
            variant="accent"
            onClick={(e) => openDialog('create', null, e.currentTarget)}
            disabled={!canCreate}
            aria-describedby={canCreate ? undefined : 'create-disabled-reason'}
          >
            <Plus aria-hidden="true" />
            สร้างลิงก์ใหม่
          </Button>
          {!canCreate && (
            <p id="create-disabled-reason" className="text-sm text-muted-foreground">
              ยืนยันอีเมลก่อนจึงจะสร้างลิงก์ได้
            </p>
          )}
        </div>
      </div>

      {notice && (
        <Alert variant="success" data-testid="links-notice">
          <span className="flex flex-wrap items-center gap-2">
            {notice.text}
            {notice.link && (
              <>
                <span className="font-medium break-all">{notice.link.shortUrl}</span>
                <CopyButton text={notice.link.shortUrl} />
              </>
            )}
          </span>
        </Alert>
      )}
      {rowError && <Alert variant="error">{rowError}</Alert>}

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-[1fr_auto_auto]" role="search">
        <div className="relative col-span-2 sm:col-span-1">
          <Label htmlFor="links-q" className="sr-only">
            ค้นหาลิงก์
          </Label>
          <Search
            className="pointer-events-none absolute top-1/2 left-3 size-5 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
          />
          <Input
            id="links-q"
            type="search"
            className="pl-10"
            placeholder="ค้นหา ชื่อ/ลิงก์/alias"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        <div className="flex min-w-0 items-center gap-2 [&>div]:min-w-0 [&>div]:flex-1">
          <Label htmlFor="links-status" className="shrink-0 text-sm max-sm:sr-only">
            สถานะ
          </Label>
          <Select
            id="links-status"
            value={filters.status}
            onChange={(e) => setFilters({ status: e.target.value as StatusFilter, page: 1 })}
          >
            {STATUS_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </Select>
        </div>
        <div className="flex min-w-0 items-center gap-2 [&>div]:min-w-0 [&>div]:flex-1">
          <Label htmlFor="links-sort" className="shrink-0 text-sm max-sm:sr-only">
            เรียง
          </Label>
          <Select
            id="links-sort"
            value={filters.sort}
            onChange={(e) => setFilters({ sort: e.target.value as LinkSort, page: 1 })}
          >
            {SORT_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </Select>
        </div>
      </div>

      {list.status === 'error' && (
        <Card className="space-y-3" data-testid="links-error">
          <Alert variant="error">โหลดรายการลิงก์ไม่สำเร็จ: {list.error.messageTh}</Alert>
          <Button ref={retryRef} variant="secondary" onClick={retry}>
            ลองใหม่
          </Button>
        </Card>
      )}

      {firstLoad && <LinksSkeleton />}

      {list.data && items.length === 0 && list.status !== 'loading' && (
        <Card
          className="flex flex-col items-center gap-3 py-10 text-center"
          data-testid="links-empty"
        >
          {hasFilters ? (
            <>
              <SearchX className="size-10 text-muted-foreground" aria-hidden="true" />
              <p className="font-medium">ไม่พบลิงก์ที่ตรงกับการค้นหา</p>
              <Button
                variant="secondary"
                onClick={() => {
                  setQuery('');
                  setFilters({ q: '', status: '', page: 1 });
                }}
              >
                ล้างตัวกรอง
              </Button>
            </>
          ) : (
            <>
              <Link2Off className="size-10 text-muted-foreground" aria-hidden="true" />
              <p className="font-medium">ยังไม่มีลิงก์</p>
              <p className="text-muted-foreground">สร้างลิงก์สั้นอันแรกของคุณได้เลย</p>
            </>
          )}
        </Card>
      )}

      {items.length > 0 && (
        <div
          aria-busy={list.status === 'loading'}
          className={list.status === 'loading' ? 'opacity-70' : ''}
        >
          <p className="sr-only" role="status">
            พบ {numberTh(total)} ลิงก์
          </p>
          <LinksTable items={items} {...rowActions} />
          <LinksCards items={items} {...rowActions} />
          <Pagination
            page={Math.min(filters.page, pages)}
            pages={pages}
            total={total}
            onPage={(page) => setFilters({ page })}
          />
        </div>
      )}

      <CreateLinkDialog
        {...dialogProps('create')}
        onCreated={(link) => {
          setNotice({ text: `สร้างลิงก์ ${link.code} แล้ว`, link });
          setQuery('');
          if (hasFilters || filters.page !== 1 || filters.sort !== '-createdAt') {
            setFilters({ q: '', status: '', sort: '-createdAt', page: 1 });
          } else {
            list.reload();
          }
        }}
      />
      <EditLinkDialog
        {...dialogProps('edit')}
        link={dialog.link}
        onSaved={(link) => {
          replaceLink(link);
          setNotice({ text: `บันทึก ${link.code} แล้ว` });
        }}
      />
      <DeleteLinkDialog
        {...dialogProps('delete')}
        link={dialog.link}
        onDeleted={(link) => {
          setNotice({ text: `ลบ ${link.code} แล้ว` });
          // Focus target (the row) is gone: move focus to the heading area instead.
          returnFocus.current = document.getElementById('links-q');
          list.reload();
        }}
      />
      <QrDialog {...dialogProps('qr')} link={dialog.link} />
    </div>
  );
}

interface RowActions {
  onQr: (link: Link, el?: HTMLElement | null) => void;
  onEdit: (link: Link, el?: HTMLElement | null) => void;
  onDelete: (link: Link, el?: HTMLElement | null) => void;
  onToggle: (link: Link) => void;
}

function LinksTable({ items, ...actions }: { items: Link[] } & RowActions) {
  const { onQr, onEdit, onDelete } = actions;
  return (
    <Card className="hidden overflow-hidden p-0 md:block">
      <table className="w-full table-fixed text-left" data-testid="links-table">
        <caption className="sr-only">รายการลิงก์</caption>
        <thead className="border-b text-sm text-muted-foreground">
          <tr>
            <th scope="col" className="w-[22%] px-4 py-3 font-medium">
              ลิงก์สั้น
            </th>
            <th scope="col" className="px-4 py-3 font-medium">
              ปลายทาง
            </th>
            <th scope="col" className="w-20 px-4 py-3 text-right font-medium">
              คลิก
            </th>
            <th scope="col" className="w-32 px-4 py-3 font-medium">
              สถานะ
            </th>
            <th scope="col" className="w-28 px-4 py-3 text-right font-medium lg:w-[220px]">
              การทำงาน
            </th>
          </tr>
        </thead>
        <tbody>
          {items.map((link) => (
            <tr key={link.id} className="border-b last:border-0" data-testid="link-row">
              <td className="px-4 py-2">
                <NextLink
                  href={`/app/links/${link.id}`}
                  className="inline-flex min-h-11 max-w-full min-w-11 items-center font-medium text-accent-text hover:underline"
                >
                  <span className="truncate">{link.code}</span>
                </NextLink>
              </td>
              <td className="px-4 py-2">
                {link.title && <p className="truncate font-medium">{link.title}</p>}
                <p className="truncate text-sm text-muted-foreground" title={link.originalUrl}>
                  {link.originalUrl}
                </p>
              </td>
              <td className="px-4 py-2 text-right tabular-nums">{numberTh(link.clickCount)}</td>
              <td className="px-4 py-2">
                <LinkStatusBadge link={link} />
              </td>
              <td className="px-4 py-2">
                <div className="flex justify-end lg:hidden">
                  <LinkMenu link={link} iconOnly {...actions}>
                    <Ellipsis aria-hidden="true" />
                  </LinkMenu>
                </div>
                <div className="hidden justify-end gap-1 lg:flex">
                  <CopyButton
                    text={link.shortUrl}
                    iconOnly
                    variant="ghost"
                    srLabel={`คัดลอกลิงก์ ${link.code}`}
                  />
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={`QR Code ของ ${link.code}`}
                    onClick={(e) => onQr(link, e.currentTarget)}
                  >
                    <QrCode aria-hidden="true" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={`แก้ไข ${link.code}`}
                    onClick={(e) => onEdit(link, e.currentTarget)}
                  >
                    <Pencil aria-hidden="true" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={`ลบ ${link.code}`}
                    className="text-destructive"
                    onClick={(e) => onDelete(link, e.currentTarget)}
                  >
                    <Trash2 aria-hidden="true" />
                  </Button>
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  );
}

function LinksCards({ items, onQr, onEdit, onDelete, onToggle }: { items: Link[] } & RowActions) {
  return (
    <ul className="space-y-3 md:hidden" data-testid="links-cards" aria-label="รายการลิงก์">
      {items.map((link) => (
        <li key={link.id}>
          <LinkCard
            link={link}
            onQr={onQr}
            onEdit={onEdit}
            onDelete={onDelete}
            onToggle={onToggle}
          />
        </li>
      ))}
    </ul>
  );
}

/** All actions of one link in a ⋯ menu: phone cards, and table rows below 1024px. */
function LinkMenu({
  link,
  onQr,
  onEdit,
  onDelete,
  onToggle,
  iconOnly = false,
  children,
}: { link: Link; iconOnly?: boolean; children: React.ReactNode } & RowActions) {
  const trigger = useRef<HTMLButtonElement>(null);
  const [copied, setCopied] = useState(false);
  const blocked = link.status === 'blocked';
  return (
    <>
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild>
          <Button
            ref={trigger}
            variant={iconOnly ? 'ghost' : 'secondary'}
            size={iconOnly ? 'icon' : 'sm'}
            aria-label={`จัดการ ${link.code}`}
          >
            {children}
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem
            onSelect={() => {
              void navigator.clipboard.writeText(link.shortUrl).then(() => setCopied(true));
            }}
          >
            <Copy aria-hidden="true" />
            คัดลอกลิงก์
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => onQr(link, trigger.current)}>
            <QrCode aria-hidden="true" />
            QR Code
          </DropdownMenuItem>
          <DropdownMenuItem asChild>
            <NextLink href={`/app/links/${link.id}`}>
              <BarChart3 aria-hidden="true" />
              ดูสถิติ
            </NextLink>
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => onEdit(link, trigger.current)}>
            <Pencil aria-hidden="true" />
            แก้ไข
          </DropdownMenuItem>
          {!blocked && (
            <DropdownMenuItem onSelect={() => onToggle(link)}>
              <Power aria-hidden="true" />
              {link.isActive ? 'ปิดใช้งาน' : 'เปิดใช้งาน'}
            </DropdownMenuItem>
          )}
          <DropdownMenuSeparator />
          <DropdownMenuItem
            className="text-destructive"
            onSelect={() => onDelete(link, trigger.current)}
          >
            <Trash2 aria-hidden="true" />
            ลบ
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <span role="status" aria-live="polite" className="sr-only">
        {copied && 'คัดลอกลิงก์แล้ว'}
      </span>
    </>
  );
}

function LinkCard({ link, onQr, onEdit, onDelete, onToggle }: { link: Link } & RowActions) {
  return (
    <Card className="space-y-2 p-4" data-testid="link-card">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 space-y-1">
          <NextLink
            href={`/app/links/${link.id}`}
            className="inline-flex min-h-11 max-w-full min-w-11 items-center text-lg font-semibold text-accent-text hover:underline"
          >
            <span className="truncate">{link.code}</span>
          </NextLink>
          <div>
            <LinkStatusBadge link={link} />
          </div>
        </div>
        <LinkMenu link={link} onQr={onQr} onEdit={onEdit} onDelete={onDelete} onToggle={onToggle}>
          <Ellipsis aria-hidden="true" />
          จัดการ
        </LinkMenu>
      </div>
      {link.title && <p className="truncate font-medium">{link.title}</p>}
      <p className="truncate text-sm text-muted-foreground" title={link.originalUrl}>
        {link.originalUrl}
      </p>
      <p className="text-sm">
        <span className="font-medium tabular-nums">{numberTh(link.clickCount)}</span> คลิก ·{' '}
        <span className="text-muted-foreground">
          สร้าง {formatDate(bangkokDate(new Date(link.createdAt)))}
        </span>
      </p>
    </Card>
  );
}

function Pagination({
  page,
  pages,
  total,
  onPage,
}: {
  page: number;
  pages: number;
  total: number;
  onPage: (page: number) => void;
}) {
  return (
    <nav aria-label="เปลี่ยนหน้า" className="mt-4 flex flex-wrap items-center justify-between gap-2">
      <p className="text-sm text-muted-foreground">
        หน้า {page} / {pages} · ทั้งหมด {numberTh(total)} ลิงก์
      </p>
      {pages > 1 && (
        <div className="flex gap-2">
          <Button
            variant="secondary"
            size="sm"
            disabled={page <= 1}
            onClick={() => onPage(page - 1)}
          >
            <ChevronLeft aria-hidden="true" />
            ก่อนหน้า
          </Button>
          <Button
            variant="secondary"
            size="sm"
            disabled={page >= pages}
            onClick={() => onPage(page + 1)}
          >
            ถัดไป
            <ChevronRight aria-hidden="true" />
          </Button>
        </div>
      )}
    </nav>
  );
}

function LinksSkeleton() {
  return (
    <div role="status" data-testid="links-loading">
      <span className="sr-only">กำลังโหลดรายการลิงก์</span>
      <div className="space-y-3">
        {Array.from({ length: 5 }, (_, i) => (
          <Skeleton key={i} className="h-16 w-full rounded-xl" />
        ))}
      </div>
    </div>
  );
}
