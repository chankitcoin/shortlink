/**
 * What an error report may contain when Sentry is switched on (SENTRY_DSN), for web and api.
 *
 * An allow-list: the event is rebuilt from the few fields we need, so request data, cookies,
 * headers, user, IP, breadcrumbs, local variables and anything a later SDK adds never leave.
 * The error text is the only free-form part and goes through `redactText`.
 */
const MAX_TEXT = 500;

const RULES: readonly [RegExp, string][] = [
  [/\b[a-z][a-z0-9+.-]*:\/\/[^\s"'<>]+/gi, '[url]'],
  // Database and parser errors quote the offending value: user input.
  [/"[^"]*("|$)/g, '"[value]"'],
  [/\bbearer\s+\S+/gi, '[token]'],
  [
    /\b(\w*(?:password|passwd|token|secret|cookie|authorization|api_?key))\s*[:=]\s*[^\s,;]+/gi,
    '$1=[value]',
  ],
  [/[^\s@"'<>(),;:=]+@[^\s@"'<>(),;:]+/g, '[email]'],
  [/\b\d{1,3}(?:\.\d{1,3}){3}\b/g, '[ip]'],
  [/(?:[0-9a-f]{0,4}:){2,7}(?:[0-9a-f]{1,4}|\[ip\])?/gi, '[ip]'],
  // JWT parts, refresh/reset tokens, hashes, database ids.
  [/[\w-]{32,}|(?=[\w-]*\d)[\w-]{20,}/g, '[token]'],
];

export function redactText(text: string): string {
  // Cut first: the rules then run on a bounded string.
  return RULES.reduce((s, [pattern, by]) => s.replace(pattern, by), text.slice(0, MAX_TEXT));
}

interface Frame {
  filename?: string;
  function?: string;
  module?: string;
  lineno?: number;
  colno?: number;
  in_app?: boolean;
}

interface ReportEvent {
  exception?: {
    values?: {
      type?: string;
      value?: string;
      mechanism?: { type: string; handled?: boolean };
      stacktrace?: { frames?: Frame[] };
    }[];
  };
  message?: string;
  tags?: Record<string, unknown>;
  [field: string]: unknown;
}

const KEPT_FIELDS = ['event_id', 'timestamp', 'platform', 'level', 'environment', 'release'];
/** Set by our own code: the route pattern (`/links/:id`, never the real path) or the queue. */
const KEPT_TAGS = ['route', 'area'];

function pick(from: Record<string, unknown>, keys: string[]): Record<string, unknown> {
  return Object.fromEntries(keys.filter((k) => from[k] !== undefined).map((k) => [k, from[k]]));
}

/** Use as Sentry's `beforeSend`. */
export function minimalErrorEvent<E extends object>(event: E): E {
  const e = event as ReportEvent;
  const out: ReportEvent = pick(e, KEPT_FIELDS);
  // `infer_ip: never` tells Sentry not to store the address the report came from.
  out.sdk = {
    ...pick((e.sdk ?? {}) as Record<string, unknown>, ['name', 'version']),
    settings: { infer_ip: 'never' },
  };
  out.tags = pick(e.tags ?? {}, KEPT_TAGS);
  if (e.message) out.message = redactText(e.message);
  if (e.exception?.values) {
    out.exception = {
      values: e.exception.values.map((x) => ({
        type: x.type && /^[\w$.]{1,80}$/.test(x.type) ? x.type : 'Error',
        value: redactText(x.value ?? ''),
        ...(x.mechanism && {
          mechanism: { type: x.mechanism.type, handled: x.mechanism.handled },
        }),
        ...(x.stacktrace?.frames && {
          stacktrace: {
            frames: x.stacktrace.frames.map((f) => ({
              // In the browser this is a URL; its query can hold a reset token.
              filename: f.filename?.replace(/[?#].*$/, ''),
              function: f.function,
              module: f.module,
              lineno: f.lineno,
              colno: f.colno,
              in_app: f.in_app,
            })),
          },
        }),
      })),
    };
  }
  return out as E;
}

/** SDK switches: collect nothing automatically. `minimalErrorEvent` is the second barrier. */
export const COLLECT_NOTHING = {
  userInfo: false,
  cookies: false,
  httpHeaders: false,
  httpBodies: [],
  urlQueryParams: false,
};
