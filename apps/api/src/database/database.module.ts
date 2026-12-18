import { Global, Module, OnModuleInit } from '@nestjs/common';
import { InjectConnection, MongooseModule } from '@nestjs/mongoose';
import { Connection } from 'mongoose';
import { configureMongoose } from './mongoose.config';
import { MODEL_DEFINITIONS } from './schemas';
import { LinksRepository } from './repositories/links.repository';
import { ClicksRepository } from './repositories/clicks.repository';
import { LinkDailyStatsRepository } from './repositories/link-daily-stats.repository';
import { RetiredCodesRepository } from './repositories/retired-codes.repository';
import { BlockedDomainsRepository } from './repositories/blocked-domains.repository';

configureMongoose();

const repositories = [
  LinksRepository,
  ClicksRepository,
  LinkDailyStatsRepository,
  RetiredCodesRepository,
  BlockedDomainsRepository,
];

@Global()
@Module({
  imports: [
    MongooseModule.forRootAsync({
      useFactory: () => {
        const uri = process.env.MONGODB_URI;
        if (!uri) throw new Error('MONGODB_URI is not set');
        return {
          uri,
          sanitizeFilter: true,
          // Also in production: nothing else creates the indexes (docs/STAGING.md), and without the
          // unique and TTL ones duplicate accounts are possible and old clicks are never removed.
          autoIndex: true,
          maxPoolSize: Number(process.env.MONGODB_MAX_POOL_SIZE ?? 10), // Atlas M0 has a low connection limit
        };
      },
    }),
    MongooseModule.forFeature(MODEL_DEFINITIONS),
  ],
  providers: repositories,
  exports: [MongooseModule, ...repositories],
})
export class DatabaseModule implements OnModuleInit {
  constructor(@InjectConnection() private readonly connection: Connection) {}

  /** Waits for every collection and index. A unique index that cannot be built stops the boot. */
  async onModuleInit(): Promise<void> {
    await Promise.all(Object.values(this.connection.models).map((model) => model.init()));
  }
}
