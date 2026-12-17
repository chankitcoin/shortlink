/** configureApp in production mode and the CSRF / JSON helpers, without Mongo or Redis. */
import { Body, Controller, Get, INestApplication, Module, Post } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { configureApp, refusePrototypeKeys } from '../src/app.setup';
import { isSameOriginRequest } from '../src/auth/guards';
import type { AppConfig } from '../src/config/app-config';

@Controller('ping')
class PingController {
  @Get()
  get() {
    return { ok: true };
  }

  @Post()
  post(@Body() body: unknown) {
    return { body };
  }
}

@Module({ controllers: [PingController] })
class PingModule {}

const APP = 'https://short.macdev.online';

describe('configureApp in production', () => {
  let app: INestApplication;
  beforeAll(async () => {
    const mod = await Test.createTestingModule({ imports: [PingModule] }).compile();
    app = mod.createNestApplication({ bodyParser: false });
    configureApp(app, {
      isProduction: true,
      appUrl: APP,
      apiUrl: APP,
      trustProxy: false,
    } as unknown as AppConfig);
    await app.init();
  });
  afterAll(async () => {
    await app?.close();
  });

  it('sends HSTS with includeSubDomains and the API headers', async () => {
    const res = await request(app.getHttpServer()).get('/api/v1/ping');
    expect(res.status).toBe(200);
    expect(res.headers['strict-transport-security']).toBe('max-age=15552000; includeSubDomains');
    expect(res.headers['x-frame-options']).toBe('DENY');
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.headers['x-powered-by']).toBeUndefined();
  });

  it('a JSON body with a prototype key is refused before any handler sees it', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/v1/ping')
      .set('Content-Type', 'application/json')
      .send('{"a":{"__proto__":{"polluted":true}}}');
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(JSON.stringify(res.body)).not.toMatch(/stack|at .*\.js/);
    expect(res.headers['content-security-policy']).toContain("default-src 'none'");
  });
});

describe('refusePrototypeKeys', () => {
  it.each(['__proto__', 'constructor', 'prototype'])('throws on %s', (key) => {
    expect(() => JSON.parse(`{"x":{"${key}":1}}`, refusePrototypeKeys)).toThrow(SyntaxError);
  });
  it('keeps normal bodies as they are', () => {
    const body = { originalUrl: 'https://e.test/?constructor=1', tags: ['proto'], n: 1 };
    expect(JSON.parse(JSON.stringify(body), refusePrototypeKeys)).toEqual(body);
  });
});

describe('isSameOriginRequest', () => {
  const allowed = [APP, 'https://api.short.test'];
  it.each([
    [{}, true],
    [{ 'sec-fetch-site': 'same-origin' }, true],
    [{ 'sec-fetch-site': 'none' }, true],
    [{ origin: APP }, true],
    [{ origin: 'https://api.short.test', 'sec-fetch-site': 'same-site' }, true],
    [{ 'sec-fetch-site': 'cross-site' }, false],
    [{ 'sec-fetch-site': 'same-site' }, false],
    [{ origin: 'null' }, false],
    [{ origin: 'https://evil.test', 'sec-fetch-site': 'same-origin' }, false],
    [{ origin: `${APP}.evil.test` }, false],
    [{ origin: 'http://short.macdev.online' }, false],
  ])('%j -> %s', (headers, expected) => {
    expect(isSameOriginRequest(headers, allowed)).toBe(expected);
  });
});
