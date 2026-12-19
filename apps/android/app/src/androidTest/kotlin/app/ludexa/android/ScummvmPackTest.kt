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
 * #171: Classic Adventures on Android. The server's ScummVM pack reaches the signed-in phone
 * (the in-process [FakeApi] serves it), the APK's policy lets the game run its engine in a
 * frame of its own origin, and with the network gone ScummVM starts Lure of the Temptress.
 *
 * The pack holds Lure of the Temptress (freeware, free to share, games/scummvm/THIRD_PARTY.md),
 * built into the test APK's assets by scripts/ci/build-fixture-pack.mjs.
 */
@RunWith(AndroidJUnit4::class)
class ScummvmPackTest {
    private val api = FakeApi(clock = System::currentTimeMillis)

    @get:Rule
    val player = SignedInPlayer(api)

    @get:Rule
    val screenshotOnFailure = ScreenshotOnFailure()

    @Before
    fun airplaneModeOn() {
        Acceptance.requireOffline()
        val zip = Acceptance.instrumentation.context.assets.open("packs/lure-pack.zip").use { it.readBytes() }
        val sha = MessageDigest.getInstance("SHA-256").digest(zip).joinToString("") { "%02x".format(it) }
        api.packFiles[PACK_ID] = zip
        api.packsJson = JSONArray().put(
            JSONObject().put("id", PACK_ID).put("typeId", "scummvm").put("title", "Classic Adventures")
                .put("version", 1).put("sha256", sha).put("sizeBytes", zip.size),
        ).toString()
    }

    @Test
    fun theServersAdventurePlaysOffline() {
        ActivityScenario.launch(MainActivity::class.java).use { scenario ->
            scenario.awaitLibrary()
            scenario.awaitTrue(ShellContract.card("scummvm"))
            scenario.awaitTrue(
                "(document.querySelector('article[data-game-id=\"scummvm\"] [data-availability]') || {}).dataset?.availability === 'ready'",
                timeoutMs = 120_000,
            )
            Acceptance.screenshot("scummvm-ready")

            api.network = FakeApi.Network.DNS_FAILURE
            scenario.open("/play/scummvm")
            scenario.awaitTrue(ShellContract.gameStarted("scummvm"), timeoutMs = 30_000)
            scenario.awaitTrue("[...document.querySelectorAll('${ShellContract.GAME} button')].some(b => b.textContent.includes('Lure of the Temptress'))", timeoutMs = 30_000)
            assertEquals("the game list offers Lure of the Temptress", "true", scenario.js("(() => { const b = [...document.querySelectorAll('${ShellContract.GAME} button')].find(x => x.textContent.includes('Lure of the Temptress')); if (b) b.click(); return !!b; })()"))
            scenario.awaitTrue("document.querySelector('[data-scummvm-running]')?.dataset.scummvmRunning === 'started'", timeoutMs = 90_000)
            assertEquals(
                "the engine draws in its frame",
                "true",
                scenario.js("(() => { const c = document.querySelector('[data-scummvm-screen]')?.contentDocument?.getElementById('canvas'); return !!c && c.width > 0 && c.height > 0; })()"),
            )
            Thread.sleep(3_000)
            Acceptance.screenshot("scummvm-started")
            assertEquals("still running", "started", jsString(scenario.js("document.querySelector('[data-scummvm-running]')?.dataset.scummvmRunning")))
            scenario.assertNoRequestLeftTheOrigin()
        }
    }

    private companion object {
        const val PACK_ID = "pack-lure"
    }
}
