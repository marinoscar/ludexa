package app.ludexa.android

import androidx.test.core.app.ActivityScenario
import org.json.JSONObject
import org.junit.rules.ExternalResource

/**
 * A player who signed in on this device before the test (#140; docs/accounts.md, "Android").
 * Playing requires a sign-in, so a test that is not about signing in starts from a signed-in
 * device:
 *  - the native session holds Player A's (invented) token in memory, with 365 days left; its
 *    server is a placeholder, and every request it would send fails as it does in airplane mode,
 *    so backup waits quietly and nothing leaves the device;
 *  - the page's `device.account` record is written the first time the sign-in screen shows
 *    ([awaitLibrary] calls [recordDeviceAccount]), as Settings → Account does after a sign-in.
 *
 * [NativeSignInTest] does not use it: it signs in through the real flow.
 */
class SignedInPlayer(
    /** A fake server for a test that needs one (#165: server packs); none = every request fails, as offline. */
    private val api: FakeApi? = null,
) : ExternalResource() {
    override fun before() {
        val now = System.currentTimeMillis()
        NativeBackup.reset()
        NativeBackup.sessionForTests = if (api == null) {
            NativeSession(
                origin = ApiOrigin.parse(SERVER),
                store = InMemorySessionStore(StoredSession(TOKEN, "token-test", ACCOUNT_ID, DISPLAY_NAME, now + 365L * DAY_MS, now)),
                http = HttpTransport { throw java.io.IOException("offline in this test") },
            )
        } else {
            api.tokenExpiresAtMs = now + 365L * DAY_MS
            NativeBackup.packDownloaderForTests = api.downloader
            NativeSession(
                origin = ApiOrigin.parse(api.origin),
                store = InMemorySessionStore(StoredSession(api.token, api.tokenId, ACCOUNT_ID, DISPLAY_NAME, api.tokenExpiresAtMs, now)),
                http = api,
            )
        }
        active = true
    }

    override fun after() {
        active = false
        NativeBackup.sessionForTests = null
        NativeBackup.packDownloaderForTests = null
        NativeBackup.reset()
    }

    companion object {
        const val SERVER = "https://api.example.test"
        const val ACCOUNT_ID = "account-player-a"
        const val DISPLAY_NAME = "Player A"
        private const val TOKEN = "pat_test_signed_in_player"
        private const val DAY_MS = 24L * 60 * 60 * 1000

        @Volatile
        var active = false
            private set

        /** Writes the device's account into the page's IndexedDB (`syncMeta`, key `device.account`). */
        fun recordDeviceAccount(scenario: ActivityScenario<MainActivity>) {
            val account = JSONObject().put("accountId", ACCOUNT_ID).put("displayName", DISPLAY_NAME).toString()
            scenario.awaitJs(
                "new Promise((resolve, reject) => { const req = indexedDB.open('ludexa'); req.onerror = () => reject(req.error);" +
                    " req.onsuccess = () => { const db = req.result; const tx = db.transaction('syncMeta', 'readwrite');" +
                    "  tx.objectStore('syncMeta').put({ key: 'device.account', value: $account });" +
                    "  tx.oncomplete = () => { db.close(); resolve(true); }; tx.onerror = () => reject(tx.error); }; })",
            )
        }
    }
}
