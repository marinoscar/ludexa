import type { LocalStore, Profile } from '@ludexa/local-storage';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactElement, type ReactNode } from 'react';

import { openAppStore, type StorageHealth } from './appStore';
import { useBackupView, type DeviceAccount } from './backup';
import { ACTIVE_PROFILE_SETTING, bindPlayer } from './players';

export { ACTIVE_PROFILE_SETTING } from './players';

export interface ProfilesValue {
  readonly store: LocalStore;
  readonly health: StorageHealth;
  /** The signed-in player's profiles (every profile on a device with no player yet). */
  readonly profiles: readonly Profile[];
  readonly activeProfile: Profile;
  /** The player whose profiles these are, or `null` before anyone signed in on this device. */
  readonly player: DeviceAccount | null;
  /** Bumped whenever a profile's data may have changed (a game was played): lists re-read. */
  readonly dataVersion: number;
  switchProfile(id: string): Promise<void>;
  /**
   * Create a profile. With `activate`, it is also made the active profile before the
   * list re-renders, so it never shows as an inactive row (with a Switch button) in between.
   */
  createProfile(name: string, options?: { readonly activate?: boolean }): Promise<Profile>;
  renameProfile(id: string, name: string): Promise<void>;
  /** Tell readers that saves or results changed. */
  touch(): void;
}

const ProfilesContext = createContext<ProfilesValue | null>(null);

interface Loaded {
  readonly store: LocalStore;
  readonly health: StorageHealth;
  readonly profiles: readonly Profile[];
  readonly activeId: string;
  /** Whose profiles: the account id, `null` for none, `undefined` while the device's account is unread. */
  readonly accountId: string | null | undefined;
}

async function readProfiles(store: LocalStore, account: DeviceAccount | null | undefined, preferredId?: string): Promise<{ profiles: Profile[]; activeId: string }> {
  if (account) {
    const bound = await bindPlayer(store, account);
    if (preferredId === undefined || !bound.profiles.some((p) => p.id === preferredId)) return bound;
    return { profiles: bound.profiles, activeId: preferredId };
  }
  const profiles = await store.listProfiles();
  const remembered = preferredId ?? (await store.getSetting<string>({ kind: 'global' }, ACTIVE_PROFILE_SETTING).catch(() => undefined));
  const active = profiles.find((p) => p.id === remembered) ?? profiles.find((p) => p.isDefault) ?? profiles[0];
  return { profiles, activeId: active!.id };
}

/**
 * The signed-in player's profiles and the active one (#138: players are
 * accounts, `services/players.ts`). Switching profile changes whose saves,
 * results and settings every page reads; switching player is signing in as
 * another account. The children render only once the store is open (a few
 * milliseconds; IndexedDB is local), and again when the player changes.
 */
export function ProfilesProvider({ children, fallback = null }: { children: ReactNode; fallback?: ReactNode }): ReactElement {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [dataVersion, setDataVersion] = useState(0);
  const { account, status } = useBackupView();
  const accountId = account === undefined ? undefined : (account?.accountId ?? null);
  // A page that saves on unmount (the play page's final flush) can resolve after the whole
  // provider is gone (the app closing, a test's cleanup): its late `touch` or `reload` is
  // then a no-op, never a state update on an unmounted tree.
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  // Opened once, then read again whenever the player changes (a sign-in, a switch, a sign-out).
  useEffect(() => {
    let live = true;
    void openAppStore().then(async ({ store, health, defaultProfile }) => {
      const { profiles, activeId } = await readProfiles(store, account).catch(() => ({ profiles: [defaultProfile], activeId: defaultProfile.id }));
      if (live) setLoaded({ store, health, profiles, activeId, accountId });
    });
    return () => {
      live = false;
    };
    // Keyed on who plays, not on every account object.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accountId]);

  const reload = useCallback(async (activeId?: string) => {
    if (!loaded) return;
    const next = await readProfiles(loaded.store, account, activeId ?? loaded.activeId);
    if (mounted.current) setLoaded({ ...loaded, ...next });
  }, [loaded, account]);

  // A backup run can bring the player's profiles down (a restore that went on after Skip, #139): re-read them.
  const syncedAt = status?.lastSuccessAt;
  const reloadRef = useRef(reload);
  reloadRef.current = reload;
  useEffect(() => {
    if (syncedAt && accountId) void reloadRef.current().catch(() => undefined);
  }, [syncedAt, accountId]);

  const value = useMemo<ProfilesValue | null>(() => {
    if (!loaded) return null;
    const { store } = loaded;
    return {
      store,
      health: loaded.health,
      profiles: loaded.profiles,
      activeProfile: loaded.profiles.find((p) => p.id === loaded.activeId) ?? loaded.profiles[0]!,
      player: account ?? null,
      dataVersion,
      async switchProfile(id) {
        await store.setSetting({ kind: 'global' }, ACTIVE_PROFILE_SETTING, id).catch(() => undefined);
        await reload(id);
      },
      async createProfile(name, options) {
        const profile = await store.createProfile({ name: name.trim() });
        if (options?.activate) await store.setSetting({ kind: 'global' }, ACTIVE_PROFILE_SETTING, profile.id).catch(() => undefined);
        await reload(options?.activate ? profile.id : undefined);
        return profile;
      },
      async renameProfile(id, name) {
        await store.updateProfile(id, { name: name.trim() });
        await reload();
      },
      touch: () => {
        if (mounted.current) setDataVersion((v) => v + 1);
      },
    };
  }, [loaded, dataVersion, reload, account]);

  if (value === null) return <>{fallback}</>;
  return <ProfilesContext.Provider value={value}>{children}</ProfilesContext.Provider>;
}

export function useProfiles(): ProfilesValue {
  const value = useContext(ProfilesContext);
  if (value === null) throw new Error('useProfiles needs <ProfilesProvider>');
  return value;
}

/** The active profile (shorthand). */
export function useActiveProfile(): Profile {
  return useProfiles().activeProfile;
}
