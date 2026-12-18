'use client';

import { CircleAlert, CircleCheck } from 'lucide-react';
import { Card } from '@/components/ui/card';
import { useAuth } from '@/lib/auth/auth-provider';
import { bangkokDate, formatLongDate } from '@/lib/dates';
import { DeleteAccountCard } from './delete-account-card';
import { ThemePicker } from './theme-picker';

/** Account info is read-only: the API has no endpoint to change it. */
export function SettingsView() {
  const { user } = useAuth();
  if (!user) return null;
  const VerifiedIcon = user.emailVerified ? CircleCheck : CircleAlert;

  return (
    <div className="max-w-2xl space-y-5">
      <h1 className="text-2xl font-semibold">ตั้งค่า</h1>

      <Card>
        <section aria-labelledby="profile-title" className="space-y-4">
          <h2 id="profile-title" className="text-lg font-semibold">
            โปรไฟล์
          </h2>
          <dl className="space-y-4">
            <Info label="ชื่อ">{user.name}</Info>
            <Info label="อีเมล">
              {user.email}
              <span
                className={`mt-1 flex items-center gap-1.5 text-sm ${user.emailVerified ? 'text-success' : 'text-warning'}`}
              >
                <VerifiedIcon className="size-4 shrink-0" aria-hidden="true" />
                {user.emailVerified ? 'ยืนยันแล้ว' : 'ยังไม่ได้ยืนยัน'}
              </span>
            </Info>
            <Info label="สมัครเมื่อ">{formatLongDate(bangkokDate(new Date(user.createdAt)))}</Info>
          </dl>
          <ThemePicker />
        </section>
      </Card>

      <DeleteAccountCard />
    </div>
  );
}

function Info({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1">
      <dt className="text-sm font-medium">{label}</dt>
      <dd className="min-h-11 rounded-lg bg-secondary px-3 py-2 break-words">{children}</dd>
    </div>
  );
}
