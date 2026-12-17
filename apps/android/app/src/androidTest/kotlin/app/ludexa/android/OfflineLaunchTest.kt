package app.ludexa.android

import android.content.Context
import android.net.ConnectivityManager
import android.os.SystemClock
import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith

/**
 * #10 acceptance: the APK opens the library in airplane mode, from its first launch, with no
 * server, no sign-in and no network. Runs on an emulator in CI (#11); needs `cmd connectivity`
 * (Android 11+ images).
 */
@RunWith(AndroidJUnit4::class)
class OfflineLaunchTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()

    private fun shell(command: String) {
        instrumentation.uiAutomation.executeShellCommand(command).close()
    }

    @Before
    fun airplaneModeOn() {
        shell("cmd connectivity airplane-mode enable")
        shell("svc wifi disable")
        shell("svc data disable")
        val connectivity = instrumentation.targetContext.getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
        val deadline = SystemClock.uptimeMillis() + 15_000
        while (connectivity.activeNetwork != null && SystemClock.uptimeMillis() < deadline) SystemClock.sleep(250)
        assertNull("the device must be offline for this test", connectivity.activeNetwork)
    }

    @After
    fun airplaneModeOff() {
        shell("cmd connectivity airplane-mode disable")
        shell("svc wifi enable")
        shell("svc data enable")
    }

    @Test
    fun theLibraryOpensOfflineOnTheAppLocalOrigin() {
        ActivityScenario.launch(MainActivity::class.java).use { scenario ->
            scenario.awaitLibrary()
            assertEquals("\"${AppOrigin.ORIGIN}\"", scenario.js("location.origin"))
            assertEquals("\"/\"", scenario.js("location.pathname"))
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
