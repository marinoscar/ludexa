import { Module } from '@nestjs/common';

import { SyncController } from './sync.controller';
import { SyncService } from './sync.service';

/**
 * Backup sync (#15, VISION §7.3, docs/sync.md): the server side of
 * `@ludexa/cloud-sync`. Never on the gameplay path: a client only calls it
 * when signed in and online, and treats every failure as "try later".
 */
@Module({
  controllers: [SyncController],
  providers: [SyncService],
})
export class SyncModule {}
