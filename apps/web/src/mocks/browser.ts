import { setupWorker } from 'msw/browser';
import { faultHandler } from './faults';
import { handlers } from './handlers';

/** faultHandler goes first so E2E can force errors/delays (see faults.ts); it falls through otherwise. */
export const worker = setupWorker(faultHandler, ...handlers);
