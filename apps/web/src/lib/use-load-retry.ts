import { useEffect, useRef } from 'react';

/**
 * Keeps the keyboard place over a "ลองใหม่" button that disappears while loading. `holdRef` (needs
 * `tabIndex={-1}`) takes the focus as soon as the button is used. Once the request is over:
 * - failed again: the focus goes back to "ลองใหม่" (`retryRef`);
 * - worked: it goes to the first `resultSelector` match inside the holder, or stays on the holder.
 * If the user has moved somewhere else in the meantime, or never pressed "ลองใหม่", nothing moves.
 */
export function useLoadRetry<T extends HTMLElement>(
  status: 'loading' | 'success' | 'error',
  reload: () => void,
  resultSelector?: string,
) {
  const holdRef = useRef<T>(null);
  const retryRef = useRef<HTMLButtonElement>(null);
  const retrying = useRef(false);

  const retry = () => {
    retrying.current = true;
    holdRef.current?.focus();
    reload();
  };

  useEffect(() => {
    if (status === 'loading' || !retrying.current) return;
    retrying.current = false;
    const hold = holdRef.current;
    if (!hold || document.activeElement !== hold) return;
    if (status === 'error') retryRef.current?.focus();
    else if (resultSelector) hold.querySelector<HTMLElement>(resultSelector)?.focus();
  }, [status, resultSelector]);

  return { holdRef, retryRef, retry };
}
