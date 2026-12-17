import { assertProjectMongoUri } from '../src/database/safe-uri';

describe('assertProjectMongoUri (seed guard)', () => {
  const prevCI = process.env.GITHUB_ACTIONS;
  beforeEach(() => {
    delete process.env.GITHUB_ACTIONS;
  });
  afterAll(() => {
    process.env.GITHUB_ACTIONS = prevCI;
  });

  it('accepts a project DB on a non-default local port', () => {
    expect(assertProjectMongoUri('mongodb://127.0.0.1:27018/shortlink_dev')).toBeTruthy();
  });

  it.each([
    [undefined, /not set/],
    ['mongodb://127.0.0.1:27017/shortlink_dev', /27017/],
    ['mongodb://localhost/shortlink_dev', /27017/],
    ['mongodb://127.0.0.1:27018/openbot', /openbot/],
    ['mongodb://127.0.0.1:27018/admin', /shortlink/],
    ['mongodb://127.0.0.1:27018/', /shortlink/],
  ])('refuses %s', (uri, why) => {
    expect(() => assertProjectMongoUri(uri)).toThrow(why);
  });
});
