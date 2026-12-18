package app.ludexa.android

import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import java.security.MessageDigest

/**
 * E04 #165: the owner's game files reach a signed-in phone by themselves. The app lists the
 * server's packs with the device token, downloads the file natively, checks its sha256, keeps
 * it in app storage and hands it to the game over the app-local origin. A failed download
 * leaves the library usable and is tried again. After that the game plays with the network off.
 *
 * The server is the in-process [FakeApi]; its pack is the cleared, original fixture pack
 * (games/retro-adventure/fixtures/pack-original, CC0), built into the test APK's assets by
 * scripts/ci/build-fixture-pack.mjs. No other game files are ever used.
 */
@RunWith(AndroidJUnit4::class)
class ServerPackTest {
    private val api = FakeApi(clock = System::currentTimeMillis)

    @get:Rule
    val player = SignedInPlayer(api)

    @get:Rule
    val screenshotOnFailure = ScreenshotOnFailure()

    @Before
    fun airplaneModeOn() {
        Acceptance.requireOffline()
        val zip = Acceptance.instrumentation.context.assets.open("packs/fixture-pack.zip").use { it.readBytes() }
        val sha = MessageDigest.getInstance("SHA-256").digest(zip).joinToString("") { "%02x".format(it) }
        api.packFiles[PACK_ID] = zip
        api.packsJson = JSONArray().put(
            JSONObject().put("id", PACK_ID).put("typeId", "retro-adventure").put("title", "Prince of Persia")
                .put("version", 1).put("sha256", sha).put("sizeBytes", zip.size),
        ).toString()
    }

    private fun availability(scenario: ActivityScenario<MainActivity>) =
        jsString(scenario.js("(document.querySelector('article[data-game-id=\"retro-adventure\"] [data-availability]') || {}).dataset?.availability || ''"))

    @Test
    fun aServerPackDownloadsAfterAFailureAndThenPlaysOffline() {
        // The server answers 503 at first: the library stays usable, the game still needs its files.
        api.network = FakeApi.Network.SERVER_DOWN
        ActivityScenario.launch(MainActivity::class.java).use { scenario ->
            scenario.awaitLibrary()
            scenario.awaitTrue(ShellContract.card("retro-adventure"))
            awaitRequest("/api/game-packs")
            assertNotEquals("ready", availability(scenario))
            assertEquals("the library has its games", "true", scenario.js("document.querySelectorAll('[data-game-id]').length > 1"))

            // The server comes back: the next try (the page's `online` event) downloads the pack.
            api.network = FakeApi.Network.UP
            scenario.js("window.dispatchEvent(new Event('online'))")
            try {
                scenario.awaitTrue(
                    "(document.querySelector('article[data-game-id=\"retro-adventure\"] [data-availability]') || {}).dataset?.availability === 'ready'",
                    timeoutMs = 60_000,
                )
            } catch (failure: AssertionError) {
                // Say why: what the fake server saw (paths only, never a header) and what the card says.
                val seen = api.requests.joinToString { "${it.method} ${it.url.removePrefix(api.origin)}" }
                val line = scenario.js("(document.querySelector('article[data-game-id=\"retro-adventure\"] [data-availability]') || {}).textContent || ''")
                Acceptance.screenshot("server-pack-not-ready")
                throw AssertionError("${failure.message}; requests: [$seen]; card: $line", failure)
            }
            assertTrue("the pack was downloaded with the device token", api.requests.any { it.url.endsWith("/api/game-packs/$PACK_ID/download") && it.headers["Authorization"] == "Bearer ${api.token}" })
            Acceptance.screenshot("server-pack-ready")

            // The page never saw the token, and nothing left the app's origin.
            assertEquals("false", scenario.js("document.documentElement.innerHTML.includes('${api.token}')"))
            scenario.assertNoRequestLeftTheOrigin()

            // The network is gone: the game starts on the server's files.
            api.network = FakeApi.Network.DNS_FAILURE
            scenario.open("/play/retro-adventure")
            scenario.awaitTrue(ShellContract.gameStarted("retro-adventure"), timeoutMs = 30_000)
            scenario.awaitTrue("document.querySelector('[data-pack=\"prince-of-persia\"]') !== null", timeoutMs = 30_000)
            Acceptance.screenshot("server-pack-playing-offline")
        }
    }

    /** Waits until the app has sent a request whose path ends with [path] (the 503 attempt). */
    private fun awaitRequest(path: String, timeoutMs: Long = 30_000) {
        val until = System.currentTimeMillis() + timeoutMs
        while (api.requests.none { it.url.endsWith(path) }) {
            check(System.currentTimeMillis() < until) { "no request to $path in ${timeoutMs}ms" }
            Thread.sleep(200)
        }
    }

    private companion object {
        const val PACK_ID = "pack-fixture"
    }
}
