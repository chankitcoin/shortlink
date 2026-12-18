'use client';

import { useEffect, useState } from 'react';
import { useWatch, type Control } from 'react-hook-form';
import { isValidAlias, normalizeCode } from '@shortlink/shared';
import type { CreateLinkForm, CreateLinkValues } from './schemas';

/** Pause in typing before a screen reader hears the preview. */
export const ANNOUNCE_DELAY_MS = 800;

/** Shows the short link as it will be saved (lower-case) while the alias is being typed. */
export function AliasPreview({
  control,
}: {
  control: Control<CreateLinkForm, unknown, CreateLinkValues>;
}) {
  const alias = useWatch({ control, name: 'alias' });
  // The API builds shortUrl from APP_URL, which is this site's own origin (its Origin check requires it).
  const base = `${window.location.origin}/`;
  const code = isValidAlias(alias) ? normalizeCode(alias) : '';

  const [announced, setAnnounced] = useState('');
  useEffect(() => {
    setAnnounced('');
    if (!code) return;
    const timer = setTimeout(() => setAnnounced(`ลิงก์สั้นจะเป็น ${base}${code}`), ANNOUNCE_DELAY_MS);
    return () => clearTimeout(timer);
  }, [base, code]);

  return (
    <>
      {/* Changes on every key, so it is hidden from screen readers; the status below speaks instead. */}
      <p
        aria-hidden="true"
        data-testid="alias-preview"
        className="text-xs break-all text-muted-foreground"
      >
        ลิงก์สั้น: {base}
        <span className="font-medium text-foreground">{code || '…'}</span>
      </p>
      <p role="status" className="sr-only">
        {announced}
      </p>
    </>
  );
}
