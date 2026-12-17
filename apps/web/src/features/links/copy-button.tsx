'use client';

import { useEffect, useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { Button, type ButtonProps } from '@/components/ui/button';

/** Copies `text`; the result is announced through a polite live region. */
export function CopyButton({
  text,
  label = 'คัดลอก',
  srLabel,
  iconOnly = false,
  ...props
}: { text: string; label?: string; srLabel?: string; iconOnly?: boolean } & ButtonProps) {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle');

  useEffect(() => {
    if (state === 'idle') return;
    const timer = setTimeout(() => setState('idle'), 2000);
    return () => clearTimeout(timer);
  }, [state]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setState('copied');
    } catch {
      setState('failed');
    }
  };

  const Icon = state === 'copied' ? Check : Copy;
  const visible = state === 'copied' ? 'คัดลอกแล้ว' : label;
  return (
    <>
      <Button
        variant="secondary"
        size={iconOnly ? 'icon' : 'sm'}
        onClick={copy}
        aria-label={iconOnly ? (srLabel ?? label) : srLabel}
        {...props}
      >
        <Icon aria-hidden="true" />
        {!iconOnly && visible}
      </Button>
      <span role="status" aria-live="polite" className="sr-only">
        {state === 'copied' && 'คัดลอกลิงก์แล้ว'}
        {state === 'failed' && 'คัดลอกไม่สำเร็จ กรุณาคัดลอกเอง'}
      </span>
    </>
  );
}
