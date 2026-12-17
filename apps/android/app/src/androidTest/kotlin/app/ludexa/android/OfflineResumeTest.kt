package app.ludexa.android

import android.os.SystemClock
import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import java.util.UUID

/**
 * OFF-03 (save, force-stop, relaunch, exact resume) and OFF-04 (reboot offline keeps profiles
 * and saves), #11. An instrumented test cannot force-stop or reboot the app it runs in, so each
 * is a seed test and a verify test, and the CI script (scripts/ci/android-offline-acceptance.sh)
 * does the outside step between them: `am force-stop cr.marin.ludexa` for OFF-03, `adb reboot`
 * (airplane mode still on afterwards) for OFF-04. Both are [Phased]: the main run excludes them.
 *
 * Generic half (any web build): data the page writes to IndexedDB and local storage on the
 * app-local origin is read back unchanged by a fresh process. Game half (the game-first shell,
 * #6): the Tally game on screen, and the `ludexa` database's profiles and sessions, come back
 * exactly as they were.
 */
@RunWith(AndroidJUnit4::class)
@Phased
class OfflineResumeTest {

    @get:Rule
    val screenshotOnFailure = ScreenshotOnFailure()

    @Before
    fun offline() {
        Acceptance.requireOffline()
    }

    @Test
    fun off03_seed_saveBeforeForceStop() = seed("off03")

    @Test
    fun off03_verify_exactResumeAfterForceStop() = verify("off03")

    @Test
    fun off04_seed_profilesAndSavesBeforeReboot() = seed("off04")

    @Test
    fun off04_verify_profilesAndSavesAfterReboot() = verify("off04")

    private fun seed(offId: String) {
        val token = "$offId-${UUID.randomUUID()}"
        ActivityScenario.launch(MainActivity::class.java).use { scenario ->
            scenario.awaitLibrary()
            scenario.writeGenericSave(offId, token)
            val info = scenario.buildInfo()
            info.assertExpectedShell()
            val marker = JSONObject().put("token", token)
            if (info.shell == "ludexa") {
                val game = info.games.first()
                scenario.open("/play/$game")
                val root = ShellContract.gameRoot(game)
                scenario.awaitTrue("document.querySelector('$root') !== null", timeoutMs = 10_000)
                // Make a move, so the save holds progress, not a fresh deal.
                scenario.js("(() => { const b = [...document.querySelectorAll('$root button')].find(x => x.textContent.trim() === 'Take' && !x.disabled); if (b) b.click(); })()")
                SystemClock.sleep(1_000) // the shell saves every move at once (VISION §3.1); give IndexedDB its commit
                marker.put("game", game).put("screen", jsString(scenario.js("document.querySelector('$root').innerText")))
                marker.put("store", scenario.ludexaStoreSnapshot())
                assertTrue("the shell keeps at least one profile", marker.getJSONObject("store").getJSONArray("profiles").length() > 0)
            }
            Acceptance.writeMarker(offId, marker.toString())
            Acceptance.screenshot("$offId-seed")
            Acceptance.log("$offId seed: wrote $token${if (info.shell == "ludexa") " and the game screen" else ""}")
        }
    }

    private fun verify(offId: String) {
        val marker = JSONObject(Acceptance.readMarker(offId))
        val token = marker.getString("token")
        ActivityScenario.launch(MainActivity::class.java).use { scenario ->
            scenario.awaitLibrary()
            assertEquals("\"${AppOrigin.ORIGIN}\"", scenario.js("location.origin"))
            scenario.assertGenericSave(offId, token)
            val info = scenario.buildInfo()
            if (info.shell == "ludexa") {
                info.assertExpectedShell()
                assertEquals(
                    "the profiles and sessions in the ludexa database",
                    marker.getJSONObject("store").toString(),
                    scenario.ludexaStoreSnapshot().toString(),
                )
                val game = marker.getString("game")
                scenario.open("/play/$game")
                val root = ShellContract.gameRoot(game)
                scenario.awaitTrue("document.querySelector('$root') !== null", timeoutMs = 10_000)
                assertEquals("the game resumes exactly where it was", marker.getString("screen"), jsString(scenario.js("document.querySelector('$root').innerText")))
            } else {
                notApplicableOnStarter(offId.uppercase().replace("OFF", "OFF-"), "the game and profile resume", info)
            }
            scenario.assertNoRequestLeftTheOrigin()
            Acceptance.screenshot("$offId-verify")
            Acceptance.log("$offId verify: $token read back")
        }
    }
}

private const val TEST_DB = "ludexa-offline-acceptance"

/** Writes [token] to IndexedDB (a test database on the app-local origin) and local storage. */
private fun ActivityScenario<MainActivity>.writeGenericSave(offId: String, token: String) {
    val written = awaitJs(
        "new Promise((resolve, reject) => { localStorage.setItem('$TEST_DB.$offId', '$token');" +
            " const req = indexedDB.open('$TEST_DB', 1);" +
            " req.onupgradeneeded = () => req.result.createObjectStore('saves');" +
            " req.onerror = () => reject(req.error);" +
            " req.onsuccess = () => { const db = req.result; const tx = db.transaction('saves', 'readwrite');" +
            "  tx.objectStore('saves').put({ token: '$token', savedAt: Date.now() }, '$offId');" +
            "  tx.oncomplete = () => { db.close(); resolve('written'); }; tx.onerror = () => reject(tx.error); }; })",
    )
    assertEquals("written", written)
}

/** Reads the token back from a fresh process and checks it is exactly the seed's. */
private fun ActivityScenario<MainActivity>.assertGenericSave(offId: String, token: String) {
    val read = awaitJs(
        "new Promise((resolve, reject) => { const req = indexedDB.open('$TEST_DB', 1);" +
            " req.onupgradeneeded = () => req.result.createObjectStore('saves');" +
            " req.onerror = () => reject(req.error);" +
            " req.onsuccess = () => { const db = req.result; const get = db.transaction('saves').objectStore('saves').get('$offId');" +
            "  get.onsuccess = () => { db.close(); resolve({ idb: get.result ? get.result.token : null, local: localStorage.getItem('$TEST_DB.$offId') }); };" +
            "  get.onerror = () => reject(get.error); }; })",
    ) as JSONObject
    assertEquals("IndexedDB kept the save", token, read.optString("idb"))
    assertEquals("local storage kept the save", token, read.optString("local"))
}

/** The `ludexa` database's profiles and sessions (packages/local-storage), sorted by id. */
private fun ActivityScenario<MainActivity>.ludexaStoreSnapshot(): JSONObject =
    awaitJs(
        "new Promise((resolve, reject) => { const req = indexedDB.open('ludexa');" +
            " req.onerror = () => reject(req.error);" +
            " req.onsuccess = () => { const db = req.result; const out = {};" +
            "  const names = ['profiles', 'sessions'].filter(n => db.objectStoreNames.contains(n));" +
            "  if (names.length < 2) { db.close(); reject(new Error('the ludexa database has no profiles or sessions store')); return; }" +
            "  const tx = db.transaction(names); names.forEach(n => { const all = tx.objectStore(n).getAll();" +
            "   all.onsuccess = () => { out[n] = all.result.sort((a, b) => String(a.id).localeCompare(String(b.id))); }; });" +
            "  tx.oncomplete = () => { db.close(); resolve(out); }; tx.onerror = () => reject(tx.error); }; })",
    ) as JSONObject
