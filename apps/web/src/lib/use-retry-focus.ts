import { useEffect, useRef } from 'react';

/**
 * Puts the keyboard focus on the retry button once a request has failed. A button that was disabled
 * while sending, or a captcha that was removed, drops the focus to <body>. If the user has moved
 * somewhere else in the meantime, the focus stays there.
 */
export function useRetryFocus(failed: boolean) {
  const ref = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (failed && document.activeElement === document.body) ref.current?.focus();
  }, [failed]);
  return ref;
}
