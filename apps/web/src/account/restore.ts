// Restore on a first sign-in (#139, docs/accounts.md, "Players"). When a player
// signs in on a device where their account has no profile yet, the device
// first downloads what the account already holds (saves of finished games,
// stats, achievements and settings), so the library opens with them. Skip plays
// at once: the download goes on in the background and the player's restored
// profiles appear when it ends. A failure never blocks: the device plays and
// backup tries again later, quietly.
import type { LocalStore } from '@ludexa/local-storage';

import { writeDeviceAccount, type DeviceAccount } from '../services/backup';
import { bindPlayer, profileOwners } from '../services/players';
import { startSyncRuntime, type StartSyncOptions, type SyncRuntime } from '../sync/runtime';

export type RestoreOutcome = 'restored' | 'skipped' | 'failed';

export interface Restore {
  /** Ends once the device plays as the account: after the download, a Skip, or a failure. */
  readonly done: Promise<RestoreOutcome>;
  /** Play now; the download goes on in the background. */
  skip(): void;
}

/** Whether signing in as `account` here needs a restore first: the account has no profile on this device. */
export async function needsRestore(store: LocalStore, account: DeviceAccount): Promise<boolean> {
  const owners = await profileOwners(store);
  return !Object.values(owners).includes(account.accountId);
}

/**
 * Downloads the account's backup, then makes it the device's player. The
 * device account is written only at the end, so the sign-in screen stays until
 * the library can show the player's own games (or the player skips).
 */
export function restorePlayer(
  store: LocalStore,
  account: DeviceAccount,
  start: (options: StartSyncOptions) => Promise<SyncRuntime> = startSyncRuntime,
): Restore {
  let skip: () => void = () => undefined;
  const skipped = new Promise<RestoreOutcome>((resolve) => {
    skip = () => resolve('skipped');
  });
  const pulled: Promise<RestoreOutcome> = start({ store, account, announce: false })
    .then((runtime) => runtime.syncNow({ ignoreBackoff: true }))
    .then((status) => (status.state === 'idle' ? 'restored' : 'failed'))
    .catch(() => 'failed' as const);
  const done = Promise.race([pulled, skipped]).then(async (outcome) => {
    await bindPlayer(store, account).catch(() => undefined);
    await writeDeviceAccount(store, account).catch(() => undefined);
    return outcome;
  });
  return { done, skip: () => skip() };
}
