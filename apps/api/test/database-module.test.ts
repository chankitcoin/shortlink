import { Test } from '@nestjs/testing';
import { getConnectionToken } from '@nestjs/mongoose';
import { Connection, createConnection } from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { DatabaseModule } from '../src/database/database.module';
import { LinksRepository } from '../src/database/repositories/links.repository';

describe('DatabaseModule (Nest DI)', () => {
  it('boots with sanitizeFilter/strictQuery on and provides repositories', async () => {
    const server = await MongoMemoryServer.create();
    const prev = process.env.MONGODB_URI;
    process.env.MONGODB_URI = server.getUri('shortlink_di_test');
    try {
      const mod = await Test.createTestingModule({ imports: [DatabaseModule] }).compile();
      const conn = mod.get<Connection>(getConnectionToken());
      expect(conn.get('sanitizeFilter')).toBe(true);
      expect(conn.base.get('strictQuery')).toBe(true);
      const repo = mod.get(LinksRepository);
      expect(await repo.count('0123456789abcdef01234567')).toBe(0);
      await mod.close();
    } finally {
      process.env.MONGODB_URI = prev;
      await server.stop();
    }
  });

  it('production boot creates every index, unique and TTL ones included', async () => {
    const server = await MongoMemoryServer.create();
    const prev = { uri: process.env.MONGODB_URI, env: process.env.NODE_ENV };
    process.env.MONGODB_URI = server.getUri('shortlink_prod_index_test');
    process.env.NODE_ENV = 'production';
    let conn: Connection | undefined;
    try {
      const mod = await Test.createTestingModule({ imports: [DatabaseModule] }).compile();
      conn = mod.get<Connection>(getConnectionToken());
      await mod.init();
      for (const model of Object.values(conn.models)) {
        const actual = (await conn.db!.collection(model.collection.name).indexes()) as {
          name: string;
          key: Record<string, unknown>;
          unique?: boolean;
          expireAfterSeconds?: number;
        }[];
        for (const [key, opts] of model.schema.indexes()) {
          const hit = actual.find(
            (i) => i.name === opts.name || JSON.stringify(i.key) === JSON.stringify(key),
          );
          const label = `${model.collection.name} ${JSON.stringify(key)}`;
          expect([label, hit !== undefined]).toEqual([label, true]);
          expect([label, hit?.unique ?? false]).toEqual([label, opts.unique ?? false]);
          expect([label, hit?.expireAfterSeconds]).toEqual([label, opts.expireAfterSeconds]);
        }
      }
      const [clicks] = await conn.db!.listCollections({ name: 'clicks' }).toArray();
      expect(clicks?.type).toBe('timeseries');
    } finally {
      await conn?.close();
      process.env.MONGODB_URI = prev.uri;
      process.env.NODE_ENV = prev.env;
      await server.stop();
    }
  });

  it('refuses to boot when a unique index cannot be built (duplicate data)', async () => {
    const server = await MongoMemoryServer.create();
    const uri = server.getUri('shortlink_dup_index_test');
    const prev = process.env.MONGODB_URI;
    process.env.MONGODB_URI = uri;
    const raw = await createConnection(uri).asPromise();
    let conn: Connection | undefined;
    try {
      await raw.db!.collection('users').insertMany([{ email: 'a@x.test' }, { email: 'a@x.test' }]);
      const mod = await Test.createTestingModule({ imports: [DatabaseModule] }).compile();
      conn = mod.get<Connection>(getConnectionToken());
      await expect(mod.init()).rejects.toThrow(/E11000|duplicate/i);
    } finally {
      await conn?.close();
      process.env.MONGODB_URI = prev;
      await raw.close();
      await server.stop();
    }
  });
});
