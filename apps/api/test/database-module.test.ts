import { Test } from '@nestjs/testing';
import { getConnectionToken } from '@nestjs/mongoose';
import { Connection } from 'mongoose';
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
});
