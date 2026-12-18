import { useEffect, useRef } from 'react';

/**
 * Puts the keyboard focus back on a button each time `ready` turns true: the request is over and
 * the button can be used again. A button that was disabled while sending, or a captcha that was
 * removed, drops the focus to <body>. If the user has moved somewhere else in the meantime, the
 * focus stays there.
 */
export function useReturnFocus(ready: boolean) {
  const ref = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (ready && document.activeElement === document.body) ref.current?.focus();
  }, [ready]);
  return ref;
}
