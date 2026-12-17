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
                // The resume halves play Tally, by its id (never "the first card": the library's
                // order follows the registry and changed when Solitaire was registered, #47).
                val game = GameDrivers.TALLY
                assertTrue("OFF-03/OFF-04 resume Tally, which this build must register (games: ${info.games})", game in info.games)
                scenario.open("/play/$game")
                scenario.awaitTrue(ShellContract.gameStarted(game), timeoutMs = 10_000)
                // Start from a fresh deal (#54). The play page resumes the profile's Tally in progress
                // (OFF-04's seed runs after OFF-03 left one with a number taken), and a further Take
                // can go over the target and finish it: a finished game is not resumed after a
                // relaunch (a new deal starts), so the marker would record a screen no relaunch shows.
                val total = "document.querySelector('${ShellContract.GAME} section p[aria-live]').textContent.trim()"
                if (scenario.js(ShellContract.GAME_OVER) == "true") {
                    assertEquals("true", scenario.js(ShellContract.click("Play again")))
                } else if (jsString(scenario.js(total)) != "0") {
                    assertEquals("the shell's New game", "true", scenario.js("(() => { const b = [...document.querySelectorAll('header button')].find(e => e.textContent.trim() === 'New game'); if (!b) return false; b.click(); return true; })()"))
                    val confirm = "[...document.querySelectorAll('[role=dialog][aria-labelledby=\"new-game-title\"] button')].find(e => e.textContent.trim() === 'New game')"
                    scenario.awaitTrue("!!($confirm) || $total === '0'", timeoutMs = 10_000)
                    if (scenario.js("!!($confirm)") == "true") assertEquals("true", scenario.js("(() => { ($confirm).click(); return true; })()"))
                }
                scenario.awaitTrue(
                    "!(${ShellContract.GAME_OVER}) && ${ShellContract.gameStarted(game)} && $total === '0' && !document.querySelector('[role=dialog]')",
                    timeoutMs = 10_000,
                )
                // One move (at most 9 of the target 15), so the save holds a game in progress, not a fresh deal.
                assertEquals("Tally's Take button", "true", scenario.js(ShellContract.click("Take")))
                scenario.awaitTrue("$total !== '0'", timeoutMs = 5_000)
                SystemClock.sleep(500)
                assertEquals(
                    "the seeded Tally is a game in progress (Take still offered, no Game over)",
                    "true",
                    scenario.js("!(${ShellContract.GAME_OVER}) && [...document.querySelectorAll('${ShellContract.GAME} button')].some(b => b.textContent.trim() === 'Take')"),
                )
                marker.put("game", game).put("screen", jsString(scenario.js(ShellContract.GAME_SCREEN)))
                Acceptance.screenshot("$offId-seed-game")
                // Leave through the shell's own link: the play page saves when it unmounts.
                assertEquals("true", scenario.js(ShellContract.BACK_TO_LIBRARY))
                scenario.awaitTrue("location.pathname === '/' && ${ShellContract.LIBRARY_READY}", timeoutMs = 10_000)
                SystemClock.sleep(1_500)
                val store = scenario.ludexaStoreSnapshot()
                assertTrue("the shell keeps at least one profile", store.getJSONArray("profiles").length() > 0)
                assertTrue("the shell saved the game in progress", store.getJSONArray("sessions").toString().contains("\"gameId\":\"$game\""))
                marker.put("store", store)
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
                // The data first, before the play page runs: profiles and saved games exactly as they were.
                assertEquals(
                    "the profiles and sessions in the ludexa database",
                    marker.getJSONObject("store").toString(),
                    scenario.ludexaStoreSnapshot().toString(),
                )
                val game = marker.getString("game")
                scenario.open("/play/$game")
                scenario.awaitTrue(ShellContract.gameStarted(game), timeoutMs = 10_000)
                SystemClock.sleep(500)
                Acceptance.screenshot("$offId-verify-game")
                assertEquals("the game resumes exactly where it was", marker.getString("screen"), jsString(scenario.js(ShellContract.GAME_SCREEN)))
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

/**
 * The `ludexa` database's profiles and saved games (packages/local-storage), sorted by id: the
 * fields that must survive unchanged (a profile's id, name and default flag; a session's ids,
 * mode, seed, status, revision and the game's own state inside the shell's save envelope).
 */
private fun ActivityScenario<MainActivity>.ludexaStoreSnapshot(): JSONObject =
    awaitJs(
        "new Promise((resolve, reject) => { const req = indexedDB.open('ludexa');" +
            " req.onerror = () => reject(req.error);" +
            " req.onsuccess = () => { const db = req.result; const out = {};" +
            "  if (!db.objectStoreNames.contains('profiles') || !db.objectStoreNames.contains('sessions')) { db.close(); reject(new Error('the ludexa database has no profiles or sessions store')); return; }" +
            "  const tx = db.transaction(['profiles', 'sessions']); const byId = (a, b) => String(a.id).localeCompare(String(b.id));" +
            "  const p = tx.objectStore('profiles').getAll(); p.onsuccess = () => { out.profiles = p.result.map(r => ({ id: r.id, name: r.name, isDefault: r.isDefault })).sort(byId); };" +
            "  const s = tx.objectStore('sessions').getAll(); s.onsuccess = () => { out.sessions = s.result.map(r => {" +
            "   let st = r.state; if (typeof r.stateJson === 'string' && r.stateJson) { try { st = JSON.parse(r.stateJson); } catch (e) { st = r.stateJson; } }" +
            "   const game = st && st.envelope ? st.game : st;" +
            "   return { id: r.id, profileId: r.profileId, gameId: r.gameId, mode: r.mode, seed: r.seed, status: r.status, revision: r.revision, game: game }; }).sort(byId); };" +
            "  tx.oncomplete = () => { db.close(); resolve(out); }; tx.onerror = () => reject(tx.error); }; })",
    ) as JSONObject
