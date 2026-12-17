import { Ban, CircleCheck, CirclePause, ShieldAlert } from 'lucide-react';
import type { Link } from '@/lib/api/links';
import { cn } from '@/lib/utils';

type View = { label: string; hint: string; className: string; Icon: typeof CircleCheck };

/** Precedence: blocked > flagged > turned off > active. Text + icon, never colour alone. */
export function linkStatusView(link: Pick<Link, 'status' | 'isActive'>): View {
  if (link.status === 'blocked') {
    return {
      label: 'ถูกระงับ',
      hint: 'ระบบระงับลิงก์นี้เพราะปลายทางไม่ปลอดภัย ผู้เข้าชมจะเปิดไม่ได้',
      className: 'border-destructive text-destructive',
      Icon: Ban,
    };
  }
  if (link.status === 'flagged') {
    return {
      label: 'รอตรวจสอบ',
      hint: 'ระบบยังตรวจความปลอดภัยไม่เสร็จ ผู้เข้าชมจะเห็นหน้าเตือนก่อนไปต่อ',
      className: 'border-destructive text-destructive',
      Icon: ShieldAlert,
    };
  }
  if (!link.isActive) {
    return {
      label: 'ปิดใช้งาน',
      hint: 'คุณปิดลิงก์นี้ไว้ ผู้เข้าชมจะเปิดไม่ได้จนกว่าจะเปิดใช้งานอีกครั้ง',
      className: 'border-warning text-warning',
      Icon: CirclePause,
    };
  }
  return {
    label: 'ใช้งาน',
    hint: 'ลิงก์ทำงานปกติ',
    className: 'border-success text-success',
    Icon: CircleCheck,
  };
}

export function LinkStatusBadge({
  link,
  className,
}: {
  link: Pick<Link, 'status' | 'isActive'>;
  className?: string;
}) {
  const { label, hint, className: tone, Icon } = linkStatusView(link);
  return (
    <span
      title={hint}
      className={cn(
        'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-medium whitespace-nowrap',
        tone,
        className,
      )}
    >
      <Icon className="size-3.5" aria-hidden="true" />
      {label}
    </span>
  );
}
