import { ConfigError, loadConfig } from '../src/config/app-config';

const base = {
  JWT_ACCESS_SECRET: 'a'.repeat(40),
  REFRESH_TOKEN_SECRET: 'b'.repeat(40),
  IP_HASH_SECRET: 'c'.repeat(40),
};

describe('HOST (address the API listens on)', () => {
  it("unset or blank keeps today's behaviour: no host, Node listens on every interface", () => {
    expect(loadConfig(base).host).toBeUndefined();
    expect(loadConfig({ ...base, HOST: '  ' }).host).toBeUndefined();
  });

  it('accepts an IP address or localhost', () => {
    expect(loadConfig({ ...base, HOST: '127.0.0.1' }).host).toBe('127.0.0.1');
    expect(loadConfig({ ...base, HOST: '::1' }).host).toBe('::1');
    expect(loadConfig({ ...base, HOST: 'localhost' }).host).toBe('localhost');
  });

  it.each(['127.0.0.1:4000', 'http://127.0.0.1', 'my host', '999.1.1.1'])(
    '%s stops the boot instead of silently listening somewhere else',
    (v) => {
      expect(() => loadConfig({ ...base, HOST: v })).toThrow(ConfigError);
    },
  );
});
