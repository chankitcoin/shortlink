import { Module } from '@nestjs/common';
import { ClicksQueue } from './clicks.queue';
import { ClickWorker } from './click.worker';

/**
 * Producer + batching worker. The worker runs in the API process unless WORKER=off
 * (then run a separate worker process with the same module).
 */
@Module({
  providers: [ClicksQueue, ClickWorker],
  exports: [ClicksQueue, ClickWorker],
})
export class ClicksModule {}
