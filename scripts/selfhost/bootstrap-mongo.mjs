// One-time MongoDB user setup for the self-hosted instance (auth is already ON in mongod.conf).
//   MONGO_PORT=27480 ADMIN_PASS_FILE=/etc/shortlink/mongo-admin.pass APP_PASS_FILE=/etc/shortlink/mongo-app.pass \
//   [BACKUP_USER_PASS_FILE=/etc/shortlink/mongo-backup.pass] APP_DB=shortlink_prod node scripts/selfhost/bootstrap-mongo.mjs
// Passwords are read from files (mode 600/640), never from argv or env. Prints no secret. Safe to run twice.
// First run uses MongoDB's "localhost exception" (allowed only while there are no users yet).
import { readFileSync, statSync } from 'node:fs';
import { MongoClient } from 'mongodb';

const port = Number(process.env.MONGO_PORT ?? 27480);
if (port === 27017) throw new Error('refusing port 27017 (host system)');
const appDb = process.env.APP_DB ?? 'shortlink_prod';
if (!appDb.startsWith('shortlink')) throw new Error('APP_DB must start with "shortlink"');
const read = (name) => {
  const f = process.env[name];
  if (!f) throw new Error(`set ${name}`);
  if ((statSync(f).mode & 0o007) !== 0) throw new Error(`${name} must not be world-readable`);
  const v = readFileSync(f, 'utf8').trim();
  if (v.length < 20) throw new Error(`${name}: password must be at least 20 characters`);
  return v;
};
const adminPass = read('ADMIN_PASS_FILE');
const appPass = read('APP_PASS_FILE');
const backupPass = process.env.BACKUP_USER_PASS_FILE ? read('BACKUP_USER_PASS_FILE') : null;
const base = `127.0.0.1:${port}`;

// 1) admin user: through the localhost exception on the first run, with credentials afterwards.
let admin = await MongoClient.connect(`mongodb://${base}/admin`, {
  serverSelectionTimeoutMS: 15000,
});
try {
  await admin.db('admin').command({
    createUser: 'shortlink_admin',
    pwd: adminPass,
    roles: [{ role: 'userAdminAnyDatabase', db: 'admin' }],
  });
  console.log('created shortlink_admin');
} catch (e) {
  if (e.codeName !== 'Unauthorized' && e.code !== 13 && e.code !== 51003) throw e;
  console.log('shortlink_admin already exists (or needs login), continuing with credentials');
}
await admin.close();

// 2) app user, created by the admin user. It lives in the "admin" database (so URIs need no authSource) and has
// rights only on the app database plus a scratch database for restore checks.
admin = await MongoClient.connect(
  `mongodb://shortlink_admin:${encodeURIComponent(adminPass)}@${base}/admin`,
);
const info = await admin.db('admin').command({ usersInfo: 'shortlink_app' });
if (info.users.length === 0) {
  await admin.db('admin').command({
    createUser: 'shortlink_app',
    pwd: appPass,
    roles: [
      { role: 'readWrite', db: appDb },
      { role: 'dbAdmin', db: appDb }, // the API creates its collections and indexes at boot
      { role: 'readWrite', db: 'shortlink_restore_check' }, // "restore into a scratch DB and compare" (docs/SELF-HOST.md)
    ],
  });
  console.log(`created shortlink_app on ${appDb}`);
} else console.log('shortlink_app already exists, left unchanged');
await admin.close();

// 3) backup user. The app user cannot read the time-series bucket collection (system.buckets.clicks), so mongodump
// with that user fails ("not authorized ... count system.buckets.clicks"). The built-in backup/restore roles can.
// Used only by the backup timer and by restore checks, never by the API.
if (backupPass) {
  admin = await MongoClient.connect(
    `mongodb://shortlink_admin:${encodeURIComponent(adminPass)}@${base}/admin`,
  );
  const b = await admin.db('admin').command({ usersInfo: 'shortlink_backup' });
  if (b.users.length === 0) {
    await admin.db('admin').command({
      createUser: 'shortlink_backup',
      pwd: backupPass,
      roles: [
        { role: 'backup', db: 'admin' },
        { role: 'restore', db: 'admin' },
      ],
    });
    console.log('created shortlink_backup');
  } else console.log('shortlink_backup already exists, left unchanged');
  await admin.close();
}
