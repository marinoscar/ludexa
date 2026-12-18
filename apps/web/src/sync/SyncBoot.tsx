import { useEffect } from 'react';

import { readDeviceAccount, setBackupAccount } from '../services/backup';
import { isNativeApp } from '../native/bridge';
import { useProfiles } from '../services/profiles';

/** How long after the library renders backup may start: never on the launch path. */
export const SYNC_START_DELAY_MS = 1500;

/**
 * Starts backup sync, and the server game pack sync, in the background on a device where the player signed in
 * (docs/accounts.md). It renders nothing and the app never waits for it: the
 * runtime (and with it the API client) is imported only when this device has
 * an account, after the first render, when the browser is idle. A player who
 * never signed in loads none of it and sends no request (consumerNoApi.test).
 * A failure only changes the status Settings shows.
 */
export function SyncBoot(): null {
  const { store } = useProfiles();
  useEffect(() => {
    let live = true;
    let cancel = () => undefined as void;
    void readDeviceAccount(store).then((account) => {
      if (!live) return;
      setBackupAccount(account);
      if (account === null) return;
      const start = () => {
        if (!live) return;
        void import('./runtime')
          .then(({ startSyncRuntime }) => startSyncRuntime({ store, account }))
          .catch(() => undefined);
        // The server's game packs (E04, #164). The Android app fetches them natively (#165).
        if (!isNativeApp())
          void import('../packs/runtime')
            .then(({ startPackSync }) => {
              if (live) startPackSync();
            })
            .catch(() => undefined);
      };
      const timer = setTimeout(() => {
        if (typeof window.requestIdleCallback === 'function') {
          const idle = window.requestIdleCallback(start, { timeout: 5000 });
          cancel = () => window.cancelIdleCallback(idle);
        } else start();
      }, SYNC_START_DELAY_MS);
      cancel = () => clearTimeout(timer);
    });
    return () => {
      live = false;
      cancel();
    };
  }, [store]);
  return null;
}
