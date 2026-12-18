import { test } from 'node:test';
import assert from 'node:assert/strict';
import { minimalErrorEvent, redactText } from '../src/error-report.ts';

const SECRETS: Record<string, string> = {
  email: 'somchai.j+x@example.co.th',
  ipv4: '203.0.113.77',
  ipv6: '2001:db8:1:2:3:4:5:6',
  ipv6short: '2001:db8::7',
  mapped: '::ffff:203.0.113.77',
  jwt: 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiI2NjUifQ.c2lnbmF0dXJlLXNpZ25hdHVyZQ',
  token: 'Zk3v9QmW1xTtY7pLr0aBcDeFgHiJkLmNoPqRsTuVwXy',
  objectId: '665f1c2ab7e4d90012ab34cd',
  resetUrl: 'https://s.example/auth/reset-password?token=abc123',
  mongoUri: 'mongodb://root:hunter2@db.internal:27017/x',
};

test('redactText removes personal data and secrets wherever they stand', () => {
  for (const [name, secret] of Object.entries(SECRETS)) {
    for (const text of [secret, `failed for ${secret}: no`, `a=${secret}`, `(${secret})`]) {
      assert.ok(!redactText(text).includes(secret), `${name}: ${redactText(text)}`);
    }
  }
  for (const text of [
    'password=hunter2',
    'refresh_token: hunter2',
    'Authorization: Bearer hunter2',
  ]) {
    assert.ok(!redactText(text).includes('hunter2'), redactText(text));
  }
  const dup = 'E11000 duplicate key error dup key: { alias: "my-private-name" }';
  assert.ok(!redactText(dup).includes('my-private-name'));
  // Cut in the middle of a quoted value.
  assert.ok(!redactText(`bad value "${'secret words '.repeat(80)}"`).includes('secret words'));
});

test('redactText keeps ordinary error text readable', () => {
  for (const text of [
    "Cannot read properties of undefined (reading 'status')",
    'connect ECONNREFUSED',
    'Minified React error #418',
  ]) {
    assert.equal(redactText(text), text);
  }
});

test('minimalErrorEvent keeps the stack and drops everything else', () => {
  const s = SECRETS;
  const out = minimalErrorEvent({
    event_id: 'e1',
    level: 'error',
    platform: 'node',
    server_name: 'host-1',
    user: { ip_address: s.ipv4, email: s.email },
    request: { url: s.resetUrl, cookies: { refresh_token: s.token }, data: 'hunter2' },
    breadcrumbs: [{ message: s.email }],
    extra: { a: s.token },
    contexts: { c: { a: s.ipv4 } },
    tags: { route: 'POST /links/:id', url: s.resetUrl },
    sdk: { name: 'x', version: '1', settings: { infer_ip: 'auto' } },
    exception: {
      values: [
        {
          type: 'TypeError',
          value: `boom ${s.email}`,
          mechanism: { type: 'generic', handled: false, data: { a: s.token } },
          stacktrace: {
            frames: [{ filename: s.resetUrl, function: 'f', lineno: 3, vars: { a: s.token } }],
          },
        },
      ],
    },
  });
  assert.deepEqual(JSON.parse(JSON.stringify(out)), {
    event_id: 'e1',
    level: 'error',
    platform: 'node',
    sdk: { name: 'x', version: '1', settings: { infer_ip: 'never' } },
    tags: { route: 'POST /links/:id' },
    exception: {
      values: [
        {
          type: 'TypeError',
          value: 'boom [email]',
          mechanism: { type: 'generic', handled: false },
          stacktrace: {
            frames: [
              { filename: 'https://s.example/auth/reset-password', function: 'f', lineno: 3 },
            ],
          },
        },
      ],
    },
  });
});
