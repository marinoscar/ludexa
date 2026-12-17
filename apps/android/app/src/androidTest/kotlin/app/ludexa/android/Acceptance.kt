package app.ludexa.android

import android.content.Context
import android.graphics.Bitmap
import android.os.SystemClock
import android.util.Log
import androidx.test.core.app.ActivityScenario
import androidx.test.platform.app.InstrumentationRegistry
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.rules.TestWatcher
import org.junit.runner.Description
import java.io.File

/**
 * Shared pieces of the offline acceptance tests (#11; docs/testing/offline-acceptance.md).
 *
 * The OFF tests never depend on the network: CI turns it off before the APK's first launch,
 * and every test asserts the device is offline before it starts.
 */

/**
 * A test that is one half of a phase the CI script drives from outside the app (a force-stop,
 * a reboot). Excluded from the main instrumentation run (`-e notAnnotation`) and run alone by
 * `scripts/ci/android-offline-acceptance.sh`, seed first, verify after the outside step.
 */
@Retention(AnnotationRetention.RUNTIME)
@Target(AnnotationTarget.FUNCTION, AnnotationTarget.CLASS)
annotation class Phased

object Acceptance {
    const val TAG = "LudexaOFF"

    /**
     * The shell this test run expects the packaged web build to mount (`build-info.json`
     * `shell`): `ludexa`, the game-first shell (#6). It changes only together with `WEB_SHELL`
     * in apps/web/build-config/build-info.ts.
     * CI may override it with `-e ludexa.expectShell <shell>`.
     */
    const val DEFAULT_EXPECT_SHELL = "ludexa"

    val instrumentation get() = InstrumentationRegistry.getInstrumentation()
    private val targetContext: Context get() = instrumentation.targetContext

    val expectedShell: String
        get() = InstrumentationRegistry.getArguments().getString("ludexa.expectShell") ?: DEFAULT_EXPECT_SHELL

    fun shell(command: String): String =
        instrumentation.uiAutomation.executeShellCommand(command).use { fd ->
            android.os.ParcelFileDescriptor.AutoCloseInputStream(fd).bufferedReader().readText()
        }

    /**
     * Airplane mode on (idempotent: CI turned it on before the first launch) and no active
     * network. Checked through the shell (`settings`, `dumpsys connectivity`): the app holds
     * no ACCESS_NETWORK_STATE permission, and must not gain one for a test.
     */
    fun requireOffline() {
        shell("cmd connectivity airplane-mode enable")
        shell("svc wifi disable")
        shell("svc data disable")
        val deadline = SystemClock.uptimeMillis() + 15_000
        var state = networkState()
        while (!state.offline && SystemClock.uptimeMillis() < deadline) {
            SystemClock.sleep(250)
            state = networkState()
        }
        assertTrue("the device must be offline for an offline acceptance test ($state)", state.offline)
    }

    data class NetworkState(val airplaneMode: Boolean, val activeNetwork: String) {
        val offline get() = airplaneMode && !activeNetwork.matches(Regex("\\d+"))
    }

    fun networkState(): NetworkState {
        val airplane = shell("settings get global airplane_mode_on").trim() == "1"
        val active = shell("dumpsys connectivity").lineSequence()
            .firstOrNull { it.startsWith("Active default network:") }
            ?.substringAfter(":")?.trim() ?: "none"
        return NetworkState(airplane, active)
    }

    /** The installed app's version and install times, from the package manager (OFF-07). */
    data class InstalledPackage(val versionName: String, val versionCode: Long, val firstInstallTime: Long, val lastUpdateTime: Long)

    fun installedPackage(): InstalledPackage {
        val info = targetContext.packageManager.getPackageInfo(targetContext.packageName, 0)
        return InstalledPackage(info.versionName ?: "", androidx.core.content.pm.PackageInfoCompat.getLongVersionCode(info), info.firstInstallTime, info.lastUpdateTime)
    }

    fun log(message: String) {
        Log.i(TAG, message)
        // Also in the instrumentation output, so the CI log and the JUnit report carry it.
        println("$TAG: $message")
    }

    /** The directory the CI script pulls: /sdcard/Android/data/<app>/files/ludexa-tests. */
    private val evidenceDir: File
        get() = File(targetContext.getExternalFilesDir(null) ?: targetContext.filesDir, "ludexa-tests").apply { mkdirs() }

    /** A screenshot of the whole screen, as the player sees it, kept as CI evidence. */
    fun screenshot(name: String) {
        val bitmap = instrumentation.uiAutomation.takeScreenshot()
        if (bitmap == null) {
            log("screenshot $name: the device returned none")
            return
        }
        val file = File(evidenceDir, "${name.replace(Regex("[^A-Za-z0-9_.-]"), "_")}.png")
        file.outputStream().use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
        bitmap.recycle()
        log("screenshot ${file.name}")
    }

    /** A value a seed test leaves for its verify test, in the app's own storage (survives force-stop and reboot). */
    fun writeMarker(name: String, value: String) {
        File(targetContext.filesDir, "ludexa-acceptance").apply { mkdirs() }.resolve(name).writeText(value)
    }

    fun readMarker(name: String): String {
        val file = File(targetContext.filesDir, "ludexa-acceptance").resolve(name)
        assertTrue("the seed test did not run before this verify test (no ${file.path})", file.isFile)
        return file.readText()
    }
}

/** Takes a screenshot when a test fails, named after it. */
class ScreenshotOnFailure : TestWatcher() {
    override fun failed(e: Throwable?, description: Description) {
        runCatching { Acceptance.screenshot("FAILED-${description.methodName}") }
    }
}

/** `evaluateJavascript`'s JSON answer as a Kotlin value (String, Number, Boolean, JSONObject, JSONArray or null). */
fun ActivityScenario<MainActivity>.jsValue(script: String): Any? =
    JSONTokener(js(script)).nextValue().takeUnless { it == JSONObject.NULL }

/**
 * Runs an async JavaScript [expression] (a promise or a value) and returns its result, passed
 * through `JSON.stringify` in the page. Fails with the page's error message on a rejection.
 */
fun ActivityScenario<MainActivity>.awaitJs(expression: String, timeoutMs: Long = 10_000): Any? {
    js(
        "window.__ax = undefined; Promise.resolve().then(() => ($expression)).then(" +
            "v => { window.__ax = JSON.stringify({ ok: v === undefined ? null : v }); }," +
            "e => { window.__ax = JSON.stringify({ err: String(e && e.message || e) }); });",
    )
    awaitTrue("window.__ax !== undefined", timeoutMs)
    val envelope = JSONObject(jsValue("window.__ax") as String)
    if (envelope.has("err")) fail("the page rejected `$expression`: ${envelope.getString("err")}")
    return envelope.get("ok").takeUnless { it == JSONObject.NULL }
}

/** The packaged web build's stamp (`/build-info.json`, served from the APK). */
data class BuildInfo(val version: String, val gitSha: String?, val games: List<String>, val shell: String)

fun ActivityScenario<MainActivity>.buildInfo(): BuildInfo {
    val json = awaitJs("fetch('/build-info.json').then(r => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })") as JSONObject
    val games = json.optJSONArray("games") ?: JSONArray()
    return BuildInfo(
        version = json.optString("version"),
        gitSha = json.optString("gitSha").takeIf { it.isNotEmpty() && it != "null" },
        games = List(games.length()) { games.getString(it) },
        shell = json.optString("shell", "starter"),
    )
}

/** The build says which shell it mounts, and it is the one this run expects. */
fun BuildInfo.assertExpectedShell() {
    assertEquals(
        "build-info.json shell vs the run's ludexa.expectShell (flip both when the game-first shell (#6) merges)",
        Acceptance.expectedShell,
        shell,
    )
}

/**
 * Navigates the WebView to [path] on the app-local origin (a real document load, as a deep link
 * or a reload does) and waits for the new document to render.
 */
fun ActivityScenario<MainActivity>.open(path: String) {
    js("window.__beforeNavigation = true; location.assign('$path')")
    awaitTrue("window.__beforeNavigation === undefined && document.readyState === 'complete'")
    awaitLibrary()
}

/**
 * What the player sees of [game] (`main#game`'s text), read once the view is on screen and has
 * stayed there for half a second. The system can relaunch the activity on its own (right after
 * a reboot, a resources change, `Config changes=80000000`, which no `configChanges` opts out
 * of): the WebView reloads the page and the game resumes. A read that lands mid-reload, or a
 * screen that is gone again by the time it was read, is read again; it is never taken as the
 * answer (#64). The caller still compares the text exactly.
 */
fun ActivityScenario<MainActivity>.gameScreen(game: String, timeoutMs: Long = 20_000): String {
    val deadline = SystemClock.uptimeMillis() + timeoutMs
    var last = "null"
    while (SystemClock.uptimeMillis() < deadline) {
        awaitTrue(ShellContract.gameStarted(game), timeoutMs = 10_000)
        SystemClock.sleep(500)
        last = js("(() => { const m = document.querySelector('${ShellContract.GAME}'); return m ? m.innerText : null; })()")
        if (last != "null" && js("(function(){ try { return !!(${ShellContract.gameStarted(game)}); } catch (e) { return false; } })()") == "true") {
            return jsString(last)
        }
        Acceptance.log("the game screen of $game was not readable (a relaunch mid-read?); reading again")
    }
    fail("The game screen of $game could not be read within ${timeoutMs}ms (last: $last)")
    error("unreachable")
}

/**
 * Every request the page made went to the app-local origin: no resource, no navigation and
 * no beacon left the device (a refused remote request still shows up here with its URL).
 */
fun ActivityScenario<MainActivity>.assertNoRequestLeftTheOrigin() {
    val urls = jsValue(
        "JSON.stringify(performance.getEntriesByType('navigation').concat(performance.getEntriesByType('resource')).map(e => e.name))",
    ) as String
    val list = JSONArray(urls)
    val off = (0 until list.length()).map { list.getString(it) }.filterNot { it.startsWith("${AppOrigin.ORIGIN}/") || it == AppOrigin.ORIGIN }
    assertTrue("requests left the app-local origin: $off", off.isEmpty())
    Acceptance.log("${list.length()} requests, all on ${AppOrigin.ORIGIN}")
}

/** The OFF ids whose game halves need the game-first shell (#6): logged, never silently skipped. */
fun notApplicableOnStarter(offId: String, what: String, info: BuildInfo) {
    info.assertExpectedShell()
    assertEquals("the game half is only optional while the build mounts the starter shell", "starter", info.shell)
    Acceptance.log("$offId game half: NOT APPLICABLE: starter shell (build-info shell=${info.shell}, ludexa.expectShell=${Acceptance.expectedShell}); $what runs once the game-first shell (#6) merges")
}

/**
 * The game-first shell's DOM (#6, apps/web/src/pages/consumer/) the OFF game halves drive;
 * docs/testing/offline-acceptance.md, "The shell contract". JavaScript expressions.
 */
object ShellContract {
    /** The library rendered interactively (LibraryPage's `ludexa:library-interactive` performance mark). */
    const val LIBRARY_READY = "performance.getEntriesByName('ludexa:library-interactive').length > 0"

    /** The library's card for a game (GameCard). */
    fun card(id: String) = "document.querySelector('article[data-game-id=\"$id\"]') !== null"

    /** PlayPage's game area, `main#game`. */
    const val GAME = "main#game"

    /** The game's view is on screen: not loading, not failed. */
    fun gameStarted(id: String) =
        "location.pathname === '/play/$id' && !!document.querySelector('$GAME') && document.querySelector('$GAME').childElementCount > 0 && " +
            "!document.querySelector('$GAME [aria-label^=\"Loading\"]') && !/couldn.t start/.test(document.querySelector('$GAME').innerText)"

    /** PlayPage's end-of-game footer. */
    const val GAME_OVER = "!!document.querySelector('[role=\"region\"][aria-label=\"Game over\"]')"

    /** What the player sees of the game (the view's text). */
    const val GAME_SCREEN = "document.querySelector('$GAME').innerText"

    /** Clicks the visible, enabled button whose text is [label]; JSON `true` when there was one. */
    fun click(label: String) =
        "(() => { const b = [...document.querySelectorAll('button, a')].find(x => x.textContent.trim() === '$label' && !x.disabled); if (b) b.click(); return !!b; })()"

    /** Leaves a game through the shell's own link (a client-side route change, so the page saves on unmount). */
    const val BACK_TO_LIBRARY = "(() => { const a = document.querySelector('a[aria-label=\"Back to the library\"]'); if (a) a.click(); return !!a; })()"
}
