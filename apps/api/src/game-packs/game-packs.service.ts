import { randomUUID } from 'node:crypto';
import { Transform, type Readable, type TransformCallback } from 'node:stream';

import { Inject, Injectable, Logger } from '@nestjs/common';
import { findPackType, packTypes } from '@ludexa/game-packs/node';
import { JobsService } from '@marinoscar/platform-api/jobs';
import { STORAGE_PROVIDER, StorageConfigService, buildObjectKey, type StorageProvider } from '@marinoscar/platform-api/storage';

import type { GamePack } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { badSource, busy, invalidUpload, notFound, sourceGone, storageNotConfigured, tooLarge, unknownType } from './game-packs.errors';
import { uploadFieldsSchema } from './game-packs.schemas';
import { archiveUrlFor, SOURCE_FETCH_LIMITS, SourceFetchError } from './git-source';

/** The job that builds a pack. Permanent once jobs of this type exist: never rename it. */
export const GAME_PACKS_BUILD_JOB = 'game-packs.build';
/** The upload's file field. */
export const PACK_FILE_FIELD = 'file';
/** The most bytes an uploaded source may have (the same cap as a fetched one). */
export const MAX_UPLOAD_BYTES = SOURCE_FETCH_LIMITS.maxBytes;

export const sourceKey = (id: string) => buildObjectKey('game-packs', {}, 'sources', `${id}.zip`);
export const packKey = (packId: string, sha256: string) => buildObjectKey('game-packs', {}, 'packs', packId, `${sha256}.zip`);

/** What the admin API shows of a pack: never a storage key. */
export interface GamePackView {
  id: string;
  typeId: string;
  title: string;
  status: string;
  errorCode: string | null;
  errorDetail: string | null;
  sourceKind: string;
  sourceUrl: string | null;
  sourceRef: string | null;
  /** True when devices have a pack to download (the last good build), whatever the latest build's status. */
  available: boolean;
  sha256: string | null;
  sizeBytes: string | null;
  contentVersion: number;
  fileCount: number | null;
  builtAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export function toView(row: GamePack): GamePackView {
  return {
    id: row.id,
    typeId: row.typeId,
    title: row.title,
    status: row.status,
    errorCode: row.errorCode,
    errorDetail: row.errorDetail,
    sourceKind: row.sourceKind,
    sourceUrl: row.sourceUrl,
    sourceRef: row.sourceRef,
    available: row.objectKey !== null,
    sha256: row.sha256,
    sizeBytes: row.sizeBytes === null ? null : row.sizeBytes.toString(),
    contentVersion: row.contentVersion,
    fileCount: row.fileCount,
    builtAt: row.builtAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

/** A multipart part as `@fastify/multipart` yields it. */
/** What a player's device sees of a pack (#162): enough to fetch it and check it, nothing more. */
export interface PlayerPackView {
  id: string;
  typeId: string;
  title: string;
  /** Goes up by one at every successful build. */
  version: number;
  sha256: string;
  sizeBytes: string;
}

export function toPlayerView(row: GamePack): PlayerPackView {
  return { id: row.id, typeId: row.typeId, title: row.title, version: row.contentVersion, sha256: row.sha256 ?? '', sizeBytes: String(row.sizeBytes ?? 0) };
}

export interface UploadPart {
  type: 'field' | 'file';
  fieldname: string;
  value?: unknown;
  file?: Readable & { truncated?: boolean };
}

/** Counts bytes on their way to storage and stops past the cap. */
class CappedCount extends Transform {
  bytes = 0;
  failure: Error | null = null;
  constructor(private readonly max: number) {
    super();
  }
  override _transform(chunk: Buffer, _encoding: BufferEncoding, done: TransformCallback): void {
    this.bytes += chunk.length;
    if (this.bytes > this.max) {
      this.failure = tooLarge(this.max);
      done(this.failure);
      return;
    }
    done(null, chunk);
  }
}

/**
 * Game packs on the server (#161): the admin side. Adding or replacing a pack
 * records its source and queues `game-packs.build`; the job fetches or reads the
 * source, builds the pack with `@ludexa/game-packs` and stores it. A game has
 * one pack; while its build runs, a new source is refused (`GAME_PACK_BUSY`).
 */
@Injectable()
export class GamePacksService {
  private readonly logger = new Logger(GamePacksService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly jobs: JobsService,
    @Inject(STORAGE_PROVIDER) private readonly storage: StorageProvider,
    private readonly storageConfig: StorageConfigService,
  ) {}

  async list(): Promise<{ packs: GamePackView[]; types: { id: string; defaultTitle: string }[] }> {
    const rows = await this.prisma.gamePack.findMany({ orderBy: { typeId: 'asc' } });
    return { packs: rows.map(toView), types: packTypes().map((type) => ({ id: type.id, defaultTitle: type.defaults.title })) };
  }

  /**
   * The packs a player's device can download (#162): every pack with a built file,
   * also while a rebuild runs or after one failed (the last good pack stays served).
   */
  async playerList(): Promise<{ packs: PlayerPackView[] }> {
    const rows = await this.prisma.gamePack.findMany({ where: { objectKey: { not: null } }, orderBy: { typeId: 'asc' } });
    return { packs: rows.map(toPlayerView) };
  }

  /** A pack's file, for a player's download. A pack with no built file is not found. */
  async openDownload(id: string): Promise<{ pack: PlayerPackView; stream: Readable }> {
    const row = await this.prisma.gamePack.findUnique({ where: { id } });
    if (!row || row.objectKey === null) throw notFound();
    await this.assertStorage();
    return { pack: toPlayerView(row), stream: await this.storage.download(row.objectKey) };
  }

  /** Adds (or replaces) a game's pack from a Git or `.zip` address. */
  async addFromGit(userId: string, input: { typeId: string; title?: string; url: string; ref?: string }): Promise<GamePackView> {
    const type = findPackType(input.typeId);
    if (!type) throw unknownType(input.typeId);
    this.checkAddress(input.url, input.ref);
    await this.assertStorage();
    const existing = await this.prisma.gamePack.findUnique({ where: { typeId: type.id } });
    if (existing?.status === 'processing') throw busy();
    const source = { sourceKind: 'git', sourceUrl: input.url.trim(), sourceRef: input.ref ?? null, sourceKey: null };
    const row = existing
      ? await this.prisma.gamePack.update({ where: { id: existing.id }, data: { ...source, title: input.title ?? existing.title, status: 'processing', errorCode: null, errorDetail: null } })
      : await this.prisma.gamePack.create({ data: { ...source, typeId: type.id, title: input.title ?? type.defaults.title, status: 'processing', createdById: userId } });
    if (existing?.sourceKey) await this.deleteObject(existing.sourceKey);
    await this.enqueue(row.id);
    return toView(row);
  }

  /** Replaces the source, renames, or rebuilds from the saved address. */
  async update(id: string, input: { title?: string; url?: string; ref?: string }): Promise<GamePackView> {
    const row = await this.prisma.gamePack.findUnique({ where: { id } });
    if (!row) throw notFound();
    if (row.status === 'processing') throw busy();
    if (input.url === undefined && input.ref === undefined && input.title !== undefined) {
      return toView(await this.prisma.gamePack.update({ where: { id }, data: { title: input.title } }));
    }
    const url = input.url ?? row.sourceUrl;
    if (url === null) throw sourceGone();
    const ref = input.url !== undefined ? input.ref : (input.ref ?? row.sourceRef ?? undefined);
    this.checkAddress(url, ref);
    await this.assertStorage();
    const updated = await this.prisma.gamePack.update({
      where: { id },
      data: { title: input.title ?? row.title, sourceKind: 'git', sourceUrl: url.trim(), sourceRef: ref ?? null, sourceKey: null, status: 'processing', errorCode: null, errorDetail: null },
    });
    if (row.sourceKey) await this.deleteObject(row.sourceKey);
    await this.enqueue(id);
    return toView(updated);
  }

  /**
   * Adds (or replaces) a game's pack from an uploaded `.zip` (multipart: the
   * fields `typeId` and optional `title` first, then the file). The file
   * streams to storage, never buffered, and is refused past the cap.
   */
  async addFromUpload(userId: string, parts: AsyncIterable<UploadPart>): Promise<GamePackView> {
    const raw: Record<string, string> = {};
    const id = randomUUID();
    const key = sourceKey(id);
    let stored = false;
    let target: { typeId: string; title?: string } | null = null;
    let existing: GamePack | null = null;
    try {
      for await (const part of parts) {
        if (part.type === 'field') {
          if (part.fieldname in raw) throw invalidUpload(`The field "${part.fieldname}" was sent twice.`);
          raw[part.fieldname] = String(part.value ?? '');
          continue;
        }
        const file = part.file!;
        if (part.fieldname !== PACK_FILE_FIELD || stored) {
          file.resume();
          throw invalidUpload(`Send exactly one file, in the "${PACK_FILE_FIELD}" field, after the other fields.`);
        }
        try {
          const fields = uploadFieldsSchema.safeParse(raw);
          if (!fields.success) throw invalidUpload('Send "typeId" (and optionally "title") before the file.');
          if (!findPackType(fields.data.typeId)) throw unknownType(fields.data.typeId);
          await this.assertStorage();
          existing = await this.prisma.gamePack.findUnique({ where: { typeId: fields.data.typeId } });
          if (existing?.status === 'processing') throw busy();
          target = fields.data;
        } catch (error) {
          file.resume();
          throw error;
        }
        await this.storeUpload(key, file);
        stored = true;
      }
      if (!stored || target === null) throw invalidUpload(`Send the .zip in the "${PACK_FILE_FIELD}" field.`);
    } catch (error) {
      if (stored) await this.deleteObject(key);
      throw error;
    }
    const type = findPackType(target.typeId)!;
    const source = { sourceKind: 'zip', sourceUrl: null, sourceRef: null, sourceKey: key };
    const row = existing
      ? await this.prisma.gamePack.update({ where: { id: existing.id }, data: { ...source, title: target.title ?? existing.title, status: 'processing', errorCode: null, errorDetail: null } })
      : await this.prisma.gamePack.create({ data: { ...source, typeId: type.id, title: target.title ?? type.defaults.title, status: 'processing', createdById: userId } });
    if (existing?.sourceKey) await this.deleteObject(existing.sourceKey);
    await this.enqueue(row.id);
    return toView(row);
  }

  /** Removes a pack: its stored objects, then the row. Devices drop it at their next check. */
  async remove(id: string): Promise<void> {
    const row = await this.prisma.gamePack.findUnique({ where: { id } });
    if (!row) throw notFound();
    for (const key of [row.objectKey, row.sourceKey]) if (key) await this.deleteObject(key);
    await this.prisma.gamePack.delete({ where: { id } });
  }

  private checkAddress(url: string, ref?: string): void {
    try {
      archiveUrlFor(url, ref);
    } catch (error) {
      if (error instanceof SourceFetchError) throw badSource(error.code, error.detail);
      throw error;
    }
  }

  private async assertStorage(): Promise<void> {
    try {
      if ((await this.storageConfig.resolve()).configured) return;
    } catch (error) {
      this.logger.warn(`Cannot resolve the storage configuration: ${error instanceof Error ? error.message : String(error)}`);
    }
    throw storageNotConfigured();
  }

  private async storeUpload(key: string, file: Readable & { truncated?: boolean }): Promise<void> {
    const counter = new CappedCount(MAX_UPLOAD_BYTES);
    file.on('limit', () => counter.destroy(tooLarge(MAX_UPLOAD_BYTES)));
    file.on('error', (error) => counter.destroy(error));
    file.pipe(counter);
    try {
      await this.storage.upload(key, counter, { mimeType: 'application/zip', metadata: { purpose: 'game-pack-source' } });
    } catch (error) {
      file.resume();
      await this.deleteObject(key);
      throw counter.failure ?? error;
    }
    if (counter.failure || file.truncated) {
      await this.deleteObject(key);
      throw counter.failure ?? tooLarge(MAX_UPLOAD_BYTES);
    }
    if (counter.bytes === 0) {
      await this.deleteObject(key);
      throw invalidUpload('The file is empty.');
    }
  }

  private async enqueue(packId: string): Promise<void> {
    await this.jobs.enqueue({ type: GAME_PACKS_BUILD_JOB, reason: 'upload', subjectType: 'game-pack', subjectId: packId, payload: { packId }, orgId: null });
  }

  private async deleteObject(key: string): Promise<void> {
    try {
      await this.storage.delete(key);
    } catch (error) {
      this.logger.warn(`Could not delete a game pack object: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
}
