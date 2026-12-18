import type { Redis } from 'ioredis';
import { ConfigError } from '../src/config/config-error';
import { envInt } from '../src/config/env-number';
import { clientNetwork } from '../src/common/client-network';
import { RedirectRateLimiter } from '../src/redirect/redirect-rate-limit';

describe('envInt', () => {
  const read = (v?: string) => envInt('X', 7, { min: 0, max: 100 }, { X: v } as never);

  it('unset or blank → default; 0 only when written', () => {
    expect([read(), read(''), read('  '), read('0'), read(' 42 ')]).toEqual([7, 7, 7, 0, 42]);
  });

  it.each(['3OO', '-1', '1.5', '1e1', '101', 'NaN', 'Infinity'])('%s stops the boot', (v) => {
    expect(() => read(v)).toThrow(ConfigError);
  });
});

describe('REDIRECT_RATE_LIMIT', () => {
  const prev = process.env.REDIRECT_RATE_LIMIT;
  afterEach(() => {
    if (prev === undefined) delete process.env.REDIRECT_RATE_LIMIT;
    else process.env.REDIRECT_RATE_LIMIT = prev;
  });
  const make = (v: string) => {
    process.env.REDIRECT_RATE_LIMIT = v;
    return new RedirectRateLimiter({} as Redis);
  };

  it('a blank value keeps the default and a typo stops the boot; neither turns it off', () => {
    expect(make('').limit).toBe(300);
    expect(() => make('300/min')).toThrow(/REDIRECT_RATE_LIMIT/);
    expect(make('0').limit).toBe(0); // the documented off switch for load tests
  });
});

describe('clientNetwork', () => {
  it.each([
    ['203.0.113.7', '203.0.113.7'],
    ['::ffff:203.0.113.7', '203.0.113.7'],
    ['2001:db8:1:2:aaaa::1', '2001:db8:1:2::/64'],
    ['2001:db8:1:2::ffff', '2001:db8:1:2::/64'],
    ['unknown', 'unknown'],
  ])('%s → %s', (ip, net) => expect(clientNetwork(ip)).toBe(net));
});
