import { cn } from '@/lib/utils';

export function scorePassword(password: string): 0 | 1 | 2 | 3 | 4 {
  if (!password) return 0;
  let score = 0;
  if (password.length >= 10) score++;
  if (password.length >= 14) score++;
  if (/[a-z]/.test(password) && /[A-Z]/.test(password)) score++;
  if (/\d/.test(password) && /[^A-Za-z0-9]/.test(password)) score++;
  return Math.min(Math.max(score, 1), 4) as 1 | 2 | 3 | 4;
}

const LABELS = ['', 'อ่อน', 'พอใช้', 'ดี', 'แข็งแรง'] as const;
const COLORS = ['', 'bg-destructive', 'bg-warning', 'bg-accent-text', 'bg-success'] as const;

/** Strength meter: bars plus a text label, never colour alone (design rule). */
export function PasswordStrength({ password }: { password: string }) {
  const score = scorePassword(password);
  if (!score) return null;
  return (
    <div className="flex items-center gap-2" aria-live="polite">
      <div className="flex gap-1" aria-hidden="true">
        {[1, 2, 3, 4].map((i) => (
          <span
            key={i}
            className={cn('h-1.5 w-8 rounded-full bg-border', i <= score && COLORS[score])}
          />
        ))}
      </div>
      <span>ความแข็งแรง: {LABELS[score]}</span>
    </div>
  );
}
