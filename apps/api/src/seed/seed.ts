/**
 * Dev seed: 2 test users, their links, 30 days of clicks, daily rollups and a blocklist sample.
 *
 *   MONGODB_URI=mongodb://localhost:<port>/shortlink_dev npm run seed   # project DB (Compose/Atlas dev)
 *   npm run seed:memory                                                # throwaway in-memory MongoDB
 *
 * Re-running is safe: it only removes and recreates the seed users (@seed.shortlink.test) and their data.
 * Password: SEED_PASSWORD env, or a random one printed once.
 */
import '../database/mongoose.config';
import { randomBytes } from 'node:crypto';
import mongoose, { Connection, PipelineStage, Types } from 'mongoose';
import * as argon2 from 'argon2';
import {
  BlockedDomainSchema,
  RetiredCodeSchema,
  ClickSchema,
  EmailVerificationSchema,
  LinkDailyStatSchema,
  LinkSchema,
  PasswordResetSchema,
  RefreshTokenSchema,
  UserSchema,
} from '../database/schemas';
import { systemScope } from '../database/owner-scope.plugin';
import { trusted } from '../database/mongoose.config';
import { assertProjectMongoUri } from '../database/safe-uri';
import { STATS_TIMEZONE } from '../database/constants';
import { CODE_ALPHABET, CODE_LENGTH } from '@shortlink/shared';

export const SEED_EMAIL_DOMAIN = 'seed.shortlink.test';
const DAYS = 30;

/** Small deterministic PRNG so every run produces the same chart shapes. */
function mulberry32(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function pick<T>(rnd: () => number, weighted: [T, number][]): T {
  const total = weighted.reduce((s, [, w]) => s + w, 0);
  let r = rnd() * total;
  for (const [v, w] of weighted) {
    if ((r -= w) < 0) return v;
  }
  return weighted[weighted.length - 1]![0];
}
function randomCode(rnd: () => number) {
  let s = '';
  for (let i = 0; i < CODE_LENGTH; i++)
    s += CODE_ALPHABET[Math.floor(rnd() * CODE_ALPHABET.length)];
  return s;
}

export function models(conn: Connection) {
  return {
    User: conn.model('User', UserSchema),
    RefreshToken: conn.model('RefreshToken', RefreshTokenSchema),
    PasswordReset: conn.model('PasswordReset', PasswordResetSchema),
    EmailVerification: conn.model('EmailVerification', EmailVerificationSchema),
    Link: conn.model('Link', LinkSchema),
    Click: conn.model('Click', ClickSchema),
    LinkDailyStat: conn.model('LinkDailyStat', LinkDailyStatSchema),
    BlockedDomain: conn.model('BlockedDomain', BlockedDomainSchema),
    RetiredCode: conn.model('RetiredCode', RetiredCodeSchema),
  };
}

export interface SeedResult {
  users: { email: string; id: string }[];
  password: string;
  links: number;
  clicks: number;
  dailyStats: number;
}

export async function runSeed(
  conn: Connection,
  opts: { password?: string; now?: Date } = {},
): Promise<SeedResult> {
  const m = models(conn);
  await Promise.all(Object.values(m).map((model) => model.init())); // creates collections + indexes
  const now = opts.now ?? new Date();
  const password = opts.password ?? randomBytes(9).toString('base64url');
  const rnd = mulberry32(20261217);

  // 1) clean previous seed data only
  const old = await m.User.find({
    email: trusted({ $regex: `@${SEED_EMAIL_DOMAIN.replace(/\./g, '\\.')}$` }),
  })
    .select('_id')
    .lean();
  const oldIds = old.map((u) => u._id);
  if (oldIds.length) {
    const inOld = trusted({ $in: oldIds });
    await systemScope(m.Link.deleteMany({ userId: inOld }));
    await systemScope(m.Click.deleteMany({ 'meta.userId': inOld }));
    await systemScope(m.LinkDailyStat.deleteMany({ userId: inOld }));
    await m.RefreshToken.deleteMany({ userId: inOld });
    await m.PasswordReset.deleteMany({ userId: inOld });
    await m.EmailVerification.deleteMany({ userId: inOld });
    await m.User.deleteMany({ _id: inOld });
  }

  // 2) users
  const passwordHash = await argon2.hash(password, { type: argon2.argon2id });
  const users = await m.User.insertMany([
    { email: `alice@${SEED_EMAIL_DOMAIN}`, name: 'Alice Seed', passwordHash, emailVerified: true },
    { email: `bob@${SEED_EMAIL_DOMAIN}`, name: 'Bob Seed', passwordHash, emailVerified: true },
  ]);
  const alice = users[0]!;
  const bob = users[1]!;

  // 3) links (popularity weight drives click volume)
  // Covers every redirect case of ARCHITECTURE §9.4: active, inactive, flagged, blocked, soft-deleted.
  type Spec = {
    user: Types.ObjectId;
    url: string;
    title: string;
    alias?: string;
    weight: number;
    isActive?: boolean;
    status?: 'ok' | 'flagged' | 'blocked';
    deletedDaysAgo?: number;
  };
  const linkSpecs: Spec[] = [
    {
      user: alice._id,
      url: 'https://example.com/promo/december',
      title: 'December promo',
      alias: 'dec-promo',
      weight: 40,
    },
    { user: alice._id, url: 'https://nestjs.com/', title: 'NestJS', weight: 18 },
    {
      user: alice._id,
      url: 'https://www.mongodb.com/docs/manual/core/timeseries-collections/',
      title: 'Time series docs',
      weight: 9,
    },
    {
      user: alice._id,
      url: 'https://example.com/old-campaign',
      title: 'Old campaign (inactive)',
      alias: 'old-campaign',
      weight: 3,
      isActive: false,
    },
    {
      user: alice._id,
      url: 'https://example.com/deleted-page',
      title: 'Deleted link',
      alias: 'gone-link',
      weight: 5,
      deletedDaysAgo: 10,
    },
    {
      user: bob._id,
      url: 'https://example.org/blog/hello-world',
      title: 'Blog: hello world',
      alias: 'bob-blog',
      weight: 22,
    },
    { user: bob._id, url: 'https://nextjs.org/docs', title: 'Next.js docs', weight: 14 },
    {
      user: bob._id,
      url: 'https://example.net/suspicious',
      title: 'Flagged, waiting for re-check',
      alias: 'bob-flagged',
      weight: 2,
      status: 'flagged',
    },
    {
      user: bob._id,
      url: 'https://malware.example/download',
      title: 'Blocked by Safe Browsing',
      alias: 'bob-blocked',
      weight: 1,
      status: 'blocked',
    },
  ];
  const links = await m.Link.insertMany(
    linkSpecs.map((s, i) => ({
      userId: s.user,
      code: s.alias ?? randomCode(rnd),
      originalUrl: s.url,
      title: s.title,
      isActive: s.isActive ?? true,
      status: s.status ?? 'ok',
      deletedAt: s.deletedDaysAgo ? new Date(now.getTime() - s.deletedDaysAgo * 86400_000) : null,
      createdAt: new Date(now.getTime() - (DAYS + 5 - i) * 86400_000),
    })),
  );

  // 4) clicks: last 30 days, weekday/weekend shape, realistic mix
  const countries: [string, number][] = [
    ['TH', 60],
    ['US', 12],
    ['JP', 8],
    ['SG', 6],
    ['GB', 4],
    ['ZZ', 3],
  ];
  const devices: [string, number][] = [
    ['mobile', 62],
    ['desktop', 32],
    ['tablet', 5],
    ['bot', 1],
  ];
  const browsers: [string, number][] = [
    ['Chrome', 55],
    ['Safari', 30],
    ['Firefox', 6],
    ['Edge', 6],
    ['Other', 3],
  ];
  const referrers: [string, number][] = [
    ['direct', 35],
    ['facebook.com', 25],
    ['line.me', 18],
    ['x.com', 8],
    ['google.com', 10],
    ['github.com', 4],
  ];
  const clicks: Record<string, unknown>[] = [];
  links.forEach((link, li) => {
    const spec = linkSpecs[li]!;
    const lastDay = spec.deletedDaysAgo ?? 0; // no clicks after deletion
    for (let d = DAYS - 1; d >= lastDay; d--) {
      const day = new Date(now.getTime() - d * 86400_000);
      const weekend = [0, 6].includes(day.getUTCDay()) ? 1.4 : 1;
      const trend = 0.6 + (0.8 * (DAYS - d)) / DAYS; // slowly growing
      const n = Math.max(0, Math.round(spec.weight * weekend * trend * (0.5 + rnd())));
      for (let k = 0; k < n; k++) {
        const ts = new Date(day.getTime() - Math.floor(rnd() * 86400_000));
        if (ts > now) continue;
        clicks.push({
          timestamp: ts,
          meta: { linkId: link._id, userId: link.userId },
          ipHash: randomBytes(16).toString('hex'),
          country: pick(rnd, countries),
          device: pick(rnd, devices),
          browser: pick(rnd, browsers),
          referrer: pick(rnd, referrers),
        });
      }
    }
  });
  for (let i = 0; i < clicks.length; i += 1000) {
    await m.Click.insertMany(clicks.slice(i, i + 1000), { ordered: false });
  }

  // 5) clickCount, same as the click worker's $inc
  const counts = new Map<string, number>();
  for (const c of clicks) {
    const id = String((c.meta as { linkId: Types.ObjectId }).linkId);
    counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  await m.Link.bulkWrite(
    links.map((l) => ({
      updateOne: {
        filter: { _id: l._id, userId: l.userId },
        update: { $set: { clickCount: counts.get(String(l._id)) ?? 0 } },
      },
    })),
  );

  // 6) linkDailyStats for completed days (Asia/Bangkok), same shape as the nightly job
  const linkIds = links.map((l) => l._id);
  const dayExpr = { $dateTrunc: { date: '$timestamp', unit: 'day', timezone: STATS_TIMEZONE } };
  const todayStart = await systemScope(
    m.Click.aggregate<{ d: Date }>([
      { $limit: 1 },
      {
        $project: {
          _id: 0,
          d: { $dateTrunc: { date: now, unit: 'day', timezone: STATS_TIMEZONE } },
        },
      },
    ]),
  );
  const cutoff = todayStart[0]?.d ?? now;
  const facet = (field: string) => [
    { $group: { _id: { linkId: '$meta.linkId', day: dayExpr, k: `$${field}` }, n: { $sum: 1 } } },
  ];
  const pipeline: PipelineStage[] = [
    { $match: { 'meta.linkId': { $in: linkIds }, timestamp: { $lt: cutoff } } },
    {
      $facet: {
        total: [
          {
            $group: {
              _id: { linkId: '$meta.linkId', userId: '$meta.userId', day: dayExpr },
              n: { $sum: 1 },
            },
          },
        ],
        country: facet('country'),
        device: facet('device'),
        browser: facet('browser'),
        referrer: facet('referrer'),
      },
    } as PipelineStage,
  ];
  type G = {
    _id: { linkId: Types.ObjectId; userId?: Types.ObjectId; day: Date; k?: string };
    n: number;
  };
  const [agg] = await systemScope(
    m.Click.aggregate<Record<'total' | 'country' | 'device' | 'browser' | 'referrer', G[]>>(
      pipeline,
    ),
  );
  if (!agg) throw new Error('rollup aggregation returned nothing');
  const key = (g: G) => `${g._id.linkId}|${g._id.day.toISOString()}`;
  type Bucket = { key: string; count: number };
  type StatDoc = {
    linkId: Types.ObjectId;
    userId?: Types.ObjectId;
    date: Date;
    total: number;
    byCountry: Bucket[];
    byDevice: Bucket[];
    byBrowser: Bucket[];
    byReferrer: Bucket[];
  };
  const docs = new Map<string, StatDoc>();
  for (const g of agg.total) {
    docs.set(key(g), {
      linkId: g._id.linkId,
      userId: g._id.userId,
      date: g._id.day,
      total: g.n,
      byCountry: [],
      byDevice: [],
      byBrowser: [],
      byReferrer: [],
    });
  }
  const fill = (rows: G[], prop: 'byCountry' | 'byDevice' | 'byBrowser' | 'byReferrer') =>
    rows.forEach((g) => {
      docs.get(key(g))![prop].push({ key: g._id.k ?? 'unknown', count: g.n });
    });
  fill(agg.country, 'byCountry');
  fill(agg.device, 'byDevice');
  fill(agg.browser, 'byBrowser');
  fill(agg.referrer, 'byReferrer');
  if (docs.size) await m.LinkDailyStat.insertMany([...docs.values()]);

  // 7) blocklist sample (upsert, never removes existing entries)
  for (const [domain, reason] of [
    ['malware.example', 'seed: sample malware host'],
    ['phish.example', 'seed: sample phishing host'],
  ]) {
    await m.BlockedDomain.updateOne(
      { domain },
      { $setOnInsert: { domain, reason } },
      { upsert: true },
    );
  }

  return {
    users: users.map((u) => ({ email: u.email, id: String(u._id) })),
    password,
    links: links.length,
    clicks: clicks.length,
    dailyStats: docs.size,
  };
}

async function main() {
  const memory = process.argv.includes('--memory');
  let stop: (() => Promise<unknown>) | undefined;
  let uri: string;
  if (memory) {
    const { MongoMemoryServer } = await import('mongodb-memory-server');
    const server = await MongoMemoryServer.create();
    uri = server.getUri('shortlink_seed');
    stop = () => server.stop();
  } else {
    uri = assertProjectMongoUri(process.env.MONGODB_URI);
  }
  const conn = await mongoose.createConnection(uri, { sanitizeFilter: true }).asPromise();
  try {
    const res = await runSeed(conn, { password: process.env.SEED_PASSWORD || undefined });
    console.log(
      `Seeded ${res.users.length} users, ${res.links} links, ${res.clicks} clicks, ${res.dailyStats} daily stat rows.`,
    );
    console.log(`Users: ${res.users.map((u) => u.email).join(', ')}`);
    if (!process.env.SEED_PASSWORD) console.log(`Password (dev only, shown once): ${res.password}`);
  } finally {
    await conn.close();
    if (stop) await stop();
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
