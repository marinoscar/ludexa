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
    // The page decides between the library and the sign-in screen from local data: wait for it.
    awaitTrue("document.querySelector('[aria-label=\"Opening Ludexa\"]') === null")
    // Playing requires a sign-in (#140). A test that is not about signing in runs as a player who
    // signed in before ([SignedInPlayer]): the first time the sign-in screen shows, the device's
    // account is recorded the way Settings → Account does, and the page opens again.
    if (SignedInPlayer.active && js("document.querySelector('[data-sign-in-required=\"first\"]') !== null") == "true") {
        SignedInPlayer.recordDeviceAccount(this)
        js("location.reload()")
        awaitTrue("document.readyState === 'complete' && document.querySelector('[data-sign-in-required]') === null && " +
            "document.getElementById('root') && document.getElementById('root').childElementCount > 0")
        awaitSettledRoute()
    }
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

/**
 * Taps the first visible element matching [selector] with a real touch (UiAutomator), as a
 * player does: the page gets a user activation, which a script click does not give (Chromium
 * skips history entries a page added without one when going Back).
 */
fun ActivityScenario<MainActivity>.tap(selector: String) {
    val rect = js(
        "(() => { const el = [...document.querySelectorAll('$selector')].find(e => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; });" +
            " if (!el) return null; const r = el.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()",
    )
    if (rect == "null") fail("Nothing visible matches `$selector`")
    val (cssX, cssY) = rect.removeSurrounding("[", "]").split(",").map { it.trim().toDouble() }
    tapAt(cssX, cssY, "`$selector`")
}

/** Taps the page at CSS pixel ([cssX], [cssY]) of the WebView's viewport with a real touch (UiAutomator). */
fun ActivityScenario<MainActivity>.tapAt(cssX: Double, cssY: Double, what: String = "the page") {
    val origin = IntArray(2)
    var density = 1f
    onActivity { activity ->
        activity.webView.getLocationOnScreen(origin)
        density = activity.resources.displayMetrics.density
    }
    val x = origin[0] + (cssX * density).toInt()
    val y = origin[1] + (cssY * density).toInt()
    if (!androidx.test.uiautomator.UiDevice.getInstance(androidx.test.platform.app.InstrumentationRegistry.getInstrumentation()).click(x, y)) {
        fail("The tap on $what at ($x, $y) was not delivered")
    }
}

/**
 * A device nobody has signed in on: every object store of the page's IndexedDB databases and
 * its localStorage are emptied, then the page opens again. The tests share one app, and the
 * WebView's storage outlives an activity, so a [SignedInPlayer] test leaves its player's
 * `device.account` behind; [NativeSignInTest] starts from here so its first launch is a first launch.
 * Stores are cleared, not deleted: the page holds its database open.
 */
fun ActivityScenario<MainActivity>.freshDevice() {
    awaitJs(
        "indexedDB.databases().then(list => Promise.all(list.map(({ name }) => new Promise((resolve, reject) => {" +
            " const req = indexedDB.open(name); req.onerror = () => reject(req.error);" +
            " req.onsuccess = () => { const db = req.result; const names = Array.from(db.objectStoreNames);" +
            "  if (names.length === 0) { db.close(); resolve(true); return; }" +
            "  const tx = db.transaction(names, 'readwrite'); names.forEach(n => tx.objectStore(n).clear());" +
            "  tx.oncomplete = () => { db.close(); resolve(true); }; tx.onerror = () => reject(tx.error); }; }))))" +
            ".then(() => { localStorage.clear(); return true; })",
    )
    js("location.reload()")
    awaitTrue(
        "document.readyState === 'complete' && document.getElementById('root') && " +
            "document.getElementById('root').childElementCount > 0 && document.querySelector('[aria-label=\"Opening Ludexa\"]') === null",
    )
    awaitSettledRoute()
}
