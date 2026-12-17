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

/** The library is up: the app-local index loaded and React rendered into `#root`. */
fun ActivityScenario<MainActivity>.awaitLibrary() {
    awaitTrue(
        "location.origin === '${AppOrigin.ORIGIN}' && document.readyState === 'complete' && " +
            "document.getElementById('root') && document.getElementById('root').childElementCount > 0",
    )
}

/** JSON string literal → Kotlin string (evaluateJavascript returns `"text"` with quotes). */
fun jsString(json: String): String = json.removeSurrounding("\"").replace("\\\"", "\"").replace("\\\\", "\\")
