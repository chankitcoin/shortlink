'use client';

import { useEffect, useState } from 'react';
import { API_MOCKING } from '@/lib/env';

/** Starts MSW before rendering when NEXT_PUBLIC_API_MOCKING=enabled (until the real Auth API is ready). */
export function MockProvider({ children }: { children: React.ReactNode }) {
  const [ready, setReady] = useState(!API_MOCKING);

  useEffect(() => {
    if (!API_MOCKING) return;
    let active = true;
    void import('./browser')
      .then(({ worker }) => worker.start({ onUnhandledFrame: 'bypass', quiet: true }))
      .then(() => active && setReady(true));
    return () => {
      active = false;
    };
  }, []);

  return ready ? children : null;
}
