import { Global, Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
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
          autoIndex: process.env.NODE_ENV !== 'production',
          maxPoolSize: Number(process.env.MONGODB_MAX_POOL_SIZE ?? 10), // Atlas M0 has a low connection limit
        };
      },
    }),
    MongooseModule.forFeature(MODEL_DEFINITIONS),
  ],
  providers: repositories,
  exports: [MongooseModule, ...repositories],
})
export class DatabaseModule {}
