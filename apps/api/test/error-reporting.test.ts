import { Controller, Get, INestApplication, Param } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { createTransport } from '@sentry/node';
import request from 'supertest';
import { ApiError } from '../src/common/api-error';
import { AllExceptionsFilter } from '../src/common/http-exception.filter';
import {
  initErrorReporting,
  reportError,
  stopErrorReporting,
} from '../src/observability/error-reporting';

const EMAIL = 'somchai@example.com';
const TOKEN = 'Zk3v9QmW1xTtY7pLr0aBcDeFgHiJkLmNoPqRsTuVwXy';

@Controller('things')
class BoomController {
  @Get(':id')
  get(@Param('id') id: string) {
    if (id === 'known') throw new ApiError('SERVICE_UNAVAILABLE');
    throw new TypeError(`boom ${EMAIL} from 203.0.113.9 with ${TOKEN}`);
  }
}

describe('error reporting', () => {
  let app: INestApplication;
  let sent: string[];
  const transport: Parameters<typeof initErrorReporting>[1] = (options) =>
    createTransport(options, async (req) => {
      sent.push(typeof req.body === 'string' ? req.body : Buffer.from(req.body).toString());
      return { statusCode: 200 };
    });

  beforeEach(async () => {
    sent = [];
    const mod = await Test.createTestingModule({ controllers: [BoomController] }).compile();
    app = mod.createNestApplication({ logger: false });
    app.useGlobalFilters(new AllExceptionsFilter());
    await app.init();
  });
  afterEach(async () => {
    await stopErrorReporting();
    await app.close();
  });

  const hit = (id: string) =>
    request(app.getHttpServer())
      .get(`/things/${id}?email=${EMAIL}`)
      .set('Cookie', `refresh_token=${TOKEN}`)
      .set('Authorization', `Bearer ${TOKEN}`)
      .set('X-Forwarded-For', '203.0.113.9');

  it('without SENTRY_DSN nothing is initialised or sent', async () => {
    expect(await initErrorReporting({}, transport)).toBe(false);
    expect(await initErrorReporting({ SENTRY_DSN: '' }, transport)).toBe(false);
    await hit('private-id').expect(500);
    reportError(new Error('x'));
    await stopErrorReporting();
    expect(sent).toEqual([]);
  });

  it('a 500 is reported with its route pattern and no personal data', async () => {
    await initErrorReporting({ SENTRY_DSN: 'https://k@sentry.invalid/1' }, transport);
    await hit('private-id').expect(500);
    await stopErrorReporting();
    expect(sent).toHaveLength(1);
    const body = sent[0]!;
    expect(body).toContain('boom [email] from [ip] with [token]');
    expect(body).toContain('GET /things/:id');
    expect(body).toContain('"infer_ip":"never"');
    expect(body).toContain('error-reporting.test.ts'); // the stack is kept
    for (const secret of [EMAIL, TOKEN, '203.0.113.9', 'private-id', 'refresh_token', 'cookie']) {
      expect(body).not.toContain(secret);
    }
  });

  it('expected API errors are not reported', async () => {
    await initErrorReporting({ SENTRY_DSN: 'https://k@sentry.invalid/1' }, transport);
    await hit('known').expect(503);
    await stopErrorReporting();
    expect(sent).toEqual([]);
  });
});
