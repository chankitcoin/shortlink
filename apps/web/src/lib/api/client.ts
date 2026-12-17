import { ERROR_CODES, type ErrorCode } from '@shortlink/shared';
import { API_BASE } from '@/lib/env';
import { NETWORK_ERROR_TH, errorMessageTh, rateLimitedTh } from '@/lib/errors';

/** Error from the API (`{ error: { code, message } }`) or the network (`code = NETWORK`). */
export class ApiError extends Error {
  constructor(
    readonly code: ErrorCode | 'NETWORK',
    readonly status: number,
    message: string,
    /** Seconds from the Retry-After header (429), when present. */
    readonly retryAfter?: number,
  ) {
    super(message);
    this.name = 'ApiError';
  }

  /** Message to show the user, in Thai. */
  get messageTh(): string {
    if (this.code === 'NETWORK') return NETWORK_ERROR_TH;
    if (this.code === 'RATE_LIMITED' && this.retryAfter) return rateLimitedTh(this.retryAfter);
    return errorMessageTh(this.code);
  }
}

// Access token lives in memory only (never localStorage/cookies), see ARCHITECTURE §4.
let accessToken: string | null = null;
let refreshing: Promise<string | null> | null = null;
const unauthorizedListeners = new Set<() => void>();

export function getAccessToken() {
  return accessToken;
}

export function setAccessToken(token: string | null) {
  accessToken = token;
}

/** Called when the session cannot be refreshed (refresh cookie missing, expired or revoked). */
export function onUnauthorized(listener: () => void) {
  unauthorizedListeners.add(listener);
  return () => unauthorizedListeners.delete(listener);
}

function isErrorCode(value: unknown): value is ErrorCode {
  return typeof value === 'string' && (ERROR_CODES as readonly string[]).includes(value);
}

async function toApiError(res: Response): Promise<ApiError> {
  let code: ErrorCode = res.status >= 500 ? 'INTERNAL_ERROR' : 'VALIDATION_ERROR';
  if (res.status === 401) code = 'UNAUTHORIZED';
  if (res.status === 429) code = 'RATE_LIMITED';
  let message = res.statusText;
  try {
    const body = (await res.json()) as { error?: { code?: unknown; message?: unknown } };
    if (isErrorCode(body.error?.code)) code = body.error.code;
    if (typeof body.error?.message === 'string') message = body.error.message;
  } catch {
    // Body was not JSON; keep the code derived from the status.
  }
  const retry = Number(res.headers.get('Retry-After'));
  return new ApiError(code, res.status, message, retry > 0 ? retry : undefined);
}

async function rawFetch(path: string, init: RequestInit): Promise<Response> {
  try {
    return await fetch(`${API_BASE}${path}`, { ...init, credentials: 'include' });
  } catch {
    throw new ApiError('NETWORK', 0, 'Network error');
  }
}

/**
 * Rotate the refresh cookie and store the new access token.
 * Concurrent callers share one request, so a 401 burst never triggers refresh-token reuse detection.
 */
export function refreshAccessToken(): Promise<string | null> {
  refreshing ??= (async () => {
    try {
      const res = await rawFetch('/auth/refresh', { method: 'POST' });
      if (!res.ok) {
        setAccessToken(null);
        return null;
      }
      const body = (await res.json()) as { accessToken: string };
      setAccessToken(body.accessToken);
      return body.accessToken;
    } catch {
      return null;
    } finally {
      refreshing = null;
    }
  })();
  return refreshing;
}

export interface RequestOptions {
  method?: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  body?: unknown;
  /** Send the access token and refresh it once on 401. Default true. */
  auth?: boolean;
  signal?: AbortSignal;
}

/** Fetch with the access token and one refresh-and-retry on 401. Throws ApiError when not ok. */
async function authedFetch(
  path: string,
  options: RequestOptions,
  accept: string,
): Promise<Response> {
  const { method = 'GET', body, auth = true, signal } = options;

  const send = () => {
    const headers: Record<string, string> = { Accept: accept };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (auth && accessToken) headers.Authorization = `Bearer ${accessToken}`;
    return rawFetch(path, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal,
    });
  };

  let res = await send();
  if (res.status === 401 && auth) {
    const token = await refreshAccessToken();
    if (!token) {
      unauthorizedListeners.forEach((listener) => listener());
      throw await toApiError(res);
    }
    res = await send();
  }
  if (!res.ok) throw await toApiError(res);
  return res;
}

export async function apiRequest<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const res = await authedFetch(path, options, 'application/json');
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

/** Binary response (e.g. QR image) that needs the access token, so it cannot be a plain <img src>. */
export async function apiBlob(path: string, options: RequestOptions = {}): Promise<Blob> {
  const res = await authedFetch(path, options, '*/*');
  return res.blob();
}
