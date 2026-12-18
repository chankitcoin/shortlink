# @shortlink/web

Next.js 15 (App Router) + Tailwind v4 + shadcn/ui. Design: `docs/design/` (tokens copied to `src/app/tokens.css`).

## Run

```bash
# UI only, Auth API mocked in the browser by MSW (demo@example.com / demo-password-123)
NEXT_PUBLIC_API_MOCKING=enabled npm run dev -w @shortlink/web

# Against the real API (Next rewrites /api/v1/* to API_URL)
API_URL=<api-origin> npm run dev -w @shortlink/web
```

| Variable                         | Purpose                                                              |
| -------------------------------- | -------------------------------------------------------------------- |
| `NEXT_PUBLIC_API_BASE`           | API base for the browser. Default `/api/v1` (same origin).           |
| `API_URL`                        | Server-side rewrite target for `/api/v1/*`.                          |
| `NEXT_PUBLIC_API_MOCKING`        | `enabled` starts MSW (`src/mocks`). Never in production.             |
| `NEXT_PUBLIC_TURNSTILE_SITE_KEY` | Public sitekey. Dev falls back to Cloudflare's always-pass test key. |

## Routes

- Public: `/`, `/login`, `/register`, `/auth/verify-email`, `/auth/forgot-password`, `/auth/reset-password`
- Signed in (client guard `RequireAuth`): `/app`, `/app/links`, `/app/settings`
- Email links must point to `/auth/verify-email?token=…` and `/auth/reset-password?token=…`.
  They live under `/auth` because `auth` is a reserved alias, so they can never clash with a short code.

## Auth

- Access token in memory only. On 401 the client calls `POST /auth/refresh` once (cookie, `credentials: 'include'`) and retries.
- The refresh cookie is scoped to `/api/v1/auth`, so the server cannot see it on page requests; the guard runs in the browser. The API still checks every call.

## Tests

```bash
npm test -w @shortlink/web                  # Vitest + Testing Library (MSW in Node)
npx playwright install chromium             # once
npm run test:e2e -w @shortlink/web          # production build + MSW, light/dark/mobile-dark
# Use installed Chrome instead: PW_CHANNEL=chrome
# Screenshots of both themes: SCREENSHOT_DIR=/tmp/shots npx playwright test --project=shots
```

Turnstile is stubbed in E2E (`e2e/fixtures.ts`), so tests need no network. The stub's token names the form's
`action`, and the full-stack API accepts it only for that action.
