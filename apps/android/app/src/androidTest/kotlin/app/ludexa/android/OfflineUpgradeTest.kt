package app.ludexa.android

import android.os.SystemClock
import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import java.util.UUID

/**
 * OFF-07 (#12): installing a signed upgrade over the previous version, offline, keeps saves,
 * statistics and settings, and every game still plays.
 *
 * A seed test and a verify test, like OFF-03 and OFF-04: the CI script
 * (scripts/ci/android-offline-acceptance.sh) installs the PREVIOUS signed release APK, runs
 * [off07_seed_savesStatsAndSettingsBeforeUpgrade], then `adb install -r` the NEWER signed
 * release APK (same application id, same key, a higher versionCode) with the network still off,
 * proves a downgrade and a differently signed APK are refused, and runs
 * [off07_verify_savesStatsAndSettingsAfterUpgrade]. Both run against the release build type
 * (`-Pludexa.testBuildType=release`): the test APK is signed with the same release key.
 *
 * What is seeded through the shell, as a player does it: a setting (the theme, Settings →
 * Appearance → Dark), statistics (a finished game: a result row and the Stats page's count) and
 * a save (a game in progress, one move in). What is checked after the upgrade: the `ludexa`
 * database's profiles, sessions, results, achievements and settings are unchanged, the theme
 * setting is still chosen, Stats shows the same count, the game in progress resumes exactly,
 * every registered game plays to its end, and nothing left the device.
 */
@RunWith(AndroidJUnit4::class)
@Phased
class OfflineUpgradeTest {

    @get:Rule
    val screenshotOnFailure = ScreenshotOnFailure()

    @Before
    fun offline() {
        Acceptance.requireOffline()
    }

    @Test
    fun off07_seed_savesStatsAndSettingsBeforeUpgrade() {
        val token = "off07-${UUID.randomUUID()}"
        val installed = Acceptance.installedPackage()
        Acceptance.log("OFF-07 seed on ${installed.versionName} (${installed.versionCode}), first installed ${installed.firstInstallTime}")
        ActivityScenario.launch(MainActivity::class.java).use { scenario ->
            scenario.awaitLibrary()
            scenario.writeGenericSave(OFF_ID, token)
            val info = scenario.buildInfo()
            info.assertExpectedShell()
            val marker = JSONObject()
                .put("token", token)
                .put("versionCode", installed.versionCode)
                .put("firstInstallTime", installed.firstInstallTime)
                .put("lastUpdateTime", installed.lastUpdateTime)
            if (info.shell != "ludexa") {
                notApplicableOnStarter("OFF-07", "the saves, statistics and settings of the game-first shell", info)
                Acceptance.writeMarker(OFF_ID, marker.toString())
                return
            }

            // A setting: Settings → Appearance → Dark (a device preference in local storage).
            scenario.open("/settings")
            assertEquals("the theme setting's Dark button", "true", scenario.js(ShellContract.click("Dark")))
            scenario.awaitTrue(THEME_IS_DARK, timeoutMs = 5_000)
            marker.put("themeMode", jsString(scenario.js(THEME_MODE)))
            Acceptance.screenshot("off07-seed-settings")

            // Statistics: a finished game.
            val game = info.games.first()
            scenario.open("/play/$game")
            scenario.awaitTrue(ShellContract.gameStarted(game), timeoutMs = 10_000)
            if (scenario.js(ShellContract.GAME_OVER) == "true") {
                assertEquals("true", scenario.js(ShellContract.click("Play again")))
                scenario.awaitTrue("!(${ShellContract.GAME_OVER}) && ${ShellContract.gameStarted(game)}", timeoutMs = 10_000)
            }
            val driver = GameDrivers.forGame(game) ?: fail("no driver for game $game: add one to GameDrivers") as Nothing
            driver.playToTheEnd(scenario, game)

            // A save: a new game of the same kind, one move in, left through the shell's own link.
            assertEquals("true", scenario.js(ShellContract.click("Play again")))
            scenario.awaitTrue("!(${ShellContract.GAME_OVER}) && ${ShellContract.gameStarted(game)}", timeoutMs = 10_000)
            assertEquals("Tally's Take button", "true", scenario.js(ShellContract.click("Take")))
            SystemClock.sleep(500)
            marker.put("game", game).put("screen", jsString(scenario.js(ShellContract.GAME_SCREEN)))
            Acceptance.screenshot("off07-seed-game")
            assertEquals("true", scenario.js(ShellContract.BACK_TO_LIBRARY))
            scenario.awaitTrue("location.pathname === '/' && ${ShellContract.LIBRARY_READY}", timeoutMs = 10_000)
            SystemClock.sleep(1_500)

            val store = scenario.ludexaFullSnapshot()
            assertTrue("a profile", store.getJSONArray("profiles").length() > 0)
            assertTrue("a finished game (statistics)", store.getJSONArray("results").length() > 0)
            assertTrue("a game in progress (a save)", store.getJSONArray("sessions").toString().contains("\"status\":\"active\""))
            marker.put("store", store)

            scenario.open("/stats")
            val finished = scenario.gamesFinishedOnStatsPage()
            assertTrue("Stats counts the finished game (shows $finished)", finished >= 1)
            marker.put("gamesFinished", finished)
            Acceptance.screenshot("off07-seed-stats")

            Acceptance.writeMarker(OFF_ID, marker.toString())
            Acceptance.screenshot("off07-seed")
            Acceptance.log("OFF-07 seed: theme ${marker.getString("themeMode")}, $finished finished, a $game game in progress, ${store.getJSONArray("settings").length()} settings rows")
        }
    }

    @Test
    fun off07_verify_savesStatsAndSettingsAfterUpgrade() {
        val marker = JSONObject(Acceptance.readMarker(OFF_ID))
        val installed = Acceptance.installedPackage()
        Acceptance.log("OFF-07 verify on ${installed.versionName} (${installed.versionCode}), seeded on ${marker.getLong("versionCode")}")
        assertTrue(
            "the newer build is installed (versionCode ${installed.versionCode} > ${marker.getLong("versionCode")})",
            installed.versionCode > marker.getLong("versionCode"),
        )
        assertEquals("an update in place, not a reinstall (firstInstallTime)", marker.getLong("firstInstallTime"), installed.firstInstallTime)
        assertTrue("the package was updated (lastUpdateTime)", installed.lastUpdateTime > marker.getLong("lastUpdateTime"))

        ActivityScenario.launch(MainActivity::class.java).use { scenario ->
            scenario.awaitLibrary()
            assertEquals("\"${AppOrigin.ORIGIN}\"", scenario.js("location.origin"))
            scenario.assertGenericSave(OFF_ID, marker.getString("token"))
            val info = scenario.buildInfo()
            info.assertExpectedShell()
            if (info.shell != "ludexa") {
                notApplicableOnStarter("OFF-07", "the saves, statistics and settings of the game-first shell", info)
                return
            }
            // The data first, before any page writes: every table exactly as before the upgrade.
            assertEquals(
                "profiles, sessions, results, achievements and settings in the ludexa database",
                marker.getJSONObject("store").toString(),
                scenario.ludexaFullSnapshot().toString(),
            )

            scenario.open("/settings")
            assertEquals("the theme setting survived", marker.getString("themeMode"), jsString(scenario.js(THEME_MODE)))
            scenario.awaitTrue(
                "(() => { const b = [...document.querySelectorAll('button')].find(x => x.textContent.trim() === 'Dark'); return !!b && b.getAttribute('aria-pressed') === 'true'; })()",
                timeoutMs = 5_000,
            )
            Acceptance.screenshot("off07-verify-settings")

            scenario.open("/stats")
            assertEquals("Stats shows the same finished games", marker.getInt("gamesFinished"), scenario.gamesFinishedOnStatsPage())
            Acceptance.screenshot("off07-verify-stats")

            val game = marker.getString("game")
            scenario.open("/play/$game")
            scenario.awaitTrue(ShellContract.gameStarted(game), timeoutMs = 10_000)
            SystemClock.sleep(500)
            Acceptance.screenshot("off07-verify-game")
            assertEquals("the game in progress resumes exactly", marker.getString("screen"), jsString(scenario.js(ShellContract.GAME_SCREEN)))

            // Every registered game still plays to its end on the upgraded build.
            for (id in info.games) {
                scenario.open("/play/$id")
                scenario.awaitTrue(ShellContract.gameStarted(id), timeoutMs = 10_000)
                if (scenario.js(ShellContract.GAME_OVER) == "true") {
                    assertEquals("true", scenario.js(ShellContract.click("Play again")))
                    scenario.awaitTrue("!(${ShellContract.GAME_OVER}) && ${ShellContract.gameStarted(id)}", timeoutMs = 10_000)
                }
                val driver = GameDrivers.forGame(id) ?: fail("no driver for game $id: add one to GameDrivers") as Nothing
                driver.playToTheEnd(scenario, id)
                Acceptance.screenshot("off07-verify-$id-completed")
                Acceptance.log("OFF-07: $id plays to its end after the upgrade")
            }
            scenario.assertNoRequestLeftTheOrigin()
            Acceptance.screenshot("off07-verify")
        }
    }

    private companion object {
        const val OFF_ID = "off07"

        /** The theme choice ThemeRoot keeps in local storage (apps/web/src/theme/ThemeRoot.tsx). */
        const val THEME_MODE = "localStorage.getItem('ludexa.theme-mode')"
        const val THEME_IS_DARK = "/dark/.test(String(localStorage.getItem('ludexa.theme-mode')))"
    }
}

/** The Stats page's "Games finished" figure (StatsPage's `Figure`: the number, then its label). */
private fun ActivityScenario<MainActivity>.gamesFinishedOnStatsPage(): Int {
    val script =
        "(() => { const label = [...document.querySelectorAll('p')].find(p => p.textContent.trim() === 'Games finished');" +
            " return label && label.previousElementSibling ? label.previousElementSibling.textContent.trim() : null; })()"
    awaitTrue("$script !== null", timeoutMs = 10_000)
    return jsString(js(script)).toInt()
}

/**
 * Every table of the `ludexa` database a player's progress lives in (packages/local-storage):
 * profiles (id, name, default flag), sessions (as OFF-03/OFF-04 compare them), results and
 * achievements (whole rows: they are written once) and settings (scope, key and value), each
 * sorted by id, plus the database's schema version.
 */
private fun ActivityScenario<MainActivity>.ludexaFullSnapshot(): JSONObject =
    awaitJs(
        "new Promise((resolve, reject) => { const req = indexedDB.open('ludexa');" +
            " req.onerror = () => reject(req.error);" +
            " req.onsuccess = () => { const db = req.result; const out = { version: db.version };" +
            "  const tables = ['profiles', 'sessions', 'results', 'achievements', 'settings'];" +
            "  const missing = tables.filter(t => !db.objectStoreNames.contains(t));" +
            "  if (missing.length) { db.close(); reject(new Error('the ludexa database lacks ' + missing.join(', '))); return; }" +
            "  const tx = db.transaction(tables); const byId = (a, b) => String(a.id).localeCompare(String(b.id));" +
            "  const all = (t, map) => { const r = tx.objectStore(t).getAll(); r.onsuccess = () => { out[t] = r.result.map(map).sort(byId); }; };" +
            "  all('profiles', r => ({ id: r.id, name: r.name, isDefault: r.isDefault }));" +
            "  all('sessions', r => { let st = r.state; if (typeof r.stateJson === 'string' && r.stateJson) { try { st = JSON.parse(r.stateJson); } catch (e) { st = r.stateJson; } }" +
            "   const game = st && st.envelope ? st.game : st;" +
            "   return { id: r.id, profileId: r.profileId, gameId: r.gameId, mode: r.mode, seed: r.seed, status: r.status, revision: r.revision, game: game }; });" +
            "  all('results', r => r);" +
            "  all('achievements', r => r);" +
            "  all('settings', r => ({ id: r.id, scopeKey: r.scopeKey, key: r.key, value: r.value }));" +
            "  tx.oncomplete = () => { db.close(); resolve(out); }; tx.onerror = () => reject(tx.error); }; })",
    ) as JSONObject
