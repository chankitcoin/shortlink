'use client';

import { useRef, useState } from 'react';
import { FormField } from '@/components/form-field';
import { PasswordInput } from '@/components/password-input';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { FormError } from '@/features/auth/form-error';
import { ApiError } from '@/lib/api/client';
import { useAuth } from '@/lib/auth/auth-provider';
import { passwordLockedTh } from '@/lib/errors';
import { useReturnFocus } from '@/lib/use-return-focus';

const CONFIRM_WORD = 'ลบ';

/** flows.md §4: password → dialog (type "ลบ") → signed out → landing page with a confirmation. */
export function DeleteAccountCard() {
  const { deleteAccount } = useAuth();
  const passwordRef = useRef<HTMLInputElement>(null);
  const [password, setPassword] = useState('');
  const [passwordError, setPasswordError] = useState<string>();
  const [open, setOpen] = useState(false);
  const [word, setWord] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const retryRef = useReturnFocus(error !== null && !busy);

  const askToConfirm = (event: React.FormEvent) => {
    event.preventDefault();
    if (!password) {
      setPasswordError('กรุณากรอกรหัสผ่าน');
      passwordRef.current?.focus();
      return;
    }
    setPasswordError(undefined);
    setWord('');
    setError(null);
    setOpen(true);
  };

  const remove = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy || word.trim() !== CONFIRM_WORD) return;
    setBusy(true);
    setError(null);
    try {
      // RequireAuth goes to the landing page once the status is 'deleted'.
      await deleteAccount(password);
    } catch (e) {
      if (e instanceof ApiError && e.code === 'INVALID_CREDENTIALS') {
        // Own text: the shared one talks about email and the login lock.
        setPasswordError('รหัสผ่านไม่ถูกต้อง บัญชียังไม่ถูกลบ');
        setOpen(false);
      } else if (e instanceof ApiError && e.code === 'ACCOUNT_LOCKED') {
        setError(`${passwordLockedTh('ลบบัญชี', e.retryAfter)} บัญชียังไม่ถูกลบ`);
      } else {
        setError(e instanceof ApiError ? e.messageTh : 'ลบบัญชีไม่สำเร็จ กรุณาลองใหม่');
      }
      setBusy(false);
    }
  };

  return (
    <Card className="border-destructive">
      <section aria-labelledby="delete-account-title" className="space-y-4">
        <div className="space-y-2">
          <h2 id="delete-account-title" className="text-lg font-semibold text-destructive">
            ลบบัญชี
          </h2>
          <p>ลบบัญชีและข้อมูลทั้งหมดถาวร กู้คืนไม่ได้</p>
          <ul className="list-disc space-y-1 pl-5 text-muted-foreground">
            <li>ลิงก์สั้นทุกลิงก์ของคุณจะใช้งานไม่ได้ รวมถึง QR Code ที่แชร์ไปแล้ว</li>
            <li>สถิติและข้อมูลคลิกทั้งหมดจะถูกลบ</li>
            <li>ชื่อลิงก์ที่เคยใช้จะนำกลับมาใช้ใหม่ไม่ได้ แม้สมัครใหม่</li>
          </ul>
        </div>
        <form onSubmit={askToConfirm} noValidate className="max-w-md space-y-4">
          <FormField id="delete-password" label="ยืนยันด้วยรหัสผ่าน" error={passwordError}>
            <PasswordInput
              ref={passwordRef}
              autoComplete="current-password"
              maxLength={128}
              value={password}
              onChange={(e) => {
                setPassword(e.target.value);
                setPasswordError(undefined);
              }}
            />
          </FormField>
          <Button
            type="submit"
            variant="secondary"
            className="w-full border-destructive text-destructive sm:w-auto"
          >
            ลบบัญชีของฉัน
          </Button>
        </form>
      </section>

      <Dialog open={open} onOpenChange={(next) => !busy && setOpen(next)}>
        <DialogContent
          role="alertdialog"
          data-testid="delete-account-dialog"
          onCloseAutoFocus={(event) => {
            // No Radix trigger here (a form opens it): go back to the password, where errors show.
            event.preventDefault();
            passwordRef.current?.focus();
          }}
        >
          <DialogTitle>ลบบัญชีถาวร?</DialogTitle>
          <DialogDescription>ลิงก์ สถิติ และข้อมูลบัญชีจะถูกลบทันที และกู้คืนไม่ได้</DialogDescription>
          <form onSubmit={remove} noValidate className="mt-4 space-y-3">
            <FormField id="delete-confirm" label={`พิมพ์คำว่า "${CONFIRM_WORD}" เพื่อยืนยัน`}>
              <Input
                autoComplete="off"
                value={word}
                onChange={(e) => setWord(e.target.value)}
                autoFocus
              />
            </FormField>
            <FormError message={error} />
            <DialogFooter>
              <Button variant="secondary" onClick={() => setOpen(false)} disabled={busy}>
                ยกเลิก
              </Button>
              <Button
                ref={retryRef}
                type="submit"
                variant="destructive"
                disabled={busy || word.trim() !== CONFIRM_WORD}
              >
                {busy ? 'กำลังลบ…' : 'ลบบัญชีถาวร'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
