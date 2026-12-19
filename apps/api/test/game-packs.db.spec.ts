// #161: game packs on the server, against a real, migrated PostgreSQL. An administrator adds a
// game's pack from a Git address or an uploaded .zip; the `game-packs.build` job builds it with
// @ludexa/game-packs (the CLI's own code), checks it with the device's importer and stores it.
// A refused source ends Failed with its code and the last good pack stays served; a player who
// is not an administrator gets 403; a pack being built cannot be replaced (409).
// #162: every signed-in player (web session or the Android app's device token) lists the packs
// and downloads them; a signed-out, deactivated or revoked caller gets 401, and no game-pack
// route answers anyone who is not signed in.
//
// Faked: object storage (in memory) and the archive fetcher (it serves the cleared fixture pack
// shaped like a host's archive download). The game files are the cleared CC0 fixture
// (games/retro-adventure/fixtures/pack-original), never the original game's files.
const ORIGINAL_KEY = process.env.SECRETS_ENCRYPTION_KEY;
process.env.SECRETS_ENCRYPTION_KEY ||= Buffer.alloc(32, 7).toString('base64');

import 'reflect-metadata';

import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { deflateRawSync } from 'node:zlib';

import fastifyCookie from '@fastify/cookie';
import multipart from '@fastify/multipart';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { ModulesContainer } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { folderRoot, folderSource, validateDosPack, validatePackArchive, writeZip } from '@ludexa/game-packs/node';
import type { Job } from '@marinoscar/platform-api/jobs';
import { STORAGE_PROVIDER, StorageConfigService } from '@marinoscar/platform-api/storage';

import { AppModule } from '../src/app.module';
import { GamePacksBuildHandler } from '../src/game-packs/game-packs-build.job';
import { ARCHIVE_FETCHER, SourceFetchError, type ArchiveFetcher } from '../src/game-packs/git-source';
import { isSliceEnabled } from '../src/platform/slices/manifest';
import { PrismaService } from '../src/prisma/prisma.service';

const describeIfEnabled = isSliceEnabled('storage') ? describe : describe.skip;

class MemoryStorage {
  readonly kind = 'memory';
  readonly objects = new Map<string, Buffer>();
  async upload(key: string, stream: Readable): Promise<{ key: string; bucket: string; location: string }> {
    const chunks: Buffer[] = [];
    for await (const chunk of stream) chunks.push(Buffer.from(chunk as Buffer));
    this.objects.set(key, Buffer.concat(chunks));
    return { key, bucket: 'test-bucket', location: `memory://test-bucket/${key}` };
  }
  async download(key: string): Promise<Readable> {
    const bytes = this.objects.get(key);
    if (!bytes) throw new Error(`no object ${key}`);
    return Readable.from([bytes]);
  }
  async delete(key: string): Promise<void> {
    this.objects.delete(key);
  }
  async exists(key: string): Promise<boolean> {
    return this.objects.has(key);
  }
}

const storageConfig = { resolve: async () => ({ configured: true, provider: 's3', config: { provider: 's3', bucket: 'test-bucket' }, missing: [] }) };

/** The fixture's game files, zipped as a Git host's archive download (`<repo>-<ref>/assets/...`). */
const fixtureZip = (prefix: string): Buffer => {
  const root = folderRoot(join(__dirname, '..', '..', '..', 'games', 'retro-adventure', 'fixtures', 'pack-original'), 'assets');
  if (!root) throw new Error('fixture pack missing');
  const source = folderSource(root, 'assets');
  return Buffer.from(writeZip(source.list().map((path) => ({ path: `${prefix}${path}`, data: new Uint8Array(source.read(path)) })), (d) => deflateRawSync(d)));
};

/** The fetcher, scripted per address: no network. */
class FakeFetcher implements ArchiveFetcher {
  readonly fetched: string[] = [];
  answers = new Map<string, Buffer | SourceFetchError>();
  async fetch(url: string): Promise<Uint8Array> {
    this.fetched.push(url);
    const answer = this.answers.get(url);
    if (answer === undefined) throw new SourceFetchError('http_status', '404');
    if (answer instanceof SourceFetchError) throw answer;
    return new Uint8Array(answer);
  }
}

function multipartBody(fields: Record<string, string>, file: Buffer, field = 'file'): { payload: Buffer; headers: Record<string, string> } {
  const boundary = `----ludexa-${Date.now()}`;
  const parts: Buffer[] = [];
  for (const [name, value] of Object.entries(fields)) parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`));
  parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${field}"; filename="game.zip"\r\nContent-Type: application/zip\r\n\r\n`), file, Buffer.from(`\r\n--${boundary}--\r\n`));
  return { payload: Buffer.concat(parts), headers: { 'content-type': `multipart/form-data; boundary=${boundary}` } };
}

interface PackView {
  id: string;
  typeId: string;
  title: string;
  status: string;
  errorCode: string | null;
  sha256: string | null;
  sizeBytes: string | null;
  contentVersion: number;
  fileCount: number | null;
  available: boolean;
}

describeIfEnabled('Game packs on the server (#161)', () => {
  let app: NestFastifyApplication;
  let prisma: PrismaService;
  let handler: GamePacksBuildHandler;
  const storage = new MemoryStorage();
  const fetcher = new FakeFetcher();
  let admin = '';
  let player = '';
  const run = `${Date.now()}`;
  const REPO = 'https://github.com/owner-a/game-files';
  const ARCHIVE = `${REPO}/archive/HEAD.zip`;

  const login = async (role: string) => {
    const res = await app.inject({ method: 'POST', url: '/api/auth/test/login', payload: { email: `packs-${role}-${run}@example.test`, role } });
    if (typeof res.headers.location !== 'string') throw new Error(`test login as ${role}: ${res.statusCode} ${res.body}`);
    return new URL(res.headers.location).searchParams.get('token') ?? '';
  };
  const as = (token: string) => ({ authorization: `Bearer ${token}` });
  const download = (id: string, token: string) => app.inject({ method: 'GET', url: `/api/game-packs/${id}/download`, headers: as(token) });
  /** Runs the build job the route enqueued (as the worker does) and returns the settled pack. */
  const build = async (pack: PackView): Promise<PackView> => {
    const job = await prisma.job.findFirst({ where: { type: 'game-packs.build', subjectId: pack.id }, orderBy: { createdAt: 'desc' } });
    expect(job).not.toBeNull();
    // The app's own worker may pick the job up first; either way the row settles once.
    await handler.process(job as unknown as Job);
    for (let i = 0; i < 100 && (await prisma.gamePack.findUnique({ where: { id: pack.id } }))?.status === 'processing'; i += 1) await new Promise((r) => setTimeout(r, 100));
    const list = await app.inject({ method: 'GET', url: '/api/admin/game-packs', headers: as(admin) });
    return (list.json().data.packs as PackView[]).find((p) => p.id === pack.id)!;
  };
  const object = (key: string | null) => (key === null ? undefined : storage.objects.get(key));

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(STORAGE_PROVIDER)
      .useValue(storage)
      .overrideProvider(StorageConfigService)
      .useValue(storageConfig)
      .overrideProvider(ARCHIVE_FETCHER)
      .useValue(fetcher)
      .compile();
    app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    await app.register(fastifyCookie, { secret: process.env.COOKIE_SECRET || process.env.JWT_SECRET });
    await app.register(multipart, { limits: { fileSize: 300 * 1024 * 1024, files: 1 } });
    app.setGlobalPrefix('api');
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    prisma = app.get(PrismaService);
    handler = app.get(GamePacksBuildHandler);
    await prisma.gamePack.deleteMany({});
    admin = await login('admin');
    player = await login('viewer');
  });

  afterAll(async () => {
    if (prisma) {
      await prisma.gamePack.deleteMany({});
      await prisma.job.deleteMany({ where: { type: 'game-packs.build' } });
    }
    await app?.close();
    if (ORIGINAL_KEY === undefined) delete process.env.SECRETS_ENCRYPTION_KEY;
  });

  it('lists the games that take a pack; only an administrator may see or change packs', async () => {
    const list = await app.inject({ method: 'GET', url: '/api/admin/game-packs', headers: as(admin) });
    expect(list.statusCode).toBe(200);
    expect(list.json().data).toEqual({ packs: [], types: [{ id: 'retro-adventure', defaultTitle: 'Prince of Persia' }, { id: 'dos-games', defaultTitle: 'DOS Games' }, { id: 'doom', defaultTitle: 'Classic Shooter' }, { id: 'scummvm', defaultTitle: 'Classic Adventures' }] });
    expect((await app.inject({ method: 'GET', url: '/api/admin/game-packs', headers: as(player) })).statusCode).toBe(403);
    expect((await app.inject({ method: 'GET', url: '/api/admin/game-packs' })).statusCode).toBe(401);
    const add = await app.inject({ method: 'POST', url: '/api/admin/game-packs', headers: as(player), payload: { typeId: 'retro-adventure', url: REPO } });
    expect(add.statusCode).toBe(403);
  });

  it('builds a pack from a Git address, stores it and keeps no source', async () => {
    fetcher.answers.set(ARCHIVE, fixtureZip('game-files-main/'));
    const add = await app.inject({ method: 'POST', url: '/api/admin/game-packs', headers: as(admin), payload: { typeId: 'retro-adventure', url: REPO } });
    expect(add.statusCode).toBe(202);
    const queued = add.json().data as PackView;
    expect(queued).toMatchObject({ typeId: 'retro-adventure', title: 'Prince of Persia', status: 'processing', available: false });
    expect(JSON.stringify(add.json())).not.toMatch(/game-packs\//); // no storage key leaves the server

    // A second change while it builds is refused.
    const again = await app.inject({ method: 'POST', url: '/api/admin/game-packs', headers: as(admin), payload: { typeId: 'retro-adventure', url: REPO } });
    expect(again.statusCode).toBe(409);
    expect(again.json().details.reason).toBe('GAME_PACK_BUSY');

    const ready = await build(queued);
    expect(fetcher.fetched).toContain(ARCHIVE);
    expect(ready).toMatchObject({ status: 'ready', errorCode: null, contentVersion: 1, available: true });
    expect(ready.fileCount).toBeGreaterThan(5);
    const row = await prisma.gamePack.findUniqueOrThrow({ where: { id: ready.id } });
    expect(row.objectKey).toBe(`game-packs/packs/${ready.id}/${ready.sha256}.zip`);
    const stored = object(row.objectKey)!;
    expect(String(stored.length)).toBe(ready.sizeBytes);
    // The stored pack is accepted by the device's own importer.
    expect((await validatePackArchive(new Uint8Array(stored))).manifest.contentPackId).toBe('prince-of-persia');
    expect([...storage.objects.keys()].filter((key) => key.includes('/sources/'))).toEqual([]);
  });

  it('players list the packs and download one with the web session or the device token (#162)', async () => {
    const pack = await prisma.gamePack.findUniqueOrThrow({ where: { typeId: 'retro-adventure' } });
    const list = await app.inject({ method: 'GET', url: '/api/game-packs', headers: as(player) });
    expect(list.statusCode).toBe(200);
    expect(list.json().data.packs).toEqual([
      { id: pack.id, typeId: 'retro-adventure', title: 'Prince of Persia', version: 1, sha256: pack.sha256, sizeBytes: String(pack.sizeBytes) },
    ]);
    expect(JSON.stringify(list.json())).not.toMatch(/game-packs\/|sourceUrl|github/); // no storage key, no source

    const file = await download(pack.id, player);
    expect(file.statusCode).toBe(200);
    expect(file.headers['content-type']).toBe('application/zip');
    expect(file.headers['cache-control']).toBe('private, no-store');
    expect(file.headers.etag).toBe(`"${pack.sha256}"`);
    expect(String(file.headers['content-disposition'])).toBe('attachment; filename="retro-adventure-1.zip"');
    expect(file.rawPayload.equals(storage.objects.get(pack.objectKey!)!)).toBe(true);

    // The Android app's device token works the same; a revoked one is refused.
    const pat = await app.inject({ method: 'POST', url: '/api/pat', headers: as(player), payload: { name: 'phone', durationValue: 30, durationUnit: 'days' } });
    expect(pat.statusCode).toBe(201);
    const device = pat.json().data as { id: string; token: string };
    expect((await download(pack.id, device.token)).statusCode).toBe(200);
    expect((await app.inject({ method: 'DELETE', url: `/api/pat/${device.id}`, headers: as(player) })).statusCode).toBeLessThan(300);
    expect((await download(pack.id, device.token)).statusCode).toBe(401);

    // Unknown pack: 404. Not signed in: 401 on both routes.
    expect((await download('00000000-0000-4000-8000-000000000000', player)).statusCode).toBe(404);
    expect((await app.inject({ method: 'GET', url: '/api/game-packs' })).statusCode).toBe(401);
    expect((await app.inject({ method: 'GET', url: `/api/game-packs/${pack.id}/download` })).statusCode).toBe(401);
  });

  it('a deactivated player is refused, with the access token in hand and the device token (#162)', async () => {
    const email = `packs-deactivated-${run}@example.test`;
    const res = await app.inject({ method: 'POST', url: '/api/auth/test/login', payload: { email, role: 'viewer' } });
    const access = new URL(String(res.headers.location)).searchParams.get('token') ?? '';
    const pat = await app.inject({ method: 'POST', url: '/api/pat', headers: as(access), payload: { name: 'phone', durationValue: 30, durationUnit: 'days' } });
    const device = (pat.json().data as { token: string }).token;
    const pack = await prisma.gamePack.findUniqueOrThrow({ where: { typeId: 'retro-adventure' } });
    expect((await download(pack.id, device)).statusCode).toBe(200);

    const user = await prisma.user.findUniqueOrThrow({ where: { email } });
    expect((await app.inject({ method: 'PATCH', url: `/api/users/${user.id}`, headers: as(admin), payload: { isActive: false } })).statusCode).toBe(200);
    expect((await download(pack.id, access)).statusCode).toBe(401);
    expect((await download(pack.id, device)).statusCode).toBe(401);
    expect((await app.inject({ method: 'GET', url: '/api/game-packs', headers: as(device) })).statusCode).toBe(401);

    // Recovery: reactivated, the device token works again.
    expect((await app.inject({ method: 'PATCH', url: `/api/users/${user.id}`, headers: as(admin), payload: { isActive: true } })).statusCode).toBe(200);
    expect((await download(pack.id, device)).statusCode).toBe(200);
  });

  it('no game-pack route answers a caller who is not signed in (route scan, #162)', async () => {
    // Every handler of every controller whose path names game-packs, read from Nest's own metadata.
    const verbs = ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'ALL', 'OPTIONS', 'HEAD'];
    const id = (await prisma.gamePack.findUniqueOrThrow({ where: { typeId: 'retro-adventure' } })).id;
    const found: string[] = [];
    for (const moduleRef of app.get(ModulesContainer).values()) {
      for (const wrapper of moduleRef.controllers.values()) {
        const type = wrapper.metatype as (new (...args: never[]) => unknown) | null;
        if (!type) continue;
        const base = String(Reflect.getMetadata(PATH_METADATA, type) ?? '');
        if (!base.includes('game-packs')) continue;
        for (const name of Object.getOwnPropertyNames(type.prototype)) {
          const handler = type.prototype[name] as unknown;
          if (name === 'constructor' || typeof handler !== 'function' || Reflect.getMetadata(PATH_METADATA, handler) === undefined) continue;
          const method = verbs[Reflect.getMetadata(METHOD_METADATA, handler) as number];
          const sub = String(Reflect.getMetadata(PATH_METADATA, handler)).replace(/^\/|\/$/g, '');
          const url = `/api/${base.replace(/^\/|\/$/g, '')}${sub ? `/${sub}` : ''}`.replace(':id', id);
          const res = await app.inject({ method: method as 'GET', url });
          found.push(`${method} ${url.replace(id, ':id')} ${res.statusCode}`);
        }
      }
    }
    expect(found.sort()).toEqual(
      [
        'DELETE /api/admin/game-packs/:id 401',
        'GET /api/admin/game-packs 401',
        'GET /api/game-packs 401',
        'GET /api/game-packs/:id/download 401',
        'POST /api/admin/game-packs 401',
        'POST /api/admin/game-packs/upload 401',
        'PUT /api/admin/game-packs/:id 401',
      ].sort(),
    );
  });

  it('a refused rebuild ends Failed with its code and keeps serving the last good pack', async () => {
    const before = await prisma.gamePack.findUniqueOrThrow({ where: { typeId: 'retro-adventure' } });
    fetcher.answers.set(`${REPO}/archive/broken.zip`, Buffer.from('not a zip'));
    const put = await app.inject({ method: 'PUT', url: `/api/admin/game-packs/${before.id}`, headers: as(admin), payload: { ref: 'broken' } });
    expect(put.statusCode).toBe(202);
    const failed = await build(put.json().data as PackView);
    expect(failed).toMatchObject({ status: 'failed', errorCode: 'bad_zip', available: true, contentVersion: 1, sha256: before.sha256 });
    expect(object(before.objectKey)).toBeDefined();

    // A source with no game files and a fetch the guard refused, each with its own code.
    fetcher.answers.set(`${REPO}/archive/empty.zip`, Buffer.from(writeZip([{ path: 'README.md', data: new Uint8Array([104, 105]) }], (d) => deflateRawSync(d))));
    expect(await build((await app.inject({ method: 'PUT', url: `/api/admin/game-packs/${before.id}`, headers: as(admin), payload: { ref: 'empty' } })).json().data)).toMatchObject({ errorCode: 'not_game_files' });
    fetcher.answers.set(`${REPO}/archive/private.zip`, new SourceFetchError('private_address', 'github.com'));
    expect(await build((await app.inject({ method: 'PUT', url: `/api/admin/game-packs/${before.id}`, headers: as(admin), payload: { ref: 'private' } })).json().data)).toMatchObject({ errorCode: 'private_address' });

    // An address the server will not fetch is refused before anything is queued.
    const bad = await app.inject({ method: 'PUT', url: `/api/admin/game-packs/${before.id}`, headers: as(admin), payload: { url: 'http://github.com/owner-a/game-files' } });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().details).toMatchObject({ reason: 'GAME_PACK_BAD_SOURCE', code: 'not_https' });
    expect((await app.inject({ method: 'POST', url: '/api/admin/game-packs', headers: as(admin), payload: { typeId: 'no-such-game', url: REPO } })).json().details.reason).toBe('GAME_PACK_UNKNOWN_TYPE');

    // Renaming needs no rebuild.
    const renamed = await app.inject({ method: 'PUT', url: `/api/admin/game-packs/${before.id}`, headers: as(admin), payload: { title: 'Classic adventure' } });
    expect(renamed.statusCode).toBe(202);
    expect(renamed.json().data).toMatchObject({ title: 'Classic adventure', status: 'failed', available: true });
  });

  it('replaces the pack from an uploaded .zip, deletes the old file, and removes it', async () => {
    const before = await prisma.gamePack.findUniqueOrThrow({ where: { typeId: 'retro-adventure' } });
    const body = multipartBody({ typeId: 'retro-adventure', title: 'Uploaded copy' }, fixtureZip('My Download/'));
    const res = await app.inject({ method: 'POST', url: '/api/admin/game-packs/upload', headers: { ...body.headers, ...as(admin) }, payload: body.payload });
    expect(res.statusCode).toBe(202);
    const queued = res.json().data as PackView;
    expect(queued).toMatchObject({ id: before.id, status: 'processing', title: 'Uploaded copy' });
    // While it rebuilds, players keep the last good pack.
    expect((await download(before.id, player)).statusCode).toBe(200);
    expect([...storage.objects.keys()].some((key) => key.includes('/sources/'))).toBe(true);

    const ready = await build(queued);
    expect(ready).toMatchObject({ status: 'ready', contentVersion: 2, available: true });
    const after = await prisma.gamePack.findUniqueOrThrow({ where: { id: before.id } });
    expect(after.sourceKind).toBe('zip');
    // The same game files build the same pack: the key is the same, and nothing is left behind.
    expect(after.sha256 === before.sha256 ? after.objectKey === before.objectKey : object(before.objectKey) === undefined).toBe(true);
    expect([...storage.objects.keys()].filter((key) => key.includes('/sources/'))).toEqual([]);

    // A file in the wrong field, or fields after the file, is refused; nothing is stored.
    const wrong = multipartBody({ typeId: 'retro-adventure' }, fixtureZip(''), 'apk');
    const refused = await app.inject({ method: 'POST', url: '/api/admin/game-packs/upload', headers: { ...wrong.headers, ...as(admin) }, payload: wrong.payload });
    expect(refused.statusCode).toBe(400);
    expect(refused.json().details.reason).toBe('GAME_PACK_INVALID_UPLOAD');
    expect([...storage.objects.keys()].filter((key) => key.includes('/sources/'))).toEqual([]);

    const removed = await app.inject({ method: 'DELETE', url: `/api/admin/game-packs/${before.id}`, headers: as(admin) });
    expect(removed.statusCode).toBe(204);
    expect([...storage.objects.keys()].filter((key) => key.startsWith('game-packs/'))).toEqual([]);
    expect((await app.inject({ method: 'DELETE', url: `/api/admin/game-packs/${before.id}`, headers: as(admin) })).statusCode).toBe(404);
    expect((await download(before.id, player)).statusCode).toBe(404);
    expect((await app.inject({ method: 'GET', url: '/api/game-packs', headers: as(player) })).json().data.packs).toEqual([]);

    // A pack that has never built (Processing, no file) is neither listed nor served.
    const fresh = await app.inject({ method: 'POST', url: '/api/admin/game-packs', headers: as(admin), payload: { typeId: 'retro-adventure', url: REPO } });
    expect(fresh.statusCode).toBe(202);
    expect((await app.inject({ method: 'GET', url: '/api/game-packs', headers: as(player) })).json().data.packs).toEqual([]);
    expect((await download((fresh.json().data as PackView).id, player)).statusCode).toBe(404);
  });
  it('builds a DOS games pack from an uploaded .zip of game folders, and refuses one with no program (#172)', async () => {
    const zip = (files: Record<string, string>) => Buffer.from(writeZip(Object.entries(files).map(([path, text]) => ({ path, data: new TextEncoder().encode(text) })), (d) => deflateRawSync(d)));
    const body = multipartBody({ typeId: 'dos-games' }, zip({ 'dos/Tower/TOWER.EXE': 'MZ', 'dos/Tower/LEVELS.DAT': 'data', 'dos/Maze/MAZE.COM': 'x' }));
    const res = await app.inject({ method: 'POST', url: '/api/admin/game-packs/upload', headers: { ...body.headers, ...as(admin) }, payload: body.payload });
    expect(res.statusCode).toBe(202);
    const ready = await build(res.json().data as PackView);
    expect(ready).toMatchObject({ status: 'ready', typeId: 'dos-games', title: 'DOS Games', available: true });
    const row = await prisma.gamePack.findUniqueOrThrow({ where: { typeId: 'dos-games' } });
    const manifest = await validateDosPack(new Uint8Array(object(row.objectKey)!), async (b) => createHash('sha256').update(b).digest('hex'));
    expect(manifest.games.map((g) => [g.id, g.start])).toEqual([['maze', 'MAZE.COM'], ['tower', 'TOWER.EXE']]);
    expect((await app.inject({ method: 'GET', url: '/api/game-packs', headers: as(player) })).json().data.packs.map((p: PackView) => p.typeId)).toContain('dos-games');

    const none = multipartBody({ typeId: 'dos-games' }, zip({ 'docs/readme.txt': 'hello' }));
    const refused = await build((await app.inject({ method: 'POST', url: '/api/admin/game-packs/upload', headers: { ...none.headers, ...as(admin) }, payload: none.payload })).json().data as PackView);
    expect(refused).toMatchObject({ status: 'failed', errorCode: 'not_game_files', available: true, sha256: row.sha256 });
    expect((await app.inject({ method: 'DELETE', url: `/api/admin/game-packs/${row.id}`, headers: as(admin) })).statusCode).toBe(204);
  });
});
