import '../src/database/mongoose.config';
import mongoose, { Connection } from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { models } from '../src/seed/seed';

/**
 * Every test file gets its own throwaway mongod from mongodb-memory-server.
 * MONGODB_URI from the environment is deliberately ignored, so tests can never
 * touch the OpenBot system MongoDB or any shared database (ARCHITECTURE §9.9).
 */
export async function startTestDb(dbName = 'shortlink_test') {
  const server = await MongoMemoryServer.create();
  const uri = server.getUri(dbName);
  const { hostname, port } = new URL(uri);
  if (!['127.0.0.1', 'localhost'].includes(hostname) || port === '27017') {
    await server.stop();
    throw new Error(
      `Refusing to run tests against ${hostname}:${port}; expected a private in-memory mongod`,
    );
  }
  const conn: Connection = await mongoose
    .createConnection(uri, { sanitizeFilter: true })
    .asPromise();
  const m = models(conn);
  await Promise.all(Object.values(m).map((model) => model.init()));
  return {
    uri,
    conn,
    m,
    async stop() {
      await conn.close();
      await server.stop();
    },
  };
}

export type TestDb = Awaited<ReturnType<typeof startTestDb>>;
