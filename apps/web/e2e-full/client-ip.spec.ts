import { expect, test } from '@playwright/test';
import { apiToken, bearer, newAlias, ownClientIp, verifiedUser } from './helpers';

/**
 * The visitor's IP through the real Next rewrites to the real API (TRUST_PROXY=loopback), with the
 * headers Cloudflare sends through the tunnel: the visitor's address is appended as the LAST
 * X-Forwarded-For entry, whatever the visitor wrote stays in front of it (docs/DEPLOY.md, "Client IP
 * and TRUST_PROXY"). HTTP only, so it runs in one project.
 */
test.use({ extraHTTPHeaders: ownClientIp });

test.beforeEach(() => {
  test.skip(test.info().project.name !== 'fullstack', 'HTTP-only checks, one project is enough');
});

const viaCloudflare = (ip: string, spoof?: string) => ({
  'X-Forwarded-For': spoof ? `${spoof}, ${ip}` : ip,
  'CF-Connecting-IP': ip,
});
/** Fresh addresses per run: limits from a retry must not count. Never routed (RFC 2544, RFC 3849). */
const byte = () => Math.floor(Math.random() * 256);
const v4 = () => `198.19.${byte()}.${byte()}`;
const v6 = () => `2001:db8:${byte().toString(16)}:${byte().toString(16)}${byte().toString(16)}::7`;

for (const [family, visitor] of [
  ['IPv4', v4],
  ['IPv6', v6],
] as const) {
  test(`/api/*: ${family} visitors are limited one by one, invented headers change nothing`, async ({
    request,
  }) => {
    const login = async (headers: Record<string, string>) =>
      (
        await request.post('/api/v1/auth/login', {
          headers,
          data: { email: `e2e-${Math.random()}@example.com`, password: 'a-wrong-guess' },
        })
      ).status();
    const attacker = visitor();
    for (let i = 0; i < 10; i++) {
      expect(await login(viaCloudflare(attacker, `203.0.113.${i}`))).toBe(401);
    }
    expect(await login(viaCloudflare(attacker, '203.0.113.99'))).toBe(429);
    expect(await login(viaCloudflare(attacker, '127.0.0.1'))).toBe(429);
    expect(await login(viaCloudflare(visitor()))).toBe(401);
  });
}

test('/:code: the redirect limit follows the real address', async ({ request }) => {
  const user = await verifiedUser(request, 'client-ip');
  const auth = bearer(await apiToken(request, user));
  const alias = newAlias('ip');
  const made = await request.post('/api/v1/links', {
    headers: auth,
    data: { originalUrl: 'http://dest.e2e.test/landing', alias },
  });
  expect(made.status(), await made.text()).toBe(201);
  const visit = async (headers: Record<string, string>) =>
    (await request.get(`/${alias}`, { headers, maxRedirects: 0 })).status();

  const [first, second] = [v4(), v6()];
  for (let i = 0; i < 4; i++) {
    expect(await visit(viaCloudflare(first, `203.0.113.${i}`))).toBe(302);
  }
  expect(await visit(viaCloudflare(second))).toBe(302);

  // 300 per minute per visitor (REDIRECT_RATE_LIMIT): the invented addresses share one limit.
  const codes: number[] = [];
  for (let i = 0; i < 300; i += 25) {
    const batch = Array.from({ length: 25 }, (_, j) =>
      visit(viaCloudflare(first, `203.0.${i}.${j}`)),
    );
    codes.push(...(await Promise.all(batch)));
  }
  expect(codes.filter((c) => c === 302)).toHaveLength(296);
  expect(codes.filter((c) => c === 429)).toHaveLength(4);
  expect(await visit(viaCloudflare(second))).toBe(302);
});
