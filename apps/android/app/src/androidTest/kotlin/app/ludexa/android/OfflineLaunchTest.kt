package app.ludexa.android

import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import org.junit.Assert.assertEquals
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/**
 * #10 acceptance: the APK opens the library in airplane mode, from its first launch, with no
 * server, no sign-in and no network. Runs on an emulator in CI (#11); needs `cmd connectivity`
 * (Android 11+ images).
 */
@RunWith(AndroidJUnit4::class)
class OfflineLaunchTest {
    /** Playing requires a sign-in (#140): the test runs as a player who signed in before. */
    @get:Rule
    val player = SignedInPlayer()

    // The network stays off for the whole run: CI turned it off before the first launch, and
    // no test turns it back on (a later test must not pass because of a network).
    @Before
    fun airplaneModeOn() {
        Acceptance.requireOffline()
    }

    @Test
    fun theLibraryOpensOfflineOnTheAppLocalOrigin() {
        ActivityScenario.launch(MainActivity::class.java).use { scenario ->
            scenario.awaitLibrary()
            assertEquals("\"${AppOrigin.ORIGIN}\"", scenario.js("location.origin"))
            scenario.assertNoRequestLeftTheOrigin()
        }
    }

    @Test
    fun theApiAnswersALocal503AtOnce() {
        ActivityScenario.launch(MainActivity::class.java).use { scenario ->
            scenario.awaitLibrary()
            scenario.js(
                "window.__api = null; const t0 = performance.now(); fetch('/api/health').then(" +
                    "r => r.json().then(b => { window.__api = { status: r.status, code: b.code, ms: performance.now() - t0 }; }))",
            )
            scenario.awaitTrue("window.__api !== null", timeoutMs = 5_000)
            assertEquals("503", scenario.js("window.__api.status"))
            assertEquals("\"OFFLINE_RUNTIME\"", scenario.js("window.__api.code"))
            assertEquals("true", scenario.js("window.__api.ms < 2000"))
        }
    }

    @Test
    fun aClientRouteServesTheAppAndAMissingAssetIsA404() {
        ActivityScenario.launch(MainActivity::class.java).use { scenario ->
            scenario.awaitLibrary()
            scenario.js(
                "window.__r = null; Promise.all([fetch('/play/some-route'), fetch('/assets/missing-file.js')])" +
                    ".then(([a, b]) => { window.__r = [a.status, a.headers.get('content-type'), b.status]; })",
            )
            scenario.awaitTrue("window.__r !== null", timeoutMs = 5_000)
            assertEquals("[200,\"text/html\",404]", scenario.js("window.__r"))
        }
    }
}
