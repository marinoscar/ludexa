// Restore on a first sign-in (#139): the account's backup comes down before the
// device plays as it; Skip plays at once; a failure never blocks.
import 'fake-indexeddb/auto';

import { PROFILE_ACCOUNTS_KEY, syncMetaKeys, type SyncStatus } from '@ludexa/cloud-sync';
import { createDexieStore, type DexieLocalStore } from '@ludexa/local-storage';

import { needsRestore, restorePlayer } from '../account/restore';
import { DEVICE_ACCOUNT_KEY, resetBackupView } from '../services/backup';
import { bindPlayer, profileOwners } from '../services/players';
import type { StartSyncOptions, SyncRuntime } from '../sync/runtime';

let n = 0;
function store(): DexieLocalStore {
  return createDexieStore({ name: `ludexa-restore-${Date.now()}-${(n += 1)}` });
}
const playerA = { accountId: 'account-a', displayName: 'Player A' };

/** A runtime whose sync "pulls" the account's backed-up profile (as the sync client's pull adopts it). */
function fakeStart(local: DexieLocalStore, outcome: SyncStatus['state'] = 'idle', gate?: Promise<void>) {
  const calls: StartSyncOptions[] = [];
  const start = async (options: StartSyncOptions): Promise<SyncRuntime> => {
    calls.push(options);
    return {
      account: options.account,
      client: {} as SyncRuntime['client'],
      stop: () => undefined,
      async syncNow() {
        if (gate) await gate;
        if (outcome === 'idle') {
          const remote = await local.createProfile({ id: 'remote-profile', name: 'Player A' });
          const owners = await profileOwners(local);
          await local.setSyncMeta(PROFILE_ACCOUNTS_KEY, { ...owners, [remote.id]: options.account.accountId });
        }
        return { state: outcome, pending: 0, } as SyncStatus;
      },
    };
  };
  return { start, calls };
}

afterEach(() => resetBackupView());

describe('restore on a first sign-in', () => {
  it('is needed until this device completes a backup sync for the account; a profile made here does not count', async () => {
    const local = store();
    expect(await needsRestore(local, playerA)).toBe(true);
    // Something played as the account first (the profiles provider, a race at sign-in): still needed.
    await bindPlayer(local, playerA);
    expect(await needsRestore(local, playerA)).toBe(true);
    // Another account's completed sync is not this account's.
    await local.setSyncMeta(syncMetaKeys('account-b').lastSuccessAt, '2026-12-18T10:00:00.000Z');
    expect(await needsRestore(local, playerA)).toBe(true);
    await local.setSyncMeta(syncMetaKeys(playerA.accountId).lastSuccessAt, '2026-12-18T10:00:00.000Z');
    expect(await needsRestore(local, playerA)).toBe(false);
  });

  it('downloads the account’s profiles first, then plays as the account (an empty guest profile is not kept for it)', async () => {
    const local = store();
    const guest = await local.ensureDefaultProfile();
    const { start, calls } = fakeStart(local);
    const restore = restorePlayer(local, playerA, start);
    expect(await restore.done).toBe('restored');
    expect(calls[0]?.announce).toBe(false);
    expect(await local.getSyncMeta(DEVICE_ACCOUNT_KEY)).toEqual(playerA);
    const bound = await bindPlayer(local, playerA);
    expect(bound.profiles.map((profile) => profile.id)).toEqual(['remote-profile']);
    expect((await profileOwners(local))[guest.id]).toBeUndefined();
    expect(await local.getProfile(guest.id)).toBeDefined(); // nothing local is deleted
  });

  it('keeps a guest profile that holds a game, next to the restored ones', async () => {
    const local = store();
    const guest = await local.ensureDefaultProfile();
    const session = await local.createSession({ profileId: guest.id, gameId: 'test-game', saveSchemaVersion: 2, mode: 'classic', seed: 1, state: {} });
    await local.recordResult({ profileId: guest.id, sessionId: session.id, gameId: 'test-game', mode: 'classic', seed: 1, outcome: 'won', score: 1, data: null });
    const { start } = fakeStart(local);
    await restorePlayer(local, playerA, start).done;
    const bound = await bindPlayer(local, playerA);
    expect(bound.profiles.map((profile) => profile.id).sort()).toEqual([guest.id, 'remote-profile'].sort());
  });

  it('Skip plays at once; the download goes on and its profiles arrive later', async () => {
    const local = store();
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { start } = fakeStart(local, 'idle', gate);
    const restore = restorePlayer(local, playerA, start);
    restore.skip();
    expect(await restore.done).toBe('skipped');
    expect(await local.getSyncMeta(DEVICE_ACCOUNT_KEY)).toEqual(playerA);
    expect((await bindPlayer(local, playerA)).profiles).toHaveLength(1);
    release();
    await vi.waitFor(async () => expect(Object.keys(await profileOwners(local))).toContain('remote-profile'));
    expect((await bindPlayer(local, playerA)).profiles.map((profile) => profile.id)).toContain('remote-profile');
  });

  it('a failed download still lets the player play, on a profile of their own', async () => {
    const local = store();
    const { start } = fakeStart(local, 'offline');
    expect(await restorePlayer(local, playerA, start).done).toBe('failed');
    expect(await local.getSyncMeta(DEVICE_ACCOUNT_KEY)).toEqual(playerA);
    expect((await bindPlayer(local, playerA)).profiles).toHaveLength(1);
  });

  it('a runtime that cannot start fails quietly too', async () => {
    const local = store();
    const restore = restorePlayer(local, playerA, () => Promise.reject(new Error('no runtime')));
    expect(await restore.done).toBe('failed');
    expect(await local.getSyncMeta(DEVICE_ACCOUNT_KEY)).toEqual(playerA);
  });
});
