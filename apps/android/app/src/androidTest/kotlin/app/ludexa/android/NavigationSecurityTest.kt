package app.ludexa.android

import android.app.Activity
import android.app.Instrumentation
import android.content.Intent
import android.os.SystemClock
import androidx.test.core.app.ActivityScenario
import androidx.test.espresso.intent.Intents
import androidx.test.espresso.intent.Intents.intended
import androidx.test.espresso.intent.Intents.intending
import androidx.test.espresso.intent.matcher.IntentMatchers.hasAction
import androidx.test.espresso.intent.matcher.IntentMatchers.hasData
import androidx.test.espresso.intent.matcher.IntentMatchers.isInternal
import androidx.test.ext.junit.runners.AndroidJUnit4
import org.hamcrest.Matchers.allOf
import org.hamcrest.Matchers.not
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/** SEC-01 on a device: a remote navigation and an unauthorized message are rejected (#10, CI #11). */
@RunWith(AndroidJUnit4::class)
class NavigationSecurityTest {
    /** Playing requires a sign-in (#140): the test runs as a player who signed in before. */
    @get:Rule
    val player = SignedInPlayer()

    @Before
    fun stubExternalIntents() {
        Intents.init()
        // The system browser is not started for real; the intent is recorded. Only a VIEW intent
        // that leaves the app is stubbed: a bare not(isInternal()) also caught androidx.test's own
        // bootstrap activity (it lives in the test APK's package), so every ActivityScenario.close()
        // waited out its 45 s timeout (#125).
        intending(allOf(hasAction(Intent.ACTION_VIEW), not(isInternal()))).respondWith(Instrumentation.ActivityResult(Activity.RESULT_OK, null))
    }

    @After
    fun release() {
        Intents.release()
    }

    @Test
    fun aRemoteTopLevelNavigationStaysOutOfTheWebViewAndOpensTheBrowser() {
        ActivityScenario.launch(MainActivity::class.java).use { scenario ->
            scenario.awaitLibrary()
            scenario.js("location.href = 'https://example.test/escape'")
            SystemClock.sleep(1_500)
            assertEquals("\"${AppOrigin.ORIGIN}\"", scenario.js("location.origin"))
            intended(allOf(hasAction(Intent.ACTION_VIEW), hasData("https://example.test/escape")))
        }
    }

    @Test
    fun otherSchemesAreRefusedWithoutOpeningAnything() {
        ActivityScenario.launch(MainActivity::class.java).use { scenario ->
            scenario.awaitLibrary()
            for (url in listOf("file:///android_asset/web/index.html", "intent://x#Intent;scheme=x;end", "content://settings/system")) {
                scenario.js("location.href = '$url'")
            }
            SystemClock.sleep(1_500)
            assertEquals("\"${AppOrigin.ORIGIN}\"", scenario.js("location.origin"))
            intended(hasAction(Intent.ACTION_VIEW), Intents.times(0))
        }
    }

    @Test
    fun aRemoteFetchIsRefused() {
        ActivityScenario.launch(MainActivity::class.java).use { scenario ->
            scenario.awaitLibrary()
            scenario.js("window.__f = null; fetch('https://example.test/beacon').then(() => { window.__f = 'reached'; }, () => { window.__f = 'refused'; })")
            scenario.awaitTrue("window.__f !== null", timeoutMs = 5_000)
            assertEquals("\"refused\"", scenario.js("window.__f"))
        }
    }

    @Test
    fun theBridgeAnswersPingAndRejectsAnUnknownMessage() {
        ActivityScenario.launch(MainActivity::class.java).use { scenario ->
            scenario.awaitLibrary()
            assertEquals("\"object\"", scenario.js("typeof ludexaNative"))
            scenario.js(
                "window.__replies = []; ludexaNative.onmessage = e => window.__replies.push(JSON.parse(e.data));" +
                    "ludexaNative.postMessage('{\"type\":\"ping\",\"id\":\"a\"}');" +
                    "ludexaNative.postMessage('{\"type\":\"readFile\",\"id\":\"b\"}');" +
                    "ludexaNative.postMessage('not json');",
            )
            scenario.awaitTrue("window.__replies.length === 3", timeoutMs = 5_000)
            assertEquals("\"pong\"", scenario.js("window.__replies.find(r => r.id === 'a').type"))
            assertEquals("\"unknown_type\"", scenario.js("window.__replies.find(r => r.id === 'b').code"))
            assertEquals("\"malformed\"", scenario.js("window.__replies.find(r => r.id === undefined).code"))
        }
    }

    @Test
    fun thereIsNoJavascriptInterface() {
        ActivityScenario.launch(MainActivity::class.java).use { scenario ->
            scenario.awaitLibrary()
            // Only the origin-scoped message channel is visible to the page.
            assertEquals("[\"ludexaNative\"]", scenario.js("Object.getOwnPropertyNames(window).filter(k => /native|android|bridge/i.test(k))"))
        }
    }
}
