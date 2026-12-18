// Playing requires a sign-in (#137, docs/decisions/sign-in-required.md). An
// e2e suite that is not about signing in starts from a device that already
// signed in: `signInDevice` records the device's account the way Settings →
// Account does (the `device.account` sync record in the app's IndexedDB), with
// no server and no real account. The account is an invented placeholder.

/** The account a test device signed in with. */
export const PLAYER_A = Object.freeze({ accountId: 'account-player-a', displayName: 'Player A' });

/**
 * Signs `context` in as `account`: opens the app once (it creates its database
 * and shows the sign-in screen), writes the device's account, and closes the
 * page. Every page the context opens afterwards plays as that account.
 */
export async function signInDevice(context, base, account = PLAYER_A) {
  const page = await context.newPage();
  await page.goto(`${base}/`);
  await page.waitForSelector('[data-sign-in-required]', { timeout: 30_000 });
  await page.evaluate(
    (value) =>
      new Promise((resolve, reject) => {
        const open = indexedDB.open('ludexa');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const tx = db.transaction('syncMeta', 'readwrite');
          tx.objectStore('syncMeta').put({ key: 'device.account', value });
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
          tx.onerror = () => reject(tx.error);
        };
      }),
    { ...account },
  );
  await page.close();
}

/**
 * A request of the app's own backup sync (the session refresh, push and pull),
 * which a signed-in device sends in the background after the library shows.
 * A suite that checks that a game sends nothing leaves these out: they are the
 * shell's, never the game's, and suites abort them like any other.
 */
export function isBackupSync(url) {
  const { pathname } = new URL(url);
  return pathname === '/api/auth/refresh' || pathname.startsWith('/api/sync/');
}
