package app.ludexa.android

import android.app.Activity
import android.app.Instrumentation
import android.content.Intent
import androidx.test.core.app.ActivityScenario
import androidx.test.espresso.intent.Intents
import androidx.test.espresso.intent.Intents.intended
import androidx.test.espresso.intent.Intents.intending
import androidx.test.espresso.intent.VerificationModes.times
import androidx.test.espresso.intent.matcher.IntentMatchers.hasAction
import androidx.test.espresso.intent.matcher.IntentMatchers.hasData
import androidx.test.espresso.intent.matcher.IntentMatchers.isInternal
import androidx.test.ext.junit.runners.AndroidJUnit4
import java.io.File
import org.hamcrest.Matchers.allOf
import org.hamcrest.Matchers.not
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/**
 * The Android sign-in on a device (#14, #140; docs/accounts.md, "Android"). Playing requires a
 * sign-in (epic #134): the first launch shows only the sign-in screen, naming the server built
 * into the APK. Then: the system browser for approval, the token in EncryptedSharedPreferences
 * and nowhere else, the typed bridge (SEC-01), offline play for the session's 365 days and the
 * sign-in screen once it has expired (the session's clock moved), OFF-05 (DNS failure, backend
 * down, revoked: games keep playing) and sign-out keeping local data.
 *
 * The API is [FakeApi] behind the real [NativeSession], [EncryptedSessionStore] and bridge: the
 * device stays offline (CI's airplane mode) and no real credential exists. The device's own
 * clock is not changed (that needs root); the session's clock is moved instead, which is the
 * only clock the sign-in reads.
 */
@RunWith(AndroidJUnit4::class)
class NativeSignInTest {
    private val day = 24L * 60 * 60 * 1000
    private val context get() = Acceptance.instrumentation.targetContext

    @Volatile
    private var offsetMs = 0L
    private lateinit var api: FakeApi
    private lateinit var store: EncryptedSessionStore
    private var browserOpens = 0

    @get:Rule
    val screenshotOnFailure = ScreenshotOnFailure()

    @Before
    fun fakeServer() {
        Intents.init()
        // The system browser is not started for real; the intent is recorded. Only a VIEW intent
        // that leaves the app is stubbed: a bare not(isInternal()) also caught androidx.test's own
        // bootstrap activity (it lives in the test APK's package), so every ActivityScenario.close()
        // waited out its 45 s timeout (#125).
        intending(allOf(hasAction(Intent.ACTION_VIEW), not(isInternal()))).respondWith(Instrumentation.ActivityResult(Activity.RESULT_OK, null))
        api = FakeApi(clock = ::now)
        store = EncryptedSessionStore(context).also { it.clear() }
        NativeBackup.reset()
        NativeBackup.sessionForTests = NativeSession(ApiOrigin.parse(api.origin), store, api, clock = ::now)
    }

    @After
    fun release() {
        Intents.release()
        store.clear()
        NativeBackup.sessionForTests = null
        NativeBackup.reset()
    }

    private fun now(): Long = System.currentTimeMillis() + offsetMs

    private fun ActivityScenario<MainActivity>.text(fragment: String) =
        "document.body.innerText.includes(${JSONObject.quote(fragment)})"

    /** The sign-in screen (`first`: never signed in; `again`: the session ended), with no game behind it. */
    private fun ActivityScenario<MainActivity>.awaitSignInScreen(kind: String) {
        open("/")
        awaitTrue("document.querySelector('[data-sign-in-required=\"$kind\"]') !== null", timeoutMs = 15_000)
        assertEquals("no game card behind the sign-in screen", "0", js("document.querySelectorAll('[data-game-id]').length"))
        Acceptance.screenshot("sign-in-required-$kind")
    }

    /** The library, with its games, and no sign-in screen. */
    private fun ActivityScenario<MainActivity>.awaitPlayableLibrary() {
        open("/")
        awaitTrue("document.querySelector('[data-sign-in-required]') === null && document.querySelectorAll('[data-game-id]').length > 0", timeoutMs = 15_000)
    }

    /** Settings → Account → Sign in → the player approves in the browser → signed in. */
    private fun ActivityScenario<MainActivity>.signIn() {
        open("/account")
        // "Sign in", or "Sign in again" after the session ended.
        awaitTrue("${ShellContract.click("Sign in again")} || ${ShellContract.click("Sign in")}", timeoutMs = 10_000)
        awaitTrue(text("ABCD-1234"), timeoutMs = 10_000)
        // Each sign-in opens the system browser exactly once more.
        browserOpens += 1
        intended(allOf(hasAction(Intent.ACTION_VIEW), hasData("https://api.example.test/activate?code=ABCD-1234")), times(browserOpens))
        Acceptance.screenshot("sign-in-pending")
        api.approved = true
        awaitTrue(text("Signed in as Player A."), timeoutMs = 30_000)
        Acceptance.screenshot("sign-in-done")
    }

    /** Plays Tally to its end and checks nothing stood in front of it. */
    private fun ActivityScenario<MainActivity>.playAGame(label: String) {
        val game = GameDrivers.TALLY
        open("/play/$game")
        awaitTrue(ShellContract.gameStarted(game), timeoutMs = 10_000)
        if (js(ShellContract.GAME_OVER) == "true") {
            assertEquals("true", js(ShellContract.click("Play again")))
            awaitTrue("!(${ShellContract.GAME_OVER}) && ${ShellContract.gameStarted(game)}", timeoutMs = 10_000)
        }
        GameDrivers.forGame(game)!!.playToTheEnd(this, game)
        assertEquals("no dialog in front of the game ($label)", "0", js("document.querySelectorAll('[role=dialog], [role=alertdialog]').length"))
        assertEquals("\"/play/$game\"", js("location.pathname"))
        Acceptance.screenshot("played-$label")
    }

    private fun ActivityScenario<MainActivity>.settingsSays(line: String, label: String) {
        open("/settings")
        awaitTrue(text(line), timeoutMs = 15_000)
        Acceptance.screenshot("settings-$label")
    }

    private fun ActivityScenario<MainActivity>.localCounts(): JSONObject =
        awaitJs(
            "new Promise((resolve, reject) => { const req = indexedDB.open('ludexa'); req.onerror = () => reject(req.error);" +
                " req.onsuccess = () => { const db = req.result; const tx = db.transaction(['profiles', 'results']); const out = {};" +
                "  const p = tx.objectStore('profiles').count(); p.onsuccess = () => { out.profiles = p.result; };" +
                "  const r = tx.objectStore('results').count(); r.onsuccess = () => { out.results = r.result; };" +
                "  tx.oncomplete = () => { db.close(); resolve(out); }; }; })",
        ) as JSONObject

    /** Every byte the app wrote under its data directory, as text (the WebView's storage included). */
    private fun filesContaining(needle: String): List<String> {
        val bytes = needle.toByteArray(Charsets.UTF_8)
        return context.dataDir.walkTopDown().filter { it.isFile && it.length() < 64L * 1024 * 1024 }.filter { file ->
            val content = runCatching { file.readBytes() }.getOrNull() ?: return@filter false
            content.indexOf(bytes) >= 0
        }.map(File::getPath).toList()
    }

    private fun ByteArray.indexOf(needle: ByteArray): Int {
        outer@ for (i in 0..size - needle.size) {
            for (j in needle.indices) if (this[i + j] != needle[j]) continue@outer
            return i
        }
        return -1
    }

    @Test
    fun signInUsesTheSystemBrowserAndKeepsTheTokenOnlyInTheEncryptedStore() {
        ActivityScenario.launch(MainActivity::class.java).use { scenario ->
            scenario.awaitLibrary()
            scenario.freshDevice()
            // The first launch: only the sign-in screen, naming the server built into the APK, and nothing sent.
            scenario.awaitSignInScreen("first")
            scenario.awaitTrue(scenario.text("Signs in to api.example.test."), timeoutMs = 10_000)
            assertTrue("nothing reached the server before the sign-in", api.requests.isEmpty())
            scenario.signIn()
            // Backup is reported on the account page, where the sign-in ends; then the library plays.
            scenario.awaitTrue(scenario.text("Backup is on."), timeoutMs = 15_000)
            assertEquals("the token is stored natively", api.token, store.read()!!.token)
            scenario.awaitPlayableLibrary()

            // Not in the WebView's storage, cookies or the page's data.
            val pageData = jsString(
                scenario.js("JSON.stringify([document.cookie, JSON.stringify(localStorage), JSON.stringify(sessionStorage), document.documentElement.outerHTML])"),
            )
            assertFalse("no token in the page", pageData.contains("pat_"))
            val syncMeta = scenario.awaitJs(
                "new Promise((resolve, reject) => { const req = indexedDB.open('ludexa'); req.onerror = () => reject(req.error);" +
                    " req.onsuccess = () => { const db = req.result; const g = db.transaction('syncMeta').objectStore('syncMeta').getAll();" +
                    "  g.onsuccess = () => { db.close(); resolve(JSON.stringify(g.result)); }; }; })",
            ) as String
            assertTrue("the device account is in IndexedDB", syncMeta.contains("acct-a"))
            assertFalse("no token in IndexedDB", syncMeta.contains("pat_"))
            // Not in any file the app wrote in plain text (the WebView's databases, caches, preferences).
            assertEquals("no file holds the token in plain text", emptyList<String>(), filesContaining(api.token))
            // Not in the log.
            assertFalse("no token in logcat", Acceptance.shell("logcat -d").contains("pat_fake"))
        }
    }

    @Test
    fun sec01_anUnknownOperationOrFieldIsRejectedOnTheDevice() {
        ActivityScenario.launch(MainActivity::class.java).use { scenario ->
            scenario.awaitLibrary()
            scenario.freshDevice()
            scenario.js(
                "window.__r = []; ludexaNative.onmessage = e => window.__r.push(JSON.parse(e.data));" +
                    "ludexaNative.postMessage('{\"type\":\"session.getToken\",\"id\":\"a\"}');" +
                    "ludexaNative.postMessage('{\"type\":\"sync.push\",\"id\":\"b\",\"body\":{},\"url\":\"https://evil.example.test\"}');" +
                    "ludexaNative.postMessage('{\"type\":\"session.state\",\"id\":\"c\"}');",
            )
            scenario.awaitTrue("window.__r.length === 3", timeoutMs = 10_000)
            val replies = jsString(scenario.js("JSON.stringify(window.__r.sort((x, y) => x.id.localeCompare(y.id)))"))
            assertEquals(
                "[{\"type\":\"error\",\"id\":\"a\",\"code\":\"unknown_type\"},{\"type\":\"error\",\"id\":\"b\",\"code\":\"unknown_field\"}," +
                    "{\"type\":\"session\",\"id\":\"c\",\"available\":true,\"state\":\"signed-out\",\"server\":\"https://api.example.test\"}]",
                replies,
            )
            assertTrue("nothing reached the server", api.requests.isEmpty())
        }
    }

    @Test
    fun gamesPlayFor365DaysOfflineThenTheSessionAsksToSignInAgain() {
        ActivityScenario.launch(MainActivity::class.java).use { scenario ->
            scenario.awaitLibrary()
            scenario.freshDevice()
            scenario.signIn()

            // 364 days later, no network: still signed in, the library opens, backup waits, games play.
            offsetMs = 364 * day
            api.network = FakeApi.Network.DNS_FAILURE
            scenario.awaitPlayableLibrary()
            scenario.playAGame("day-364-offline")
            assertTrue(NativeBackup.sessionForTests!!.state() is SessionState.SignedIn)
            scenario.settingsSays("Backup paused: no connection. Games play as usual.", "day-364-offline")

            // 366 days after the last renewal: the session has expired. A game already open keeps
            // playing; the next library visit asks to sign in again. Local data stays.
            offsetMs = 366 * day
            scenario.playAGame("day-366-expired")
            assertTrue(NativeBackup.sessionForTests!!.state() is SessionState.Expired)
            assertNull("the expired token is forgotten", store.read()!!.token)
            scenario.awaitSignInScreen("again")
            scenario.awaitTrue(scenario.text("Sign in again to keep playing"), timeoutMs = 10_000)

            // Recovery: sign in again, online; the library opens.
            api.network = FakeApi.Network.UP
            scenario.signIn()
            scenario.awaitTrue(scenario.text("Backup is on."), timeoutMs = 15_000)
            scenario.awaitPlayableLibrary()
        }
    }

    @Test
    fun off05_dnsFailureBackendDownAndRevokedLeaveGameplayWorking() {
        ActivityScenario.launch(MainActivity::class.java).use { scenario ->
            scenario.awaitLibrary()
            scenario.freshDevice()
            scenario.signIn()
            for ((label, breakIt, line) in listOf(
                Triple("dns-failure", { api.network = FakeApi.Network.DNS_FAILURE }, "Backup paused: no connection. Games play as usual."),
                Triple("backend-down", { api.network = FakeApi.Network.SERVER_DOWN }, "Backup will try again later"),
                Triple("revoked", { api.network = FakeApi.Network.UP; api.revoked = true }, "Sign in again to keep playing"),
            )) {
                breakIt()
                scenario.playAGame("off05-$label")
                scenario.settingsSays(line, "off05-$label")
                Acceptance.log("OFF-05 $label: the game played and Settings says \"$line\"")
            }
        }
    }

    @Test
    fun signOutRemovesTheTokenAndKeepsLocalData() {
        ActivityScenario.launch(MainActivity::class.java).use { scenario ->
            scenario.awaitLibrary()
            scenario.freshDevice()
            scenario.signIn()
            scenario.playAGame("before-sign-out")
            val before = scenario.localCounts()
            scenario.open("/account")
            scenario.awaitTrue(ShellContract.click("Sign out"), timeoutMs = 10_000)
            scenario.awaitTrue(scenario.text("Ludexa is for invited players. Sign in with the account you were invited with."), timeoutMs = 10_000)
            assertNull("the token and the account are forgotten", store.read())
            assertTrue("the token is revoked on the server", api.revoked)
            assertEquals("profiles and results stay", before.toString(), scenario.localCounts().toString())
            assertTrue(before.getInt("results") > 0)
            Acceptance.screenshot("signed-out")
            // Signed out: the library asks for a sign-in again; nothing was deleted.
            scenario.awaitSignInScreen("first")
            assertEquals("profiles and results still stay", before.toString(), scenario.localCounts().toString())
        }
    }
}
