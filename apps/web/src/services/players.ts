// Players are accounts (#138, docs/accounts.md, "Players"). Each account that
// signs in on this device plays its own local profiles: the profiles linked to
// it for backup (the sync link map, `PROFILE_ACCOUNTS_KEY`). While no other
// account has a profile here, the account takes over the profiles no account
// has (the guest profile and its progress), so nothing is lost; any other
// account gets a new profile of its own. Everything here is local metadata: no request is sent,
// and nothing local is ever deleted.
import { createSyncClient, PROFILE_ACCOUNTS_KEY, type SyncTransport } from '@ludexa/cloud-sync';
import type { LocalStore, Profile } from '@ludexa/local-storage';

import type { DeviceAccount } from './backup';

/** The global (device) setting that remembers the active profile. */
export const ACTIVE_PROFILE_SETTING = 'ludexa.activeProfileId';

/** The name a new player's profile gets when the account has no display name. */
export const DEFAULT_PLAYER_NAME = 'Player';

/** Which account each linked profile belongs to (profile id → account id). */
export async function profileOwners(store: LocalStore): Promise<Record<string, string>> {
  const value = await store.getSyncMeta(PROFILE_ACCOUNTS_KEY).catch(() => undefined);
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return {};
  const owners: Record<string, string> = {};
  for (const [profileId, accountId] of Object.entries(value)) if (typeof accountId === 'string') owners[profileId] = accountId;
  return owners;
}

/** The profiles a player sees: the account's own (in the store's order). */
export function profilesOfAccount(profiles: readonly Profile[], owners: Readonly<Record<string, string>>, accountId: string): Profile[] {
  return profiles.filter((profile) => owners[profile.id] === accountId);
}

/** Whether a profile holds anything a player would miss: a finished game or a game in progress. */
async function holdsProgress(store: LocalStore, profileId: string): Promise<boolean> {
  const results = await store.listResults(profileId).catch(() => []);
  if (results.length > 0) return true;
  const active = await store.listActiveSessions(profileId).catch(() => ({ sessions: [] }));
  return active.sessions.length > 0;
}

/** Links profiles to an account the way backup does (metadata only: the transport is never called). */
async function link(store: LocalStore, accountId: string, profileIds: readonly string[], uploadExisting: boolean): Promise<void> {
  const unused: SyncTransport = {
    push: () => Promise.reject(new Error('players: no request is sent while binding a profile')),
    pull: () => Promise.reject(new Error('players: no request is sent while binding a profile')),
  };
  const client = createSyncClient({ store, transport: unused, accountId, deviceId: 'players', isSignedIn: () => false });
  for (const profileId of profileIds) await client.linkProfile(profileId, { uploadExisting });
}

/**
 * Makes `account` this device's player and returns its profiles and the one
 * to play (idempotent: run on every sign-in, launch and account change).
 *
 * - No other account has a profile on this device: the account also takes
 *   over every profile no account has (the guest's progress, or a profile a
 *   device signed in before #138 never backed up), uploaded on its next backup.
 *   Once the account already has profiles (restored from its backup, #139),
 *   only such a profile that holds a game is taken; an empty one is left.
 * - Otherwise, an account with no profile here gets a new one, named after it.
 *
 * The active profile is the remembered one when it is the account's, else its
 * default or first profile. Another account's profiles are never touched.
 */
export async function bindPlayer(store: LocalStore, account: DeviceAccount): Promise<{ profiles: Profile[]; activeId: string }> {
  let all = await store.listProfiles();
  let owners = await profileOwners(store);
  const someoneElsePlaysHere = Object.values(owners).some((owner) => owner !== account.accountId);
  const hasOwn = Object.values(owners).includes(account.accountId);
  // Once the account has profiles (restored from its backup, #139), an empty guest profile is not worth keeping for it.
  const guests: Profile[] = [];
  for (const profile of all) if (owners[profile.id] === undefined && (!hasOwn || (await holdsProgress(store, profile.id)))) guests.push(profile);
  let changed = false;
  if (guests.length > 0 && !someoneElsePlaysHere) {
    // The device's only player takes over the profiles no account has (the guest's progress), uploaded on its next backup.
    await link(store, account.accountId, guests.map((profile) => profile.id), true);
    changed = true;
  } else if (!Object.values(owners).includes(account.accountId)) {
    const created = await store.createProfile({ name: (account.displayName ?? '').trim().slice(0, 40) || DEFAULT_PLAYER_NAME });
    await link(store, account.accountId, [created.id], false);
    changed = true;
  }
  if (changed) {
    all = await store.listProfiles();
    owners = await profileOwners(store);
  }
  const mine = profilesOfAccount(all, owners, account.accountId);
  if (mine.length === 0) throw new Error('players: the account has no profile after binding');
  const remembered = await store.getSetting<string>({ kind: 'global' }, ACTIVE_PROFILE_SETTING).catch(() => undefined);
  const active = mine.find((profile) => profile.id === remembered) ?? mine.find((profile) => profile.isDefault) ?? mine[0]!;
  if (active.id !== remembered) await store.setSetting({ kind: 'global' }, ACTIVE_PROFILE_SETTING, active.id).catch(() => undefined);
  return { profiles: mine, activeId: active.id };
}
