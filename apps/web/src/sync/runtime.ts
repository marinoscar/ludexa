// The backup sync runtime (docs/accounts.md): one sync client for the account
// this device backs up with, its triggers (foreground, reconnection, request)
// and its status in Settings. Loaded only on a device where the player signed
// in (sync/SyncBoot.tsx) or from Settings → Account: a player who never signed
// in never loads it, and nothing here can block, delay or interrupt a game.
import { attachSyncTriggers, createSyncClient, type SyncClient, type SyncStatus, type SyncTransport } from '@ludexa/cloud-sync';
import type { LocalStore } from '@ludexa/local-storage';

import { api, API_BASE_URL, REFRESH_LOCK_NAME } from '../api';
import { deviceIdOf, setBackupAccount, setBackupStatus, writeDeviceAccount, type DeviceAccount } from '../services/backup';
import { getNativeBridge } from '../native/bridge';
import { createNativeTransport } from './nativeTransport';
import { createSessionTransport } from './transport';

export interface SyncRuntime {
  readonly account: DeviceAccount;
  readonly client: SyncClient;
  /** Sync now; `ignoreBackoff` for the explicit "Sync now" in Settings. Never rejects. */
  syncNow(options?: { readonly ignoreBackoff?: boolean }): Promise<SyncStatus>;
  stop(): void;
}

export interface StartSyncOptions {
  readonly store: LocalStore;
  readonly account: DeviceAccount;
  /** Tests: another transport (the default is the app's HTTP client). */
  readonly transport?: SyncTransport;
  /** Tests: the triggers' window and document (default the page's). */
  readonly triggerTargets?: { readonly window?: Window; readonly document?: Document };
}

/** The account whose runtime is running or starting, and that runtime. */
let currentAccountId: string | null = null;
let starting: Promise<SyncRuntime> | null = null;
let running: SyncRuntime | null = null;
/** Bumped on every start and stop: a start that finishes after a newer one (or a stop) stands down. */
let generation = 0;

/** The running runtime, if any. */
export function getSyncRuntime(): SyncRuntime | null {
  return running;
}

/**
 * Starts backup sync for `account` (idempotent: the running runtime of the
 * same account is returned; another account's is stopped first). It syncs
 * once at start, then on every trigger.
 */
export function startSyncRuntime(options: StartSyncOptions): Promise<SyncRuntime> {
  const { store, account } = options;
  if (starting !== null && currentAccountId === account.accountId) return starting;
  stopSyncRuntime();
  currentAccountId = account.accountId;
  setBackupAccount(account);
  const mine = ++generation;
  const start = (async () => {
    const deviceId = await deviceIdOf(store).catch(() => crypto.randomUUID());
    let active = true;
    // The Android app syncs through its native bridge (the device sign-in is held natively);
    // the web and the PWA through the app's HTTP client and the refresh cookie.
    const native = getNativeBridge();
    const client = createSyncClient({
      store,
      accountId: account.accountId,
      deviceId,
      transport:
        options.transport ??
        (native
          ? createNativeTransport(native, account.accountId)
          : createSessionTransport({ api, baseUrl: API_BASE_URL, refreshLockName: REFRESH_LOCK_NAME, accountId: account.accountId })),
      // A push batch stays well inside the bridge's message limit (512 KiB).
      ...(native && !options.transport ? { batchSize: 50 } : {}),
      isSignedIn: () => active,
      onStatus: (status) => {
        if (active) setBackupStatus(status);
      },
    });
    setBackupStatus(await client.refreshStatus());
    const triggers = attachSyncTriggers(client, options.triggerTargets);
    const runtime: SyncRuntime = {
      account,
      client,
      syncNow: (syncOptions) => client.syncNow(syncOptions),
      stop() {
        active = false;
        triggers.detach();
      },
    };
    // Stopped (signed out, another account) while it was starting.
    if (generation !== mine) {
      runtime.stop();
      return runtime;
    }
    running = runtime;
    return runtime;
  })();
  starting = start;
  return start;
}

/** Stops backup sync (sign-out, another account). Nothing local is deleted. */
export function stopSyncRuntime(): void {
  const previous = starting;
  generation += 1;
  starting = null;
  running = null;
  currentAccountId = null;
  void previous?.then((runtime) => runtime.stop());
  setBackupStatus(null);
}

/**
 * Frees a local profile that is linked to another account (the player's
 * explicit "Unlink" in Settings → Account): it stops being that account's,
 * and nothing local is deleted. Only metadata changes; no request is made.
 */
export async function unlinkFromOtherAccount(store: LocalStore, profileId: string, otherAccountId: string): Promise<void> {
  const offline: SyncTransport = {
    push: () => Promise.reject(new Error('not used')),
    pull: () => Promise.reject(new Error('not used')),
  };
  await createSyncClient({ store, transport: offline, accountId: otherAccountId, deviceId: 'unlink', isSignedIn: () => false }).unlinkProfile(profileId);
}

/**
 * Ends backup on this device (sign-out, or "Stop backup" after the session
 * ended): sync stops and the device forgets its account. Local profiles,
 * games, results and their links stay; nothing local is deleted.
 */
export async function endDeviceBackup(store: LocalStore): Promise<void> {
  stopSyncRuntime();
  await writeDeviceAccount(store, null);
}
