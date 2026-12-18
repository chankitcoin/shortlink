// Backup + restore rehearsal on TEMPORARY in-memory MongoDB servers. Touches nothing else.
//   node scripts/ops/rehearse-restore.mjs
// Seeds a source DB (users, links with the real indexes, time-series clicks), runs scripts/ops/backup.sh,
// restores with scripts/ops/restore.sh into a second server under another name, then compares counts,
// indexes and the time-series options. Also checks that a wrong passphrase, a damaged file and the
// reserved port 27017 are refused. Exit 0 = all checks passed.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, rmSync, chmodSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { MongoClient } from 'mongodb';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const work = mkdtempSync(join(tmpdir(), 'shortlink-rehearsal-'));
const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok: Boolean(ok), detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
};
const sh = (script, env, ...a) =>
  spawnSync('bash', [join(ROOT, 'scripts/ops', script), ...a], {
    env: { PATH: process.env.PATH, HOME: process.env.HOME, ...env },
    encoding: 'utf8',
  });

const pass = join(work, 'pass');
writeFileSync(pass, 'rehearsal-passphrase-not-a-real-secret-1\n');
chmodSync(pass, 0o600);
const wrongPass = join(work, 'wrong');
writeFileSync(wrongPass, 'a-different-passphrase-for-the-test\n');
chmodSync(wrongPass, 0o600);

const src = await MongoMemoryServer.create({ instance: { ip: '127.0.0.1' } });
const dst = await MongoMemoryServer.create({ instance: { ip: '127.0.0.1' } });
let exit = 1;
try {
  const SRC_DB = 'shortlink_rehearsal_src';
  const DST_DB = 'shortlink_rehearsal_restored';
  const sc = await MongoClient.connect(src.getUri());
  const db = sc.db(SRC_DB);
  const now = new Date();
  await db.collection('users').insertMany(
    Array.from({ length: 20 }, (_, i) => ({
      email: `u${i}@example.test`,
      emailVerified: true,
      createdAt: now,
    })),
  );
  await db.collection('users').createIndex({ email: 1 }, { unique: true });
  await db.collection('links').insertMany(
    Array.from({ length: 5000 }, (_, i) => ({
      code: `r${i.toString(36).padStart(5, '0')}`,
      originalUrl: `https://example.com/${i}`,
      title: i % 7 === 0 ? 'โปรโมชั่น' : 'page',
      clickCount: i % 5,
      deletedAt: null,
      createdAt: now,
    })),
  );
  await db.collection('links').createIndex({ code: 1 }, { unique: true });
  await db.collection('sessions').insertOne({ t: 1, expiresAt: new Date(Date.now() + 86400000) });
  await db.collection('sessions').createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
  await db.createCollection('clicks', {
    timeseries: { timeField: 'ts', metaField: 'meta', granularity: 'minutes' },
  });
  await db.collection('clicks').insertMany(
    Array.from({ length: 2000 }, (_, i) => ({
      ts: new Date(now.getTime() - i * 1000),
      meta: { code: `r${(i % 50).toString(36).padStart(5, '0')}` },
      n: 1,
    })),
  );
  const names = ['users', 'links', 'sessions', 'clicks'];
  const countsOf = async (d) =>
    Object.fromEntries(
      await Promise.all(names.map(async (n) => [n, await d.collection(n).countDocuments()])),
    );
  const idxOf = async (d, n) =>
    (await d.collection(n).indexes())
      .map(
        (i) =>
          `${JSON.stringify(i.key)}${i.unique ? 'U' : ''}${i.expireAfterSeconds !== undefined ? `T${i.expireAfterSeconds}` : ''}`,
      )
      .sort();
  const before = { counts: await countsOf(db) };

  // 1. backup
  const outDir = join(work, 'backups');
  const b = sh(
    'backup.sh',
    { MONGODB_URI: `${src.getUri()}${SRC_DB}`, BACKUP_PASSPHRASE_FILE: pass },
    outDir,
  );
  const file = b.stdout.trim().split('\n').pop();
  check(
    'backup.sh succeeds and writes an encrypted file',
    b.status === 0 && existsSync(file),
    (b.stderr || '').slice(0, 200),
  );
  const raw = readFileSync(file);
  check(
    'file is encrypted (starts with "Salted__", no plain gzip/BSON markers)',
    raw.subarray(0, 8).toString() === 'Salted__' && !raw.includes('example.test'),
  );
  check('sha256 sidecar exists', existsSync(`${file}.sha256`));

  // 2. restore into another server under another name
  const r = sh(
    'restore.sh',
    {
      RESTORE_MONGODB_URI: `${dst.getUri()}${DST_DB}`,
      BACKUP_PASSPHRASE_FILE: pass,
      SOURCE_DB: SRC_DB,
    },
    file,
  );
  check('restore.sh succeeds', r.status === 0, (r.stderr || r.stdout).slice(-200));
  const dc = await MongoClient.connect(dst.getUri());
  const rdb = dc.db(DST_DB);
  const after = await countsOf(rdb);
  check(
    'document counts match',
    JSON.stringify(after) === JSON.stringify(before.counts),
    JSON.stringify(after),
  );
  check(
    'links unique index restored',
    JSON.stringify(await idxOf(rdb, 'links')) === JSON.stringify(await idxOf(db, 'links')),
  );
  check(
    'users unique index restored',
    JSON.stringify(await idxOf(rdb, 'users')) === JSON.stringify(await idxOf(db, 'users')),
  );
  check(
    'TTL index restored',
    JSON.stringify(await idxOf(rdb, 'sessions')) === JSON.stringify(await idxOf(db, 'sessions')),
  );
  const coll = (await rdb.listCollections({ name: 'clicks' }).toArray())[0];
  check('clicks is still a time-series collection', coll?.type === 'timeseries', coll?.type);
  const sample = await rdb.collection('links').findOne({ code: 'r00007' });
  check(
    'Thai text survives',
    (await rdb.collection('links').countDocuments({ title: 'โปรโมชั่น' })) ===
      (await db.collection('links').countDocuments({ title: 'โปรโมชั่น' })) &&
      sample?.originalUrl === 'https://example.com/7',
  );
  let dup = false;
  try {
    await rdb.collection('links').insertOne({ code: 'r00007' });
  } catch {
    dup = true;
  }
  check('unique index works in the restored copy', dup);
  check(
    'source database untouched',
    JSON.stringify(await countsOf(db)) === JSON.stringify(before.counts),
  );

  // 3. things that must fail
  const wrong = sh(
    'restore.sh',
    {
      RESTORE_MONGODB_URI: `${dst.getUri()}shortlink_rehearsal_wrong`,
      BACKUP_PASSPHRASE_FILE: wrongPass,
      SOURCE_DB: SRC_DB,
    },
    file,
  );
  const wrongDb = dc.db('shortlink_rehearsal_wrong');
  const wrongCols = (await wrongDb.listCollections().toArray()).length;
  check('wrong passphrase is refused and restores nothing', wrong.status !== 0 && wrongCols === 0);
  const bad = join(work, 'damaged.enc');
  const buf = Buffer.from(raw);
  buf[Math.floor(buf.length / 2)] ^= 0xff;
  writeFileSync(bad, buf);
  const dmg = sh(
    'restore.sh',
    {
      RESTORE_MONGODB_URI: `${dst.getUri()}shortlink_rehearsal_damaged`,
      BACKUP_PASSPHRASE_FILE: pass,
      SOURCE_DB: SRC_DB,
    },
    bad,
  );
  check('damaged file is refused', dmg.status !== 0);
  const p27017 = sh(
    'backup.sh',
    { MONGODB_URI: 'mongodb://127.0.0.1:27017/shortlink_x', BACKUP_PASSPHRASE_FILE: pass },
    outDir,
  );
  check('backup refuses port 27017', p27017.status !== 0 && /27017/.test(p27017.stderr));
  const ob = sh(
    'restore.sh',
    {
      RESTORE_MONGODB_URI: `${dst.getUri()}openbot`,
      BACKUP_PASSPHRASE_FILE: pass,
      SOURCE_DB: SRC_DB,
    },
    file,
  );
  check('restore refuses an openbot/non-shortlink target', ob.status !== 0);
  const noname = sh(
    'backup.sh',
    { MONGODB_URI: src.getUri(), BACKUP_PASSPHRASE_FILE: pass },
    outDir,
  );
  check('backup refuses a URI without a database name', noname.status !== 0);
  const open = join(work, 'open');
  writeFileSync(open, 'rehearsal-passphrase-not-a-real-secret-1\n');
  chmodSync(open, 0o644);
  const loose = sh(
    'backup.sh',
    { MONGODB_URI: `${src.getUri()}${SRC_DB}`, BACKUP_PASSPHRASE_FILE: open },
    outDir,
  );
  check('backup refuses a passphrase file that others can read', loose.status !== 0);

  await sc.close();
  await dc.close();
  const failed = results.filter((x) => !x.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  exit = failed.length ? 1 : 0;
} catch (e) {
  console.error(e);
  exit = 2;
} finally {
  await Promise.allSettled([src.stop(), dst.stop()]);
  rmSync(work, { recursive: true, force: true });
}
process.exit(exit);
