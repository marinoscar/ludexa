import { Module } from '@nestjs/common';
import { StorageConfigModule, StorageProvidersModule } from '@marinoscar/platform-api/storage';

import { GamePacksBuildHandler } from './game-packs-build.job';
import { GamePacksAdminController } from './game-packs.controller';
import { GamePacksService } from './game-packs.service';
import { ARCHIVE_FETCHER, GuardedArchiveFetcher } from './git-source';

/**
 * Game packs on the server (#161, epic #158, docs/game-packs.md): the admin
 * routes, the build job and the guarded fetcher. Mounted with the storage
 * slice, which holds the packs.
 */
@Module({
  imports: [StorageProvidersModule, StorageConfigModule],
  controllers: [GamePacksAdminController],
  providers: [GamePacksService, GamePacksBuildHandler, { provide: ARCHIVE_FETCHER, useFactory: () => new GuardedArchiveFetcher() }],
  exports: [GamePacksService],
})
export class GamePacksModule {}
