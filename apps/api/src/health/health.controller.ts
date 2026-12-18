import { Controller, Get, Inject, Res } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import type { Response } from 'express';
import type { Connection } from 'mongoose';
import type { Redis } from 'ioredis';
import { APP_CONFIG, AppConfig } from '../config/app-config';
import { REDIS } from '../redis/redis.tokens';

const CHECK_TIMEOUT_MS = 1000;

export interface HealthBody {
  status: 'ok' | 'degraded' | 'down';
  mongo: 'up' | 'down';
  redis: 'up' | 'down';
  /** So check-public.sh can tell whether API and web build agree. The web pages say the same. */
  captcha: 'on' | 'off';
  email: 'on' | 'off';
}

function within<T>(p: Promise<T>, ms: number): Promise<T> {
  return Promise.race([
    p,
    new Promise<T>((_, reject) => setTimeout(() => reject(new Error('timeout')), ms).unref()),
  ]);
}

/**
 * GET /api/v1/health (ARCHITECTURE §9.8). Mongo down → 503 (nothing works without it);
 * Redis down → 200 `degraded` (redirect still works, fail-open). No versions or URIs.
 */
@Controller('health')
export class HealthController {
  constructor(
    @InjectConnection() private readonly mongo: Connection,
    @Inject(REDIS) private readonly redis: Redis,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  @Get()
  async check(@Res() res: Response) {
    const [mongo, redis] = await Promise.all([this.mongoUp(), this.redisUp()]);
    const body: HealthBody = {
      status: !mongo ? 'down' : redis ? 'ok' : 'degraded',
      mongo: mongo ? 'up' : 'down',
      redis: redis ? 'up' : 'down',
      captcha: this.config.turnstileSecret === null ? 'off' : 'on',
      email: this.config.mailProvider === 'none' ? 'off' : 'on',
    };
    res.setHeader('Cache-Control', 'no-store');
    res.status(mongo ? 200 : 503).json(body);
  }

  private async mongoUp(): Promise<boolean> {
    const db = this.mongo.db;
    if (this.mongo.readyState !== 1 || !db) return false;
    try {
      await within(db.command({ ping: 1 }), CHECK_TIMEOUT_MS);
      return true;
    } catch {
      return false;
    }
  }

  private async redisUp(): Promise<boolean> {
    if (this.redis.status !== 'ready') return false;
    try {
      return (await within(this.redis.ping(), CHECK_TIMEOUT_MS)) === 'PONG';
    } catch {
      return false;
    }
  }
}
