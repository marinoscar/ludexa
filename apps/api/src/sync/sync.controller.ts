import { Body, Controller, Get, HttpCode, Post, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Auth, CurrentUser } from '@marinoscar/platform-api/identity';

import { PullQueryDto, PushBodyDto, type PullResponse, type PushResponse } from './sync.schemas';
import { assertClientSchemaVersion, SyncService } from './sync.service';

/**
 * `/api/sync`: backup sync of the signed-in player's results, achievement
 * unlocks and profile/game settings (docs/sync.md). Every route declares
 * `@Auth()`; every query is scoped to the caller's user id.
 */
@ApiTags('Sync')
@Controller('sync')
export class SyncController {
  constructor(private readonly sync: SyncService) {}

  /** Applies a batch of outbox operations, idempotently by `opId`. */
  @Post('push')
  @HttpCode(200)
  @Auth({ permissions: ['sync:use'] })
  push(@CurrentUser('id') userId: string, @Body() body: PushBodyDto): Promise<PushResponse> {
    assertClientSchemaVersion(body.clientSchemaVersion);
    return this.sync.push(userId, body.ops);
  }

  /** The caller's records changed after revision `since`, oldest first. */
  @Get('pull')
  @Auth({ permissions: ['sync:use'] })
  pull(@CurrentUser('id') userId: string, @Query() query: PullQueryDto): Promise<PullResponse> {
    assertClientSchemaVersion(query.clientSchemaVersion);
    return this.sync.pull(userId, query.since, query.limit);
  }
}
