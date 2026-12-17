import { http, HttpResponse, delay } from 'msw';
import type { ErrorCode } from '@shortlink/shared';

/**
 * Mock-only fault injection for E2E: set localStorage[FAULTS_KEY] to a JSON list of faults
 * to make matching API calls slow and/or fail. Calls that match no fault go to the normal mocks.
 */
export const FAULTS_KEY = 'msw:faults';

export interface Fault {
  /** RegExp tested against the API path after /api/v1, e.g. "^/links$" or "^/stats/overview$". */
  path: string;
  method?: string;
  /** Wait this long first (ms). */
  delayMs?: number;
  /** Then answer with this HTTP status; omit to only delay. */
  status?: number;
  code?: ErrorCode;
}

function readFaults(): Fault[] {
  try {
    const raw = globalThis.localStorage?.getItem(FAULTS_KEY);
    return raw ? (JSON.parse(raw) as Fault[]) : [];
  } catch {
    return [];
  }
}

/** Only API calls: page navigations such as /app/links must never match. */
export const faultHandler = http.all('*/api/v1/*', async ({ request }) => {
  const pathname = new URL(request.url).pathname.replace(/^.*?\/api\/v1/, '');
  const fault = readFaults().find(
    (f) => (!f.method || f.method === request.method) && new RegExp(f.path).test(pathname),
  );
  if (!fault) return undefined;
  if (fault.delayMs) await delay(fault.delayMs);
  if (!fault.status) return undefined;
  const code = fault.code ?? 'INTERNAL_ERROR';
  return HttpResponse.json({ error: { code, message: code } }, { status: fault.status });
});
