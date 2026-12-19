import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';

import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { buildPackNode, CollectionPackError, DosPackError, findPackType, PackBuildError, PackImportError, sourceFromZip, SOURCE_ARCHIVE_LIMITS } from '@ludexa/game-packs/node';
import { JobHandlerRegistry, type Job, type JobHandler } from '@marinoscar/platform-api/jobs';
import { STORAGE_PROVIDER, type StorageProvider } from '@marinoscar/platform-api/storage';

import { PrismaService } from '../prisma/prisma.service';
import { GAME_PACKS_BUILD_JOB, packKey } from './game-packs.service';
import { ARCHIVE_FETCHER, archiveUrlFor, SOURCE_FETCH_LIMITS, SourceFetchError, type ArchiveFetcher } from './git-source';

/** A build that ends Failed, with the code the admin page shows. */
class BuildRefused extends Error {
  constructor(
    readonly code: string,
    readonly detail: string,
  ) {
    super(`${code}: ${detail}`);
  }
}

async function readCapped(stream: Readable, max: number): Promise<Uint8Array> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of stream) {
    const buffer = Buffer.from(chunk as Buffer);
    total += buffer.length;
    if (total > max) {
      stream.destroy();
      throw new BuildRefused('too_large', 'upload');
    }
    chunks.push(buffer);
  }
  return new Uint8Array(Buffer.concat(chunks));
}

/**
 * `game-packs.build` (#161): turns a pack's source (a Git address fetched
 * through the egress guard, or an uploaded `.zip` in storage) into the pack
 * devices download, with `@ludexa/game-packs`, the same code as the CLI, then
 * checks it with the device's own importer. A good build is stored under
 * `game-packs/packs/<id>/<sha256>.zip` and served from then on; the previous one
 * is deleted. A refused source ends Failed with its code and is not retried;
 * the last good pack stays served. An unexpected error is retried once.
 *
 * Server only: it writes storage and the row as it goes, so it carries neither
 * `nodeResultSchema` nor `persistNodeResult`.
 */
@Injectable()
export class GamePacksBuildHandler implements JobHandler, OnModuleInit {
  readonly type = GAME_PACKS_BUILD_JOB;
  readonly label = 'Build a game pack';
  readonly profile = { maxRuntimeMs: 10 * 60_000, maxAttempts: 2 };
  private readonly logger = new Logger(GamePacksBuildHandler.name);

  constructor(
    private readonly registry: JobHandlerRegistry,
    private readonly prisma: PrismaService,
    @Inject(STORAGE_PROVIDER) private readonly storage: StorageProvider,
    @Inject(ARCHIVE_FETCHER) private readonly fetcher: ArchiveFetcher,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  async process(job: Job): Promise<void> {
    const packId = (job.payload as { packId?: unknown } | null)?.packId;
    if (typeof packId !== 'string') return;
    const row = await this.prisma.gamePack.findUnique({ where: { id: packId } });
    if (!row || row.status !== 'processing') return;
    try {
      const type = findPackType(row.typeId);
      if (!type) throw new BuildRefused('unknown_type', row.typeId);
      const archive = await this.readSource(row);
      const pack = buildPackNode(await sourceFromZip(archive, type), type, { title: row.title });
      // The pack type's own device-side check, run here so a pack a device would refuse is never served.
      await type.validateBuilt?.(pack.zip);
      const sha256 = sha256Hex(pack.zip);
      const key = packKey(row.id, sha256);
      await this.storage.upload(key, readableOf(pack.zip), { mimeType: 'application/zip', metadata: { purpose: 'game-pack' } });
      const updated = await this.prisma.gamePack.updateMany({
        where: { id: row.id, status: 'processing', updatedAt: row.updatedAt },
        data: {
          status: 'ready',
          errorCode: null,
          errorDetail: null,
          objectKey: key,
          sha256,
          sizeBytes: BigInt(pack.zip.byteLength),
          contentVersion: { increment: 1 },
          fileCount: pack.manifest.files.length,
          builtAt: new Date(),
          sourceKey: null,
        },
      });
      if (updated.count === 0) {
        // Removed, changed, or built by another run meanwhile: keep nothing of this build, but
        // never delete the file the row now serves (the same game files give the same key).
        const now = await this.prisma.gamePack.findUnique({ where: { id: row.id }, select: { objectKey: true } });
        if (key !== row.objectKey && key !== now?.objectKey) await this.deleteObject(key);
        return;
      }
      if (row.objectKey && row.objectKey !== key) await this.deleteObject(row.objectKey);
      if (row.sourceKey) await this.deleteObject(row.sourceKey);
      this.logger.log(`job ${job.id}: game pack ${row.typeId} ready (${pack.manifest.files.length} files, ${pack.zip.byteLength} bytes)`);
    } catch (error) {
      const refusal = asRefusal(error);
      if (refusal === null) {
        await this.fail(row.id, 'internal', 'build');
        throw error;
      }
      this.logger.warn(`job ${job.id}: game pack ${row.typeId} refused: ${refusal.code}`);
      await this.fail(row.id, refusal.code, refusal.detail);
      if (row.sourceKey) await this.deleteObject(row.sourceKey);
      await this.prisma.gamePack.updateMany({ where: { id: row.id, sourceKey: row.sourceKey }, data: { sourceKey: null } });
    }
  }

  private async readSource(row: { sourceKind: string; sourceUrl: string | null; sourceRef: string | null; sourceKey: string | null }): Promise<Uint8Array> {
    if (row.sourceKind === 'git') {
      if (row.sourceUrl === null) throw new BuildRefused('bad_url', 'address');
      return this.fetcher.fetch(archiveUrlFor(row.sourceUrl, row.sourceRef ?? undefined));
    }
    if (row.sourceKey === null) throw new BuildRefused('source_gone', 'upload');
    return readCapped(await this.storage.download(row.sourceKey), Math.min(SOURCE_ARCHIVE_LIMITS.maxArchiveBytes, SOURCE_FETCH_LIMITS.maxBytes));
  }

  private async fail(id: string, code: string, detail: string): Promise<void> {
    await this.prisma.gamePack.updateMany({ where: { id }, data: { status: 'failed', errorCode: code.slice(0, 32), errorDetail: detail.slice(0, 300) } });
  }

  private async deleteObject(key: string): Promise<void> {
    try {
      await this.storage.delete(key);
    } catch (error) {
      this.logger.warn(`Could not delete a game pack object: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
}

function asRefusal(error: unknown): { code: string; detail: string } | null {
  if (error instanceof BuildRefused || error instanceof PackBuildError || error instanceof SourceFetchError) return { code: error.code, detail: error.detail };
  if (error instanceof PackImportError) return { code: `import_${error.code}`, detail: error.detail.split(':')[0] ?? '' };
  if (error instanceof DosPackError || error instanceof CollectionPackError) return { code: `import_${error.code}`, detail: error.detail };
  return null;
}

const sha256Hex = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');
const readableOf = (bytes: Uint8Array): Readable => Readable.from([Buffer.from(bytes)]);
