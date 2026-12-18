import {
  dedupeIntegration,
  globalHandlersIntegration,
  init,
  linkedErrorsIntegration,
} from '@sentry/browser';
import { COLLECT_NOTHING, minimalErrorEvent } from '@shortlink/shared';

/** Loaded by instrumentation-client.ts only when NEXT_PUBLIC_SENTRY_DSN is set. */
export function startErrorReporting(dsn: string): void {
  init({
    dsn,
    environment: process.env.NEXT_PUBLIC_SENTRY_ENVIRONMENT || process.env.NODE_ENV,
    // Uncaught errors only: no session pings, breadcrumbs (clicks, URLs), tracing or replay.
    defaultIntegrations: false,
    integrations: [globalHandlersIntegration(), linkedErrorsIntegration(), dedupeIntegration()],
    maxBreadcrumbs: 0,
    dataCollection: COLLECT_NOTHING,
    beforeSend: minimalErrorEvent,
  });
}
