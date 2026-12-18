'use client';

import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from '@/components/ui/dialog';
import { FormError } from '@/features/auth/form-error';
import { ApiError } from '@/lib/api/client';
import { linksApi, type Link } from '@/lib/api/links';
import { useReturnFocus } from '@/lib/use-return-focus';

export function DeleteLinkDialog({
  link,
  open,
  onOpenChange,
  onCloseAutoFocus,
  onDeleted,
}: {
  link: Link | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCloseAutoFocus?: (event: Event) => void;
  onDeleted: (link: Link) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const retryRef = useReturnFocus(error !== null && !busy);

  useEffect(() => {
    if (open) setError(null);
  }, [open]);

  const remove = async () => {
    if (!link) return;
    setBusy(true);
    setError(null);
    try {
      await linksApi.remove(link.id);
      onDeleted(link);
      onOpenChange(false);
    } catch (e) {
      // Already gone (404) means the goal is reached: drop it from the list too.
      if (e instanceof ApiError && e.code === 'NOT_FOUND') {
        onDeleted(link);
        onOpenChange(false);
      } else {
        setError(e instanceof ApiError ? e.messageTh : 'ลบไม่สำเร็จ กรุณาลองใหม่');
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        role="alertdialog"
        onCloseAutoFocus={onCloseAutoFocus}
        data-testid="delete-link-dialog"
      >
        <DialogTitle>ลบลิงก์ {link?.code}?</DialogTitle>
        <DialogDescription>
          ลิงก์สั้นนี้จะใช้ไม่ได้ทันที และนำชื่อนี้กลับมาใช้ใหม่ไม่ได้ ข้อมูลสถิติจะหายไปจากหน้านี้
        </DialogDescription>
        {link && (
          <p
            className="mt-3 truncate rounded-lg bg-secondary px-3 py-2 text-sm"
            title={link.originalUrl}
          >
            {link.originalUrl}
          </p>
        )}
        <div className="mt-3">
          <FormError message={error} />
        </div>
        <DialogFooter>
          <Button variant="secondary" onClick={() => onOpenChange(false)} autoFocus>
            ยกเลิก
          </Button>
          <Button ref={retryRef} variant="destructive" onClick={remove} disabled={busy}>
            {busy ? 'กำลังลบ…' : 'ลบลิงก์'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
