'use client';

import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { FormField } from '@/components/form-field';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { FormError } from '@/features/auth/form-error';
import { linksApi, type Link } from '@/lib/api/links';
import { useReturnFocus } from '@/lib/use-return-focus';
import { AliasPreview } from './alias-preview';
import { applyLinkError } from './link-error';
import {
  createLinkSchema,
  editLinkSchema,
  type CreateLinkForm,
  type CreateLinkValues,
  type EditLinkForm,
  type EditLinkValues,
} from './schemas';

interface DialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCloseAutoFocus?: (event: Event) => void;
}

export function CreateLinkDialog({
  onCreated,
  ...dialog
}: DialogProps & { onCreated: (link: Link) => void }) {
  const [error, setError] = useState<string | null>(null);
  const form = useForm<CreateLinkForm, unknown, CreateLinkValues>({
    resolver: zodResolver(createLinkSchema),
    defaultValues: { originalUrl: '', alias: '', title: '' },
  });
  const {
    control,
    register,
    handleSubmit,
    reset,
    setError: setFieldError,
    formState: { errors, isSubmitting },
  } = form;
  const retryRef = useReturnFocus(error !== null && !isSubmitting);

  useEffect(() => {
    if (dialog.open) {
      reset();
      setError(null);
    }
  }, [dialog.open, reset]);

  const onSubmit = handleSubmit(async (values) => {
    setError(null);
    try {
      const link = await linksApi.create({
        originalUrl: values.originalUrl,
        alias: values.alias || undefined,
        title: values.title || undefined,
      });
      onCreated(link);
      dialog.onOpenChange(false);
    } catch (e) {
      setError(applyLinkError(e, setFieldError, { url: 'originalUrl', alias: 'alias' }));
    }
  });

  return (
    <Dialog open={dialog.open} onOpenChange={dialog.onOpenChange}>
      <DialogContent onCloseAutoFocus={dialog.onCloseAutoFocus} data-testid="create-link-dialog">
        <DialogTitle>สร้างลิงก์ใหม่</DialogTitle>
        <DialogDescription>วางลิงก์ยาว แล้วเลือกชื่อสั้นเองได้ถ้าต้องการ</DialogDescription>
        <form onSubmit={onSubmit} noValidate className="mt-4 space-y-4">
          <FormField id="link-url" label="ลิงก์ปลายทาง" error={errors.originalUrl?.message}>
            <Input
              type="url"
              inputMode="url"
              autoComplete="off"
              placeholder="https://example.com/หน้าที่ยาวมาก"
              {...register('originalUrl')}
            />
          </FormField>
          <div className="space-y-1">
            <FormField
              id="link-alias"
              label="ชื่อลิงก์สั้น (ไม่บังคับ)"
              error={errors.alias?.message}
              hint="a-z, 0-9, - หรือ _ ยาว 3–32 ตัว เว้นว่างไว้ระบบจะสุ่มให้"
            >
              <Input
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                {...register('alias')}
              />
            </FormField>
            <AliasPreview control={control} />
          </div>
          <FormField id="link-title" label="ชื่อเรียก (ไม่บังคับ)" error={errors.title?.message}>
            <Input autoComplete="off" placeholder="เช่น โปรโมชันเดือนนี้" {...register('title')} />
          </FormField>
          <FormError message={error} />
          <DialogFooter>
            <Button variant="secondary" onClick={() => dialog.onOpenChange(false)}>
              ยกเลิก
            </Button>
            <Button ref={retryRef} type="submit" variant="accent" disabled={isSubmitting}>
              {isSubmitting ? 'กำลังสร้าง…' : 'สร้างลิงก์'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function EditLinkDialog({
  link,
  onSaved,
  ...dialog
}: DialogProps & { link: Link | null; onSaved: (link: Link) => void }) {
  const [error, setError] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    reset,
    setError: setFieldError,
    formState: { errors, isSubmitting },
  } = useForm<EditLinkForm, unknown, EditLinkValues>({
    resolver: zodResolver(editLinkSchema),
    defaultValues: { originalUrl: '', title: '' },
  });
  const retryRef = useReturnFocus(error !== null && !isSubmitting);

  useEffect(() => {
    if (dialog.open && link) {
      reset({ originalUrl: link.originalUrl, title: link.title });
      setError(null);
    }
  }, [dialog.open, link, reset]);

  const onSubmit = handleSubmit(async (values) => {
    if (!link) return;
    setError(null);
    // PATCH rejects an empty body, and a URL change counts toward the create quota: send changes only.
    const changes: { originalUrl?: string; title?: string } = {};
    if (values.originalUrl !== link.originalUrl) changes.originalUrl = values.originalUrl;
    if (values.title !== link.title) changes.title = values.title;
    if (Object.keys(changes).length === 0) {
      dialog.onOpenChange(false);
      return;
    }
    try {
      onSaved(await linksApi.update(link.id, changes));
      dialog.onOpenChange(false);
    } catch (e) {
      setError(applyLinkError(e, setFieldError, { url: 'originalUrl' }));
    }
  });

  return (
    <Dialog open={dialog.open} onOpenChange={dialog.onOpenChange}>
      <DialogContent onCloseAutoFocus={dialog.onCloseAutoFocus} data-testid="edit-link-dialog">
        <DialogTitle>แก้ไขลิงก์ {link?.code}</DialogTitle>
        <DialogDescription>ลิงก์สั้นเดิมยังใช้ได้ เปลี่ยนแค่ปลายทางหรือชื่อเรียก</DialogDescription>
        <form onSubmit={onSubmit} noValidate className="mt-4 space-y-4">
          <FormField id="edit-url" label="ลิงก์ปลายทาง" error={errors.originalUrl?.message}>
            <Input type="url" inputMode="url" autoComplete="off" {...register('originalUrl')} />
          </FormField>
          <FormField id="edit-title" label="ชื่อเรียก" error={errors.title?.message}>
            <Input autoComplete="off" {...register('title')} />
          </FormField>
          <FormError message={error} />
          <DialogFooter>
            <Button variant="secondary" onClick={() => dialog.onOpenChange(false)}>
              ยกเลิก
            </Button>
            <Button ref={retryRef} type="submit" disabled={isSubmitting}>
              {isSubmitting ? 'กำลังบันทึก…' : 'บันทึก'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
