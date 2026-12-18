// Players are accounts (#138): which profiles each account plays on a device.
// Metadata only: binding sends no request and deletes nothing.
import 'fake-indexeddb/auto';

import { PROFILE_ACCOUNTS_KEY, syncMetaKeys } from '@ludexa/cloud-sync';
import { createDexieStore, type DexieLocalStore } from '@ludexa/local-storage';

import { ACTIVE_PROFILE_SETTING, bindPlayer, DEFAULT_PLAYER_NAME, profileOwners } from '../services/players';

let n = 0;
function store(): DexieLocalStore {
  return createDexieStore({ name: `ludexa-players-${Date.now()}-${(n += 1)}` });
}
const playerA = { accountId: 'account-a', displayName: 'Player A' };
const playerB = { accountId: 'account-b', displayName: 'Player B' };

async function finished(local: DexieLocalStore, profileId: string): Promise<void> {
  const session = await local.createSession({ profileId, gameId: 'test-game', saveSchemaVersion: 2, mode: 'classic', seed: 1, state: {} });
  await local.recordResult({ profileId, sessionId: session.id, gameId: 'test-game', mode: 'classic', seed: 1, outcome: 'won', score: 3, data: null });
}

describe('bindPlayer', () => {
  it('the first player keeps every profile already on the device, queued for upload', async () => {
    const local = store();
    const guest = await local.ensureDefaultProfile();
    const second = await local.createProfile({ name: 'Player 2' });
    await finished(local, guest.id);
    const bound = await bindPlayer(local, playerA);
    expect(bound.profiles.map((profile) => profile.id).sort()).toEqual([guest.id, second.id].sort());
    expect(bound.activeId).toBe(guest.id);
    expect(await profileOwners(local)).toEqual({ [guest.id]: 'account-a', [second.id]: 'account-a' });
    expect(await local.getSyncMeta(syncMetaKeys('account-a').profiles)).toEqual(expect.arrayContaining([guest.id, second.id]));
    expect(await local.listResults(guest.id)).toHaveLength(1);
  });

  it('a player on an empty device gets a profile named after them', async () => {
    const local = store();
    const bound = await bindPlayer(local, playerA);
    expect(bound.profiles.map((profile) => profile.name)).toEqual(['Player A']);
    const unnamed = await bindPlayer(store(), { accountId: 'account-c', displayName: null } as never);
    expect(unnamed.profiles.map((profile) => profile.name)).toEqual([DEFAULT_PLAYER_NAME]);
  });

  it('a second player gets a new, empty profile and never the first player’s', async () => {
    const local = store();
    const guest = await local.ensureDefaultProfile();
    await finished(local, guest.id);
    await bindPlayer(local, playerA);
    const bound = await bindPlayer(local, playerB);
    expect(bound.profiles).toHaveLength(1);
    expect(bound.profiles[0]!.id).not.toBe(guest.id);
    expect(bound.profiles[0]!.name).toBe('Player B');
    expect(await local.listResults(bound.profiles[0]!.id)).toEqual([]);
    expect((await profileOwners(local))[guest.id]).toBe('account-a');
    expect(await local.getSetting({ kind: 'global' }, ACTIVE_PROFILE_SETTING)).toBe(bound.profiles[0]!.id);
  });

  it('is idempotent, and each player comes back to their own profiles', async () => {
    const local = store();
    await local.ensureDefaultProfile();
    const a1 = await bindPlayer(local, playerA);
    const b1 = await bindPlayer(local, playerB);
    const a2 = await bindPlayer(local, playerA);
    const b2 = await bindPlayer(local, playerB);
    expect(a2.profiles.map((profile) => profile.id)).toEqual(a1.profiles.map((profile) => profile.id));
    expect(b2.profiles.map((profile) => profile.id)).toEqual(b1.profiles.map((profile) => profile.id));
    expect(a2.activeId).toBe(a1.activeId);
    expect(await local.listProfiles()).toHaveLength(2);
  });

  it('keeps the active profile the player chose, if it is theirs', async () => {
    const local = store();
    await local.ensureDefaultProfile();
    const other = await local.createProfile({ name: 'Player 2' });
    await local.setSetting({ kind: 'global' }, ACTIVE_PROFILE_SETTING, other.id);
    expect((await bindPlayer(local, playerA)).activeId).toBe(other.id);
  });

  it('leaves unowned profiles alone once another player has profiles here', async () => {
    const local = store();
    await bindPlayer(local, playerA);
    const stray = await local.createProfile({ name: 'Stray' });
    const bound = await bindPlayer(local, playerB);
    expect(bound.profiles.map((profile) => profile.id)).not.toContain(stray.id);
    expect((await profileOwners(local))[stray.id]).toBeUndefined();
    expect(await local.getSyncMeta(PROFILE_ACCOUNTS_KEY)).not.toHaveProperty(stray.id);
  });
});
