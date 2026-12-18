'use client';

import { useEffect, useState } from 'react';
import { Download } from 'lucide-react';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Skeleton } from '@/components/ui/skeleton';
import { ApiError } from '@/lib/api/client';
import { linksApi, type Link } from '@/lib/api/links';
import { useRetryFocus } from '@/lib/use-retry-focus';

type Format = 'png' | 'svg';

/** The QR endpoint needs the Bearer token, so the image is fetched as a blob, not via <img src>. */
export function useQrImage(id: string | null) {
  const [state, setState] = useState<{ url?: string; error?: string }>({});
  const [tick, setTick] = useState(0);

  useEffect(() => {
    if (!id) return;
    let url: string | undefined;
    let cancelled = false;
    setState({});
    linksApi
      .qr(id, 'png')
      .then((blob) => {
        if (cancelled) return;
        url = URL.createObjectURL(blob);
        setState({ url });
      })
      .catch((e: unknown) => {
        if (!cancelled)
          setState({ error: e instanceof ApiError ? e.messageTh : 'โหลด QR Code ไม่สำเร็จ' });
      });
    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [id, tick]);

  return { ...state, retry: () => setTick((t) => t + 1) };
}

function QrDownloadButtons({ link }: { link: Pick<Link, 'id' | 'code'> }) {
  const [busy, setBusy] = useState<Format | null>(null);
  const [error, setError] = useState<{ format: Format; message: string } | null>(null);
  // Both buttons are disabled while one downloads: go back to the one that was pressed.
  const retryRefs = {
    png: useRetryFocus(error?.format === 'png' && busy === null),
    svg: useRetryFocus(error?.format === 'svg' && busy === null),
  };

  const download = async (format: Format) => {
    setBusy(format);
    setError(null);
    try {
      const blob = await linksApi.qr(link.id, format);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `qr-${link.code}.${format}`;
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e) {
      setError({
        format,
        message: e instanceof ApiError ? e.messageTh : 'ดาวน์โหลดไม่สำเร็จ',
      });
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-2">
      <div className="grid grid-cols-2 gap-2">
        {(['png', 'svg'] as const).map((format) => (
          <Button
            key={format}
            ref={retryRefs[format]}
            variant="secondary"
            onClick={() => download(format)}
            disabled={busy !== null}
            aria-label={`ดาวน์โหลด QR Code แบบ ${format.toUpperCase()}`}
          >
            <Download aria-hidden="true" />
            {busy === format ? 'กำลังโหลด…' : format.toUpperCase()}
          </Button>
        ))}
      </div>
      {error && <Alert variant="error">{error.message}</Alert>}
    </div>
  );
}

/**
 * QR preview plus PNG/SVG downloads. The download buttons only appear once the preview loaded:
 * while it fails, the user sees just the error and "ลองใหม่".
 */
export function QrPanel({ link }: { link: Pick<Link, 'id' | 'code'> }) {
  const qr = useQrImage(link.id);
  if (qr.error) {
    return (
      <div className="space-y-2" data-testid="qr-error">
        <Alert variant="error">{qr.error}</Alert>
        <Button variant="secondary" size="sm" onClick={qr.retry}>
          ลองใหม่
        </Button>
      </div>
    );
  }
  if (!qr.url) {
    return (
      <div role="status">
        <Skeleton className="mx-auto size-48" />
        <span className="sr-only">กำลังโหลด QR Code</span>
      </div>
    );
  }
  return (
    <div className="space-y-4">
      <img
        src={qr.url}
        alt={`QR Code ของลิงก์ ${link.code}`}
        width={192}
        height={192}
        className="mx-auto size-48 rounded-lg bg-white p-2"
      />
      <QrDownloadButtons link={link} />
    </div>
  );
}

export function QrDialog({
  link,
  open,
  onOpenChange,
  onCloseAutoFocus,
}: {
  link: Link | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCloseAutoFocus?: (event: Event) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent onCloseAutoFocus={onCloseAutoFocus} data-testid="qr-dialog">
        <DialogTitle>QR Code {link?.code}</DialogTitle>
        <DialogDescription className="break-all">{link?.shortUrl}</DialogDescription>
        {link && open && (
          <div className="mt-4">
            <QrPanel link={link} />
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
