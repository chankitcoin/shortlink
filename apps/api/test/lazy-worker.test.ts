import { createServer, Socket } from 'node:net';
import { Logger } from '@nestjs/common';
import { RedisMemoryServer } from 'redis-memory-server';
import { LazyWorker } from '../src/jobs/lazy-worker';

/**
 * A worker closed during a Redis outage must not leave a client that reconnects forever: that
 * client kept Jest (and would keep any process) alive after everything was closed.
 *
 * BullMQ gives up on a blocked read after about 6 s (drainDelay 5 s + 1 s) and then waits to
 * reconnect its blocking client. Closing the worker in that state brought the client back.
 */
const PAST_BULLMQ_WATCHDOG_MS = 6500;
const log = { warn: () => undefined } as unknown as Logger;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

interface Outage {
  port: number;
  worker: LazyWorker<unknown>;
}

async function workerInOutage(queue: string): Promise<Outage> {
  const server = await RedisMemoryServer.create({ instance: { ip: '127.0.0.1' } });
  const port = await server.getPort();
  const worker = new LazyWorker<unknown>(queue, async () => undefined, {}, log);
  worker.start(undefined, `redis://127.0.0.1:${port}`);
  await worker.waitUntilReady();
  await server.stop();
  await sleep(PAST_BULLMQ_WATCHDOG_MS);
  return { port, worker };
}

/** Stands in for a Redis that is back on the same port; only counts the connections. */
async function listen(port: number) {
  const sockets = new Set<Socket>();
  let accepted = 0;
  const server = createServer((socket) => {
    accepted++;
    sockets.add(socket);
    socket.resume();
    socket.on('error', () => undefined);
    socket.on('close', () => sockets.delete(socket));
  });
  await new Promise<void>((r) => server.listen(port, '127.0.0.1', r));
  return {
    accepted: () => accepted,
    open: () => sockets.size,
    stop: () => {
      sockets.forEach((s) => s.destroy());
      return new Promise((r) => server.close(r));
    },
  };
}

describe('LazyWorker closed during a Redis outage', () => {
  let staysDown: Outage;
  let comesBack: Outage;

  beforeAll(async () => {
    [staysDown, comesBack] = await Promise.all([
      workerInOutage('stays-down'),
      workerInOutage('comes-back'),
    ]);
  });

  it('does not try to connect again after close', async () => {
    await staysDown.worker.close();
    const redis = await listen(staysDown.port);
    // Longer than the first retries (200, 400, 600 ms) of a client that came back.
    await sleep(2000);
    const accepted = redis.accepted();
    await redis.stop();
    expect(accepted).toBe(0);
  });

  it('leaves no open connection when Redis returns just before close', async () => {
    const redis = await listen(comesBack.port);
    await comesBack.worker.close();
    await sleep(2000);
    const open = redis.open();
    await redis.stop();
    expect(open).toBe(0);
  });
});
