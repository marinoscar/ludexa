package app.ludexa.android

import android.os.SystemClock
import androidx.test.core.app.ActivityScenario
import org.junit.Assert.fail
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicReference

/** Runs [script] in the activity's WebView and returns its result as JSON text (`"null"` when undefined). */
fun ActivityScenario<MainActivity>.js(script: String): String {
    val latch = CountDownLatch(1)
    val result = AtomicReference("null")
    onActivity { activity ->
        activity.webView.evaluateJavascript(script) { value ->
            result.set(value ?: "null")
            latch.countDown()
        }
    }
    if (!latch.await(10, TimeUnit.SECONDS)) fail("evaluateJavascript did not answer: $script")
    return result.get()
}

/** Polls [script] until it yields JSON `true`, or fails after [timeoutMs]. */
fun ActivityScenario<MainActivity>.awaitTrue(script: String, timeoutMs: Long = 20_000) {
    val deadline = SystemClock.uptimeMillis() + timeoutMs
    var last = "null"
    while (SystemClock.uptimeMillis() < deadline) {
        last = runCatching { js("(function(){ try { return !!($script); } catch (e) { return false; } })()") }.getOrDefault("null")
        if (last == "true") return
        SystemClock.sleep(200)
    }
    fail("Timed out waiting for `$script` (last: $last)")
}

/**
 * The library is up: the app-local index loaded, React rendered into `#root`, and the route
 * settled (the same path for a second: a client-side redirect, such as the starter shell's
 * sign-in redirect, has happened before a test reads or changes the location).
 */
fun ActivityScenario<MainActivity>.awaitLibrary() {
    awaitTrue(
        "location.origin === '${AppOrigin.ORIGIN}' && document.readyState === 'complete' && " +
            "document.getElementById('root') && document.getElementById('root').childElementCount > 0",
    )
    awaitSettledRoute()
}

/** Waits until `location.pathname` stays the same for [stableMs]. */
fun ActivityScenario<MainActivity>.awaitSettledRoute(stableMs: Long = 1_000, timeoutMs: Long = 10_000) {
    val deadline = SystemClock.uptimeMillis() + timeoutMs
    var last = js("location.pathname")
    var since = SystemClock.uptimeMillis()
    while (SystemClock.uptimeMillis() < deadline) {
        SystemClock.sleep(200)
        val now = js("location.pathname")
        if (now != last) {
            last = now
            since = SystemClock.uptimeMillis()
        } else if (SystemClock.uptimeMillis() - since >= stableMs) {
            return
        }
    }
    fail("The route did not settle within ${timeoutMs}ms (last: $last)")
}

/** JSON string literal → Kotlin string (evaluateJavascript returns `"text"` JSON-encoded, escapes included). */
fun jsString(json: String): String = org.json.JSONTokener(json).nextValue() as? String ?: json
