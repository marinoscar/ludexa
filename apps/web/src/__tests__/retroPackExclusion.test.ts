/**
 * #96: the owner's imported game files never leave the device. They live in the
 * game's own IndexedDB database, so a backup export and a cloud sync push, which
 * read Ludexa's database only, carry none of their bytes. The "pack" here is made
 * in the test with a marker; no real game file is used.
 */
import 'fake-indexeddb/auto';
import { createSyncClient } from '@ludexa/cloud-sync';
import { createFakeSyncServer } from '@ludexa/cloud-sync/testing';
import type { PushRequest } from '@ludexa/cloud-sync';
import { createDexieStore, exportAll } from '@ludexa/local-storage';
import { personalPackStore } from '@ludexa/game-retro-adventure/pack-store';
import { describe, expect, it } from 'vitest';

const MARKER = 'PACK-BYTES-MUST-STAY-ON-DEVICE-7f3a';

describe('imported game files stay on the device (#96)', () => {
  it('are in no backup export and no sync push', async () => {
    const store = createDexieStore({ name: `ludexa-exclusion-${Date.now()}` });
    const profile = await store.ensureDefaultProfile();
    const session = await store.createSession({ profileId: profile.id, gameId: 'retro-adventure', saveSchemaVersion: 1, mode: 'classic', seed: 1, state: { level: 1 } });
    await store.saveSession(profile.id, session.id, { state: { level: 2 }, expectedRevision: 1 });
    // What sync does carry: a result and a game setting of this game.
    await store.recordResult({ profileId: profile.id, gameId: 'retro-adventure', sessionId: session.id, mode: 'classic', seed: 1, outcome: 'won', score: 1 });
    await store.setSetting({ kind: 'game', profileId: profile.id, gameId: 'retro-adventure' }, 'training.lessons', ['run']);

    const bytes = new TextEncoder().encode(JSON.stringify({ marker: MARKER }));
    const manifest = {
      format: 'ludexa-retro-pack/1',
      contentPackId: 'exclusion-test',
      contentVersion: '1.0.0',
      title: 'Exclusion test',
      kind: 'personal',
      levels: [{ number: 1, name: 'One' }],
      files: [{ path: 'assets/maps/level1.json', bytes: bytes.byteLength, sha256: '0'.repeat(64) }],
    } as const;
    const packs = personalPackStore();
    await packs.save(manifest as never, new Map([['assets/maps/level1.json', bytes]]));
    expect((await packs.manifest())?.contentPackId).toBe('exclusion-test');

    const backup = JSON.stringify(await exportAll(store));
    expect(backup).toContain('retro-adventure');
    expect(backup).not.toContain(MARKER);
    expect(backup).not.toContain('exclusion-test');

    const server = createFakeSyncServer();
    const inner = server.transport('user-a');
    const pushes: PushRequest[] = [];
    const transport = Object.assign(Object.create(inner) as typeof inner, {
      push: (body: PushRequest) => {
        pushes.push(body);
        return inner.push(body);
      },
      pull: (since: number, limit: number) => inner.pull(since, limit),
    });
    const sync = createSyncClient({ store, transport, accountId: 'account-a', deviceId: 'device-1' });
    expect(await sync.linkProfile(profile.id)).toEqual({ ok: true });
    await sync.syncNow();
    const pushed = JSON.stringify(pushes);
    expect(pushes.length).toBeGreaterThan(0);
    expect(pushed).not.toContain(MARKER);
    expect(pushed).not.toContain('exclusion-test');
  });
});
