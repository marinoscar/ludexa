// The backup state the consumer app can read without loading the account
// module or the API client: which account this device backs up with (an id and
// a name, never a token), and the last sync status the sync runtime published.
// docs/accounts.md.
import type { SyncStatus } from '@ludexa/cloud-sync';
import type { LocalStore } from '@ludexa/local-storage';
import { useSyncExternalStore } from 'react';

import { createStatusSource, setPendingSyncSource, type PendingSync, type StatusSource } from './status';

/** The sync metadata key of the account this device backs up with. Device-local: never synced or exported. */
export const DEVICE_ACCOUNT_KEY = 'device.account';
/** The sync metadata key of this installation's stable id (`deviceId` of every push). */
export const DEVICE_ID_KEY = 'device.id';

/**
 * The account this device backs up with. Written only when the player signs
 * in from Settings → Account, removed when they sign out. It holds no
 * credential: the refresh token is the HttpOnly cookie, the access token is
 * in memory.
 */
export interface DeviceAccount {
  readonly accountId: string;
  readonly displayName: string | null;
}

function isDeviceAccount(value: unknown): value is DeviceAccount {
  if (typeof value !== 'object' || value === null) return false;
  const { accountId, displayName } = value as Record<string, unknown>;
  return typeof accountId === 'string' && accountId.length > 0 && (displayName === null || typeof displayName === 'string');
}

/** The device's account, or `null` (never signed in here, or signed out). A storage failure reads as `null`. */
export async function readDeviceAccount(store: LocalStore): Promise<DeviceAccount | null> {
  try {
    const value = await store.getSyncMeta(DEVICE_ACCOUNT_KEY);
    return isDeviceAccount(value) ? { accountId: value.accountId, displayName: value.displayName } : null;
  } catch {
    return null;
  }
}

/** Remembers (or, with `null`, forgets) the device's account, and tells every reader. */
export async function writeDeviceAccount(store: LocalStore, account: DeviceAccount | null): Promise<void> {
  await store.setSyncMeta(DEVICE_ACCOUNT_KEY, account);
  setBackupAccount(account);
}

/** This installation's stable id, created on first use. */
export async function deviceIdOf(store: LocalStore): Promise<string> {
  const existing = await store.getSyncMeta(DEVICE_ID_KEY);
  if (typeof existing === 'string' && existing.length > 0) return existing;
  const id = crypto.randomUUID();
  await store.setSyncMeta(DEVICE_ID_KEY, id);
  return id;
}

/** What Settings shows about backup. `account` `undefined` means "not read yet". */
export interface BackupView {
  readonly account: DeviceAccount | null | undefined;
  readonly status: SyncStatus | null;
}

const view = createStatusSource<BackupView>({ account: undefined, status: null });

/** The pending count the shell's status chip shows while backup is on (services/status.ts). */
const pendingSource: StatusSource<PendingSync> = {
  get: () => view.get().status?.pending ?? null,
  subscribe: view.subscribe,
};

export function setBackupAccount(account: DeviceAccount | null): void {
  view.set({ account, status: account === null ? null : view.get().status });
  setPendingSyncSource(account === null ? null : pendingSource);
}

/** Called by the sync runtime on every status change (`null` when it stops). */
export function setBackupStatus(status: SyncStatus | null): void {
  view.set({ ...view.get(), status });
}

export function getBackupView(): BackupView {
  return view.get();
}

/** Tests: forget everything. */
export function resetBackupView(): void {
  view.set({ account: undefined, status: null });
  setPendingSyncSource(null);
}

export function useBackupView(): BackupView {
  return useSyncExternalStore(view.subscribe, view.get, view.get);
}

/** The one-line summary of backup in Settings (the Account row). Quiet: never an alarm. */
export function backupSummary({ account, status }: BackupView): string {
  if (!account) return 'Sign in to back up your progress (optional)';
  switch (status?.state) {
    case 'paused-unauthorized':
      return 'Sign in again to resume backup';
    case 'offline':
      return 'Backup paused: no connection. Games play as usual.';
    case 'deferred':
      return 'Backup waits for an app update';
    case 'error':
      return 'Backup will try again later';
    case 'syncing':
      return 'Backing up…';
    default:
      return `Backing up as ${account.displayName ?? 'your account'}`;
  }
}
