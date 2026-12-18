package app.ludexa.android

import android.content.pm.ActivityInfo
import android.os.SystemClock
import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertSame
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import java.util.concurrent.atomic.AtomicReference

/** Rotation, recreation (the process-death path) and Back keep the player where they were (#10, CI #11; #95: the page handles Back first). */
@RunWith(AndroidJUnit4::class)
class LifecycleTest {
    /** Playing requires a sign-in (#140): the test runs as a player who signed in before. */
    @get:Rule
    val player = SignedInPlayer()

    @Test
    fun rotationKeepsTheRunningPage() {
        ActivityScenario.launch(MainActivity::class.java).use { scenario ->
            scenario.awaitLibrary()
            val before = AtomicReference<MainActivity>()
            scenario.onActivity { before.set(it) }
            scenario.js("window.__inMemoryGame = 'move-42'; history.pushState({}, '', '/stats')")

            scenario.onActivity { it.requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE }
            SystemClock.sleep(1_500)
            scenario.onActivity { assertSame("configChanges: the activity is not recreated", before.get(), it) }
            assertEquals("\"move-42\"", scenario.js("window.__inMemoryGame"))
            assertEquals("\"/stats\"", scenario.js("location.pathname"))

            scenario.onActivity { it.requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_PORTRAIT }
            SystemClock.sleep(1_000)
            assertEquals("\"move-42\"", scenario.js("window.__inMemoryGame"))
        }
    }

    @Test
    fun recreationRestoresTheRouteAndTheSavedData() {
        ActivityScenario.launch(MainActivity::class.java).use { scenario ->
            scenario.awaitLibrary()
            scenario.js(
                "localStorage.setItem('ludexa.test.save', 'board-7');" +
                    "window.__idb = null; const req = indexedDB.open('ludexa-runtime-test', 1);" +
                    "req.onupgradeneeded = () => req.result.createObjectStore('saves');" +
                    "req.onsuccess = () => { const tx = req.result.transaction('saves', 'readwrite');" +
                    " tx.objectStore('saves').put('turn-3', 'game'); tx.oncomplete = () => { window.__idb = 'written'; req.result.close(); }; };" +
                    "history.pushState({}, '', '/stats')",
            )
            scenario.awaitTrue("window.__idb === 'written'", timeoutMs = 5_000)

            // What Android does after process death: a new activity from the saved instance state.
            scenario.recreate()
            scenario.awaitLibrary()
            assertEquals("\"/stats\"", scenario.js("location.pathname"))
            assertEquals("\"board-7\"", scenario.js("localStorage.getItem('ludexa.test.save')"))
            scenario.js(
                "window.__read = null; const r = indexedDB.open('ludexa-runtime-test', 1);" +
                    "r.onsuccess = () => { const g = r.result.transaction('saves').objectStore('saves').get('game');" +
                    " g.onsuccess = () => { window.__read = g.result; r.result.close(); }; };",
            )
            scenario.awaitTrue("window.__read !== null", timeoutMs = 5_000)
            assertEquals("\"turn-3\"", scenario.js("window.__read"))
            scenario.js("localStorage.removeItem('ludexa.test.save'); indexedDB.deleteDatabase('ludexa-runtime-test')")
        }
    }

    @Test
    fun backWalksTheWebHistoryFirst() {
        ActivityScenario.launch(MainActivity::class.java).use { scenario ->
            scenario.awaitLibrary()
            // Two client-side navigations by real taps on the shell's navigation, as a player makes them.
            scenario.tap("a[href=\"/stats\"]")
            scenario.awaitTrue("location.pathname === '/stats'", timeoutMs = 5_000)
            scenario.tap("a[href=\"/achievements\"]")
            scenario.awaitTrue("location.pathname === '/achievements'", timeoutMs = 5_000)
            SystemClock.sleep(500)
            // The page is asked first (#95): a Back it handles (a game closing its menu) stays.
            scenario.js("window.__backs = 0; addEventListener('ludexa:back', (e) => { window.__backs += 1; e.preventDefault(); }, { once: true })")
            scenario.onActivity { it.onBackPressedDispatcher.onBackPressed() }
            scenario.awaitTrue("window.__backs === 1", timeoutMs = 5_000)
            SystemClock.sleep(500)
            assertEquals("a Back the page handled does not move it", "\"/achievements\"", scenario.js("location.pathname"))
            scenario.onActivity { it.onBackPressedDispatcher.onBackPressed() }
            scenario.awaitTrue("location.pathname === '/stats'", timeoutMs = 5_000)
            scenario.onActivity { assertFalse("still in the app", it.isFinishing) }
        }
    }
}
