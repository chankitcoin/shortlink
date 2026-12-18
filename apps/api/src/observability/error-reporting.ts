import { COLLECT_NOTHING, minimalErrorEvent } from '@shortlink/shared';
import type { NodeOptions } from '@sentry/node';

type Sentry = typeof import('@sentry/node');
let sentry: Sentry | undefined;

/**
 * Error reporting to Sentry, only when SENTRY_DSN is set. Without it the SDK is not even loaded
 * and `reportError` does nothing. Errors only: no tracing, sessions, logs or breadcrumbs.
 */
export async function initErrorReporting(
  env: NodeJS.ProcessEnv = process.env,
  transport?: NodeOptions['transport'],
): Promise<boolean> {
  if (!env.SENTRY_DSN) return false;
  const sdk = await import('@sentry/node');
  sdk.init({
    dsn: env.SENTRY_DSN,
    environment: env.SENTRY_ENVIRONMENT || env.NODE_ENV || 'development',
    release: env.SENTRY_RELEASE || undefined,
    // The defaults would hook into HTTP, the console (the dev mailer prints addresses) and more.
    defaultIntegrations: false,
    integrations: [
      sdk.onUncaughtExceptionIntegration(),
      // strict: report, then still crash, as Node does without Sentry.
      sdk.onUnhandledRejectionIntegration({ mode: 'strict' }),
      sdk.linkedErrorsIntegration(),
      sdk.dedupeIntegration(),
    ],
    enableOpenTelemetrySetup: false,
    enableRuntimeChannelInjection: false,
    maxBreadcrumbs: 0,
    dataCollection: COLLECT_NOTHING,
    beforeSend: minimalErrorEvent,
    ...(transport && { transport }),
  });
  sentry = sdk;
  return true;
}

/** Tags must be constants or route patterns, never user input. */
export function reportError(error: unknown, tags: { route?: string; area?: string } = {}): void {
  sentry?.captureException(error, { tags });
}

export async function stopErrorReporting(): Promise<void> {
  await sentry?.close(2000);
  sentry = undefined;
}
