// #12: an Android release goes through EAB's android-app slice end to end, against a real,
// migrated PostgreSQL: an administrator uploads a signed APK (as `ludexa android publish` does),
// it becomes the current release, any signed-in user sees it on the download page's route
// (`GET /api/android-app/releases/latest`), asks for a signed link, and the public download
// returns the same bytes as an APK attachment. A newer upload replaces it, an older one cannot
// become current without --force, and making the older one current again is the rollback.
//
// Object storage is the one part faked: a deployment's S3 bucket is replaced by an in-memory
// provider (`STORAGE_PROVIDER`) and a configured `StorageConfigService`; everything else is the
// app as it boots. Set LUDEXA_TEST_APK (with LUDEXA_TEST_APK_SHA256, the signer's colon-separated
// SHA-256) to upload a real signed APK instead of a ZIP-headed placeholder.
// The download link's signing key derives from the master key: set a test one before the first
// derivation (secret-cipher caches it), unless the environment has one.
const ORIGINAL_KEY = process.env.SECRETS_ENCRYPTION_KEY;
process.env.SECRETS_ENCRYPTION_KEY ||= Buffer.alloc(32, 7).toString('base64');

import 'reflect-metadata';

import { readFileSync } from 'node:fs';
import { Readable } from 'node:stream';

import fastifyCookie from '@fastify/cookie';
import multipart from '@fastify/multipart';
import { Test } from '@nestjs/testing';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { STORAGE_PROVIDER, StorageConfigService } from '@marinoscar/platform-api/storage';

import { ANDROID_IDENTITY_SOURCE } from '@app/shared';
import { AppModule } from '../src/app.module';
import { isSliceEnabled } from '../src/platform/slices/manifest';
import { PrismaService } from '../src/prisma/prisma.service';

const enabled = isSliceEnabled('android-app') && isSliceEnabled('storage');
const describeIfEnabled = enabled ? describe : describe.skip;

/** An in-memory bucket: what the slice writes, read back. */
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

const storageConfig = {
  resolve: async () => ({ configured: true, provider: 's3', config: { provider: 's3', bucket: 'test-bucket' }, missing: [] }),
};

const PACKAGE = ANDROID_IDENTITY_SOURCE.android?.applicationId ?? 'cr.marin.ludexa';
const SHA = process.env.LUDEXA_TEST_APK_SHA256 ?? Array.from({ length: 32 }, (_, i) => ((i * 7 + 5) % 256).toString(16).toUpperCase().padStart(2, '0')).join(':');
const APK: Buffer = process.env.LUDEXA_TEST_APK
  ? readFileSync(process.env.LUDEXA_TEST_APK)
  : Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.from('placeholder APK body for the release route test')]);

/** A multipart body: the fields first (checked before a byte is stored), then the APK. */
function multipartBody(fields: Record<string, string>, file: Buffer): { payload: Buffer; headers: Record<string, string> } {
  const boundary = `----ludexa-${Date.now()}`;
  const parts: Buffer[] = [];
  for (const [name, value] of Object.entries(fields)) {
    parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`));
  }
  parts.push(
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="apk"; filename="ludexa.apk"\r\nContent-Type: application/vnd.android.package-archive\r\n\r\n`),
    file,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  );
  return { payload: Buffer.concat(parts), headers: { 'content-type': `multipart/form-data; boundary=${boundary}` } };
}

describeIfEnabled('Android releases on the self-hosted server (#12)', () => {
  let app: NestFastifyApplication;
  let prisma: PrismaService;
  const storage = new MemoryStorage();
  let admin = '';
  let player = '';
  const created: string[] = [];
  let trustedBefore: unknown;
  const run = `${Date.now()}`;
  // Unique per run (the test database keeps earlier runs' releases until afterAll removes them).
  const code = Math.floor(Date.now() / 1000);

  const login = async (role: string) => {
    const res = await app.inject({ method: 'POST', url: '/api/auth/test/login', payload: { email: `android-${role}-${run}@example.test`, role } });
    if (typeof res.headers.location !== 'string') throw new Error(`test login as ${role}: ${res.statusCode} ${res.body}`);
    return new URL(res.headers.location).searchParams.get('token') ?? '';
  };
  const upload = (versionCode: number, extra: Record<string, string> = {}) => {
    const body = multipartBody(
      { packageName: PACKAGE, versionName: `0.1.${versionCode - code}`, versionCode: String(versionCode), signingSha256: SHA, notes: 'Test release.', trust: 'true', ...extra },
      APK,
    );
    return app.inject({ method: 'POST', url: '/api/admin/android-app/releases', headers: { ...body.headers, authorization: `Bearer ${admin}` }, payload: body.payload });
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(STORAGE_PROVIDER)
      .useValue(storage)
      .overrideProvider(StorageConfigService)
      .useValue(storageConfig)
      .compile();
    app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    await app.register(fastifyCookie, { secret: process.env.COOKIE_SECRET || process.env.JWT_SECRET });
    await app.register(multipart, { limits: { fileSize: 150 * 1024 * 1024, files: 1 } });
    app.setGlobalPrefix('api');
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    prisma = app.get(PrismaService);
    trustedBefore = (await prisma.systemSettings.findUnique({ where: { key: 'android_app' } }))?.value;
    admin = await login('admin');
    player = await login('viewer');
  });

  afterAll(async () => {
    if (prisma) {
      await prisma.androidAppRelease.deleteMany({ where: { id: { in: created } } });
      if (trustedBefore === undefined) await prisma.systemSettings.deleteMany({ where: { key: 'android_app' } });
      else await prisma.systemSettings.update({ where: { key: 'android_app' }, data: { value: trustedBefore as never } });
    }
    await app?.close();
    if (ORIGINAL_KEY === undefined) delete process.env.SECRETS_ENCRYPTION_KEY;
  });

  it('publishes a signed APK, offers it on the download route and serves the same bytes', async () => {
    const res = await upload(code);
    expect(res.statusCode).toBe(201);
    const release = res.json().data as { id: string; versionCode: number; isCurrent: boolean; packageName: string };
    created.push(release.id);
    expect(release).toMatchObject({ packageName: PACKAGE, versionCode: code, isCurrent: true });

    // The download page's request, as any signed-in player.
    const latest = await app.inject({ method: 'GET', url: '/api/android-app/releases/latest', headers: { authorization: `Bearer ${player}` } });
    expect(latest.statusCode).toBe(200);
    expect(latest.json().data).toMatchObject({ id: release.id, versionCode: code, notes: 'Test release.', sizeBytes: String(APK.length) });
    expect((await app.inject({ method: 'GET', url: '/api/android-app/releases/latest' })).statusCode).toBe(401);

    // DownloadApkButton: a signed link, then a public GET the phone's installer follows.
    const link = await app.inject({ method: 'POST', url: `/api/android-app/releases/${release.id}/download-link`, headers: { authorization: `Bearer ${player}` } });
    expect(link.statusCode).toBe(200);
    const url = new URL(String(link.json().data.url), 'http://localhost');
    const file = await app.inject({ method: 'GET', url: url.pathname + url.search });
    expect(file.statusCode).toBe(200);
    expect(file.headers['content-type']).toBe('application/vnd.android.package-archive');
    expect(String(file.headers['content-disposition'])).toMatch(/^attachment; filename=".*\.apk"$/);
    expect(file.rawPayload.equals(APK)).toBe(true);

    // The (package, key) pair is trusted (assetlinks), as `--trust` asks.
    const links = await app.inject({ method: 'GET', url: '/api/well-known/assetlinks.json' });
    expect(JSON.stringify(links.json())).toContain(PACKAGE);
  });

  it('refuses a broken file and an existing versionCode, and keeps the current release', async () => {
    const notApk = multipartBody({ packageName: PACKAGE, versionName: '0.1.0', versionCode: String(code + 5), signingSha256: SHA, trust: 'true' }, Buffer.from('not a zip'));
    const bad = await app.inject({ method: 'POST', url: '/api/admin/android-app/releases', headers: { ...notApk.headers, authorization: `Bearer ${admin}` }, payload: notApk.payload });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().details.reason).toBe('RELEASE_NOT_AN_APK');
    const again = await upload(code);
    expect(again.statusCode).toBe(409);
    expect(again.json().details.reason).toBe('RELEASE_VERSION_EXISTS');
    const latest = await app.inject({ method: 'GET', url: '/api/android-app/releases/latest', headers: { authorization: `Bearer ${player}` } });
    expect(latest.json().data.versionCode).toBe(code);
    // A player cannot publish.
    const body = multipartBody({ packageName: PACKAGE, versionName: '9.9.9', versionCode: String(code + 9), signingSha256: SHA }, APK);
    const forbidden = await app.inject({ method: 'POST', url: '/api/admin/android-app/releases', headers: { ...body.headers, authorization: `Bearer ${player}` }, payload: body.payload });
    expect(forbidden.statusCode).toBe(403);
  });

  it('an upgrade replaces it; an older one needs --force; making the older one current is the rollback', async () => {
    const newer = await upload(code + 1);
    expect(newer.statusCode).toBe(201);
    created.push(newer.json().data.id);
    const latest = await app.inject({ method: 'GET', url: '/api/android-app/releases/latest', headers: { authorization: `Bearer ${player}` } });
    expect(latest.json().data.versionCode).toBe(code + 1);

    const older = await upload(code - 1);
    expect(older.statusCode).toBe(409);
    expect(older.json().details.reason).toBe('RELEASE_VERSION_NOT_NEWER');

    const previousId = created[0];
    const rollback = await app.inject({ method: 'POST', url: `/api/admin/android-app/releases/${previousId}/make-current`, headers: { authorization: `Bearer ${admin}` } });
    expect([200, 201]).toContain(rollback.statusCode);
    const after = await app.inject({ method: 'GET', url: '/api/android-app/releases/latest', headers: { authorization: `Bearer ${player}` } });
    expect(after.json().data.versionCode).toBe(code);
  });
});
