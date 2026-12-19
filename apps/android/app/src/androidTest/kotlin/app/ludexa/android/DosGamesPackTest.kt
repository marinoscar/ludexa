package app.ludexa.android

import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import java.security.MessageDigest

/**
 * #172: DOS Games on Android. The server's DOS games pack reaches the signed-in phone (the
 * in-process [FakeApi] serves it), the APK's policy lets the page compile WebAssembly, and with
 * the network gone DOSBox starts the pack's program and takes a key.
 *
 * The pack holds only the probe program written for Ludexa (games/dos-games/test/fixtures/probe,
 * CC0), built into the test APK's assets by scripts/ci/build-fixture-pack.mjs. Its screen colour
 * says what happened: blue when it starts with no saved file, green once Enter reached it.
 */
@RunWith(AndroidJUnit4::class)
class DosGamesPackTest {
    private val api = FakeApi(clock = System::currentTimeMillis)

    @get:Rule
    val player = SignedInPlayer(api)

    @get:Rule
    val screenshotOnFailure = ScreenshotOnFailure()

    @Before
    fun airplaneModeOn() {
        Acceptance.requireOffline()
        val zip = Acceptance.instrumentation.context.assets.open("packs/dos-probe-pack.zip").use { it.readBytes() }
        val sha = MessageDigest.getInstance("SHA-256").digest(zip).joinToString("") { "%02x".format(it) }
        api.packFiles[PACK_ID] = zip
        api.packsJson = JSONArray().put(
            JSONObject().put("id", PACK_ID).put("typeId", "dos-games").put("title", "DOS Games")
                .put("version", 1).put("sha256", sha).put("sizeBytes", zip.size),
        ).toString()
    }

    /** The colour in the middle of the game's screen is [rgb] (each channel within 8). */
    private fun screenIs(rgb: List<Int>) =
        "(() => { const c = document.querySelector('[data-dos-screen]'); if (!c || c.width === 0) return false;" +
            " const p = c.getContext('2d').getImageData(c.width >> 1, c.height >> 1, 1, 1).data;" +
            " return Math.abs(p[0] - ${rgb[0]}) <= 8 && Math.abs(p[1] - ${rgb[1]}) <= 8 && Math.abs(p[2] - ${rgb[2]}) <= 8; })()"

    @Test
    fun theServersDosGamesPlayOfflineInDosBox() {
        ActivityScenario.launch(MainActivity::class.java).use { scenario ->
            scenario.awaitLibrary()
            scenario.awaitTrue(ShellContract.card("dos-games"))
            scenario.awaitTrue(
                "(document.querySelector('article[data-game-id=\"dos-games\"] [data-availability]') || {}).dataset?.availability === 'ready'",
                timeoutMs = 60_000,
            )
            Acceptance.screenshot("dos-games-ready")

            api.network = FakeApi.Network.DNS_FAILURE
            scenario.open("/play/dos-games")
            scenario.awaitTrue(ShellContract.gameStarted("dos-games"), timeoutMs = 30_000)
            scenario.awaitTrue("[...document.querySelectorAll('${ShellContract.GAME} button')].some(b => b.textContent.trim().startsWith('Probe'))", timeoutMs = 30_000)
            assertEquals("the game list offers Probe", "true", scenario.js("(() => { const b = [...document.querySelectorAll('${ShellContract.GAME} button')].find(x => x.textContent.trim().startsWith('Probe')); if (b) b.click(); return !!b; })()"))
            scenario.awaitTrue("!!document.querySelector('[data-dos-running]')", timeoutMs = 60_000)
            scenario.awaitTrue(screenIs(listOf(0, 0, 170)), timeoutMs = 60_000)
            Acceptance.screenshot("dos-games-started")

            scenario.js("window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Enter', key: 'Enter' }))")
            Thread.sleep(150)
            scenario.js("window.dispatchEvent(new KeyboardEvent('keyup', { code: 'Enter', key: 'Enter' }))")
            scenario.awaitTrue(screenIs(listOf(0, 170, 0)), timeoutMs = 30_000)
            Acceptance.screenshot("dos-games-key")
            scenario.assertNoRequestLeftTheOrigin()
        }
    }

    private companion object {
        const val PACK_ID = "pack-dos-probe"
    }
}
