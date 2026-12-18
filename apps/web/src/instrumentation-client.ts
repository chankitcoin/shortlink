// Runs in the browser before the app starts. No DSN = the SDK is never downloaded, nothing is sent.
const dsn = process.env.NEXT_PUBLIC_SENTRY_DSN;
if (dsn) void import('./lib/error-reporting').then((m) => m.startErrorReporting(dsn));
