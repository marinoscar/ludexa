package app.ludexa.android

import android.os.SystemClock
import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/**
 * OFF-01 and OFF-02 (#11): the offline promise on a clean install with the network off before
 * the first launch. Map and status of every OFF id: docs/testing/offline-acceptance.md.
 *
 * Each test has a generic half that runs on any web build (the app-local origin, the render,
 * no request off the device) and a game half that drives the game-first shell (#6). While the
 * build mounts the starter shell the game half is logged as not applicable, after asserting
 * the build says so; it is never skipped silently.
 */
@RunWith(AndroidJUnit4::class)
class OfflineAcceptanceTest {
    /** Playing requires a sign-in (#140): the test runs as a player who signed in before. */
    @get:Rule
    val player = SignedInPlayer()

    companion object {
        /**
         * OFF-01's "no timeout" bound, from navigation start, on the CI emulator: a software-GPU
         * x86_64 AVD on two virtual CPUs, on the APK's very first launch (a cold WebView). The
         * first green runs measured #root at about 4.1 s and the library interactive at about
         * 4.9 s there. The product's cold-start budget is measured on the web by
         * apps/web/e2e/shell.e2e.mjs (CPU throttled) and on a phone; this bound catches a launch
         * that waits for something (a timeout, a network call), not a slow emulator.
         */
        const val FIRST_RENDER_LIMIT_MS = 10_000L
    }

    @get:Rule
    val screenshotOnFailure = ScreenshotOnFailure()

    @Before
    fun offline() {
        Acceptance.requireOffline()
    }

    /**
     * OFF-01 (#140): offline after one sign-in. CI runs it as the APK's very first launch: the
     * sign-in screen opens with no timeout, with nothing sent; once the
     * device has signed in, the library opens offline with no setup and no timeout.
     */
    @Test
    fun off01_libraryOpensOfflineAfterOneSignIn() {
        val launchedAt = SystemClock.uptimeMillis()
        ActivityScenario.launch(MainActivity::class.java).use { scenario ->
            scenario.awaitTrue(
                "document.readyState === 'complete' && document.getElementById('root') && document.getElementById('root').childElementCount > 0",
                timeoutMs = 30_000,
            )
            // In-page time from navigation start to a rendered #root (an upper bound: the poll's latency is included).
            val renderMs = (scenario.jsValue("performance.now()") as Number).toLong()
            val launchMs = SystemClock.uptimeMillis() - launchedAt
            Acceptance.log("OFF-01: #root rendered ${renderMs}ms after navigation start, ${launchMs}ms after the launch intent")
            assertTrue("#root must render within ${FIRST_RENDER_LIMIT_MS}ms of navigation start (took ${renderMs}ms)", renderMs <= FIRST_RENDER_LIMIT_MS)
            scenario.awaitSettledRoute()

            assertEquals("\"${AppOrigin.ORIGIN}\"", scenario.js("location.origin"))
            scenario.assertNoRequestLeftTheOrigin()

            val info = scenario.buildInfo()
            Acceptance.log("OFF-01: web build ${info.version} (${info.gitSha ?: "no commit"}), shell ${info.shell}, games ${info.games}")
            info.assertExpectedShell()
            if (info.shell == "ludexa") {
                // First launch: only the sign-in screen (NativeSignInTest signs in through it and checks it names the server).
                scenario.awaitTrue("document.querySelector('[data-sign-in-required=\"first\"]') !== null", timeoutMs = 5_000)
                assertEquals("no game behind the sign-in screen", "0", scenario.js("document.querySelectorAll('article[data-game-id]').length"))
                Acceptance.screenshot("off01-sign-in")

                // After the one sign-in: the library, offline, with no timeout.
                SignedInPlayer.recordDeviceAccount(scenario)
                scenario.js("location.reload()")
                scenario.awaitTrue(ShellContract.LIBRARY_READY, timeoutMs = 30_000)
                scenario.awaitSettledRoute()
                assertEquals("\"/\"", scenario.js("location.pathname"))
                val interactiveMs = (scenario.jsValue("performance.getEntriesByName('ludexa:library-interactive')[0].startTime") as Number).toLong()
                Acceptance.log("OFF-01: library interactive ${interactiveMs}ms after navigation start, signed in, offline")
                assertTrue("the library must be interactive within ${FIRST_RENDER_LIMIT_MS}ms (took ${interactiveMs}ms)", interactiveMs <= FIRST_RENDER_LIMIT_MS)
                assertEquals("no sign-in or setup field in front of the library", "0", scenario.js("document.querySelectorAll('input[type=password], input[type=email]').length"))
                assertEquals("no sign-in screen in front of the library", "0", scenario.js("document.querySelectorAll('[data-sign-in-required]').length"))
                for (id in info.games) {
                    assertEquals("the library lists $id", "true", scenario.js(ShellContract.card(id)))
                }
                scenario.assertNoRequestLeftTheOrigin()
                Acceptance.screenshot("off01-library-games")
            } else {
                notApplicableOnStarter("OFF-01", "the sign-in screen, the library, its game cards", info)
            }
        }
    }

    /** OFF-02: every registered game starts, plays and completes, offline. Data-driven over build-info.json `games`. */
    @Test
    fun off02_everyRegisteredGameStartsPlaysAndCompletes() {
        ActivityScenario.launch(MainActivity::class.java).use { scenario ->
            scenario.awaitLibrary()
            val info = scenario.buildInfo()
            info.assertExpectedShell()
            assertFalse("the build registers no game", info.games.isEmpty())
            for (id in info.games) {
                // Generic half: the game's route is a real document load the APK answers (deep link, reload).
                scenario.open("/play/$id")
                assertEquals("\"${AppOrigin.ORIGIN}/play/$id\"", scenario.js("performance.getEntriesByType('navigation')[0].name"))
                scenario.assertNoRequestLeftTheOrigin()
                Acceptance.screenshot("off02-$id-route")
                if (info.shell == "ludexa") {
                    scenario.awaitTrue(ShellContract.gameStarted(id), timeoutMs = 10_000)
                    if (scenario.js(ShellContract.GAME_OVER) == "true") {
                        // A finished game from an earlier test: start a new one, so this one is played.
                        assertEquals("true", scenario.js(ShellContract.click("Play again")))
                        scenario.awaitTrue("!(${ShellContract.GAME_OVER}) && ${ShellContract.gameStarted(id)}", timeoutMs = 10_000)
                    }
                    Acceptance.screenshot("off02-$id-started")
                    val driver = GameDrivers.forGame(id) ?: fail("no OFF-02 driver for game $id: add one to GameDrivers") as Nothing
                    driver.playToTheEnd(scenario, id)
                    Acceptance.screenshot("off02-$id-completed")
                    Acceptance.log("OFF-02: $id started, played and completed")
                }
            }
            if (info.shell != "ludexa") notApplicableOnStarter("OFF-02", "starting, playing and completing ${info.games}", info)
        }
    }
}

/** Plays one game through the DOM to its end; one per registered game (OFF-02 fails for a game without one). */
fun interface GameDriver {
    fun playToTheEnd(scenario: ActivityScenario<MainActivity>, id: String)
}

object GameDrivers {
    const val TALLY = "test-game"
    const val SOLITAIRE = "solitaire"
    const val RETRO_ADVENTURE = "retro-adventure"
    const val DOS_GAMES = "dos-games"
    const val DOOM = "doom"
    const val SCUMMVM = "scummvm"

    /**
     * Tally (games/test-game/src/view.tsx): press Take until the shell shows its "Game over"
     * footer, then read Tally's own `role="status"` end line. Taking every number always ends
     * the game (the deck sums to 90, the target is 15).
     */
    private val tally = GameDriver { scenario, _ ->
        var moves = 0
        repeat(20) {
            if (scenario.js(ShellContract.GAME_OVER) == "true") {
                val outcome = jsString(scenario.js("document.querySelector('${ShellContract.GAME} [role=status]').textContent"))
                Acceptance.log("Tally ended after $moves moves: $outcome")
                assertTrue("Tally was played (moves: $moves)", moves > 0)
                assertTrue("Tally's end message: $outcome", outcome == "You hit the target." || outcome == "Over or out of numbers.")
                return@GameDriver
            }
            assertEquals("Tally's Take button", "true", scenario.js(ShellContract.click("Take")))
            moves += 1
            SystemClock.sleep(250)
        }
        fail("Tally did not end after 20 Take presses")
    }

    /**
     * Solitaire (games/solitaire, #22, #23, #24): wins a whole game through the real UI, with
     * real taps (UiAutomator) and no hook into the app. The move knowledge is the game's own Hint
     * button: press Hint, tap the card it rings (tap-to-move, on by default, sends it to its best
     * legal place), or the stock when the hint is a draw; when every card is face up and the
     * stock and waste are empty the game offers Finish (the default `autoFinish` 'ask'), which
     * wins at once. Won is the game's own results dialog (`[data-results]`, "You won") with
     * every foundation up to King. The deal is the app's own random deal; on "No more useful
     * moves." the driver starts a new game from the shell's header (and confirms it) and plays
     * again. Following Hint this way wins about 46% of random draw-1 deals (463 of 1,000 random
     * seeds, simulated on the engine with rankHints and tapAction), so [MAX_DEALS] deals all
     * lose with a chance near 0.06%.
     */
    private val solitaire = GameDriver { scenario, _ ->
        val root = "${ShellContract.GAME} [data-solitaire]"
        // Won: the game's own results dialog (#24; Solitaire shows its results, not the shell's footer).
        val won = "!!document.querySelector('$root [data-results]')"
        fun button(label: String) = "[...document.querySelectorAll('$root button')].find(b => b.textContent.trim() === '$label')"
        val moves = { jsString(scenario.js("document.querySelector('$root [data-stat=\"moves\"]').textContent")).filter(Char::isDigit) }
        fun awaitFreshDeal() {
            scenario.awaitTrue("document.querySelectorAll('$root [data-pile]').length === 13", timeoutMs = 10_000)
            // A fresh deal: 28 cards on the seven columns, 24 in the stock, the waste and the foundations empty, no move.
            scenario.awaitTrue(
                "document.querySelectorAll('$root [data-pile^=\"T\"] [data-card]').length === 28" +
                    " && document.querySelector('$root [data-pile=\"stock\"]').getAttribute('aria-label') === 'Stock, 24 cards'" +
                    " && document.querySelector('$root [data-pile=\"waste\"]').getAttribute('aria-label') === 'Waste, empty'" +
                    " && document.querySelectorAll('$root [data-pile^=\"F\"] [data-card]').length === 0" +
                    " && /Moves\\s*0$/.test(document.querySelector('$root [data-stat=\"moves\"]').textContent)",
                timeoutMs = 10_000,
            )
        }
        fun newGame() {
            assertEquals(
                "the shell's New game button",
                "true",
                scenario.js("(() => { const b = [...document.querySelectorAll('header button')].find(e => e.textContent.trim() === 'New game'); if (!b) return false; b.click(); return true; })()"),
            )
            // A played game that is not won asks first ("This game will count as a loss").
            val confirm = "[...document.querySelectorAll('[role=dialog][aria-labelledby=\"new-game-title\"] button')].find(e => e.textContent.trim() === 'New game')"
            scenario.awaitTrue("!!($confirm) || /Moves\\s*0$/.test(document.querySelector('$root [data-stat=\"moves\"]')?.textContent ?? '')", timeoutMs = 10_000)
            if (scenario.js("!!($confirm)") == "true") {
                assertEquals("the New game confirmation", "true", scenario.js("(() => { const b = $confirm; b.click(); return true; })()"))
                // Its backdrop takes taps while it fades out.
                scenario.awaitTrue("!document.querySelector('[role=dialog][aria-labelledby=\"new-game-title\"]') && !document.querySelector('.MuiBackdrop-root')", timeoutMs = 10_000)
            }
            awaitFreshDeal()
        }

        // A game left in progress by an earlier test is replaced: the driver plays a fresh deal.
        scenario.awaitTrue("document.querySelectorAll('$root [data-pile]').length === 13", timeoutMs = 10_000)
        if (moves() != "0") newGame() else awaitFreshDeal()

        var totalTaps = 0
        for (deal in 1..MAX_DEALS) {
            Acceptance.log("Solitaire deal $deal: " + jsString(scenario.js("[...document.querySelectorAll('$root [data-pile^=\"T\"]')].map(p => p.getAttribute('aria-label')).join(' | ')")))
            var taps = 0
            var lastPile = ""
            var lastTapAt = 0L
            while (true) {
                if (scenario.js(won) == "true") {
                    val results = jsString(scenario.js("document.querySelector('$root [data-results]').innerText"))
                    Acceptance.log("Solitaire won on deal $deal after $taps taps ($totalTaps taps in all): ${results.replace('\n', ' ')}")
                    assertTrue("Solitaire's results say the game is won: $results", results.contains("You won"))
                    assertTrue("Solitaire's foundations hold the 52 cards", scenario.js("[...document.querySelectorAll('$root [data-pile^=\"F\"]')].every(p => / up to King$/.test(p.getAttribute('aria-label')))") == "true")
                    return@GameDriver
                }
                assertTrue("deal $deal is still going after $taps taps (a won deal needs about 160)", taps < MAX_TAPS_PER_DEAL)
                // Every card at rest: a card in flight is not where a tap lands.
                scenario.awaitTrue("document.getAnimations().length === 0", timeoutMs = 5_000)
                // Every card face up, stock and waste empty: the game offers Finish (#24, the default
                // `autoFinish` 'ask'), which wins at once; its playback and celebration lead to the results.
                if (scenario.js("!!${button("Finish")}") == "true") {
                    Acceptance.log("Solitaire deal $deal: Finish offered after $taps taps")
                    Acceptance.screenshot("off02-solitaire-finish")
                    assertEquals("Solitaire's Finish button", "true", scenario.js(ShellContract.click("Finish")))
                    scenario.awaitTrue(won, timeoutMs = 20_000)
                    continue
                }
                // The last move won (Hint disabled), or a playback runs (no Hint): the results follow.
                if (scenario.js("(() => { const b = ${button("Hint")}; return !b || b.disabled; })()") == "true") {
                    scenario.awaitTrue(won, timeoutMs = 20_000)
                    continue
                }
                assertEquals("Solitaire's Hint button", "true", scenario.js(ShellContract.click("Hint")))
                scenario.awaitTrue("/^(Hint: |No more useful moves)/.test(document.querySelector('$root [role=status]').textContent)", timeoutMs = 5_000)
                val hint = jsString(scenario.js("document.querySelector('$root [role=status]').textContent"))
                if (!hint.startsWith("Hint: ")) {
                    Acceptance.log("Solitaire deal $deal: no more useful moves after $taps taps, moves ${moves()}")
                    if (deal == 1) Acceptance.screenshot("off02-solitaire-stuck")
                    break
                }
                if (deal == 1 && taps == 0) Acceptance.screenshot("off02-solitaire-hint")
                // The hinted unit's head card (the ring's top-left corner is 5 px out from it), or the stock.
                val target = org.json.JSONObject(
                    jsString(
                        scenario.js(
                            "(() => { const ring = document.querySelector('$root [data-ring=\"hint\"]');" +
                                " const pileEl = ring ? ring.closest('[data-pile]') : null; const pile = pileEl ? pileEl.getAttribute('data-pile') : 'stock';" +
                                " if (pile === 'stock') { const q = document.querySelector('$root [data-pile=\"stock\"]').getBoundingClientRect();" +
                                "   return JSON.stringify({ pile, x: q.left + q.width / 2, y: q.top + Math.min(q.height / 2, 30) }); }" +
                                " const r = ring.getBoundingClientRect(); let best = null, d = 1e9;" +
                                " for (const c of pileEl.querySelectorAll('[data-card]')) { const q = c.getBoundingClientRect();" +
                                "   const e = Math.abs(q.left - r.left - 5) + Math.abs(q.top - r.top - 5); if (e < d) { d = e; best = q; } }" +
                                " if (!best) return JSON.stringify({ pile, error: 'no card under the ring' });" +
                                " return JSON.stringify({ pile, x: best.left + best.width / 2, y: best.top + Math.min(12, best.height / 2) }); })()",
                        ),
                    ),
                )
                val pile = target.getString("pile")
                assertFalse("the hinted card for `$hint`: ${target.optString("error")}", target.has("error"))
                // A second tap on the same pile within 300 ms of a move is ignored by design (I5).
                if (pile == lastPile) SystemClock.sleep(maxOf(0L, 350L - (SystemClock.uptimeMillis() - lastTapAt)))
                val before = moves()
                scenario.tapAt(target.getDouble("x"), target.getDouble("y"), "the hinted pile $pile ($hint)")
                lastPile = pile
                lastTapAt = SystemClock.uptimeMillis()
                taps += 1
                totalTaps += 1
                scenario.awaitTrue(
                    "document.querySelector('$root [data-stat=\"moves\"]').textContent.replace(/\\D/g, '') !== '$before' || $won",
                    timeoutMs = 5_000,
                )
            }
            if (deal < MAX_DEALS) newGame()
        }
        fail("Solitaire: none of $MAX_DEALS deals was won by following Hint ($totalTaps taps)") as Nothing
    }

    /** Deals the Solitaire driver plays before it gives up (see the driver). */
    private const val MAX_DEALS = 12

    /** A deal took at most 177 hinted moves in the simulation; a deal past this is stuck. */
    private const val MAX_TAPS_PER_DEAL = 400

    /**
     * Retro Adventure (games/retro-adventure, epic #75): plays the bundled Practice pack's three
     * levels to "You finished the practice levels." through the game's own keyboard source (key
     * events on the game screen), reading the hero's place from the stage's data attributes. The
     * route is one script in the test APK's assets (`retro-adventure-driver.js`), the same file
     * the library e2e runs in headful Chromium (apps/web/e2e/retro-adventure.e2e.mjs); a game
     * finished by an earlier test starts over with the shell's New game, a saved one goes on
     * from its level.
     */
    private val retroAdventure = GameDriver { scenario, _ ->
        val script = InstrumentationRegistry.getInstrumentation().context.assets
            .open("retro-adventure-driver.js").bufferedReader().use { it.readText() }
        val outcome = scenario.awaitJs(script, timeoutMs = 300_000) as String
        Acceptance.log("Retro Adventure: $outcome")
        assertTrue("Retro Adventure's end: $outcome", outcome.endsWith("won"))
        assertEquals("the end screen", "true", scenario.js("/You finished the practice levels/.test(document.querySelector('${ShellContract.GAME} [data-game=\"retro-adventure\"]')?.textContent ?? '')"))
    }

    /**
     * DOS Games (games/dos-games, #172): every game it has comes from the server's DOS games
     * pack, so on a device with none (this test's clean, offline device) there is nothing to
     * play or complete. The driver checks the honest state instead: the screen opens offline,
     * and says the server has no DOS games yet. DOSBox itself is played on
     * the emulator by [DosGamesPackTest], with the CC0 probe pack.
     */
    private val dosGames = GameDriver { scenario, _ ->
        scenario.awaitTrue("/Your server has no DOS games yet/.test(document.querySelector('${ShellContract.GAME}').innerText)", timeoutMs = 15_000)
        Acceptance.log("DOS Games: no pack on this device, and the screen says so")
    }

    /**
     * Classic Shooter (games/doom, #170): like DOS Games, its games come from the server's
     * pack only, so on this clean, offline device the driver checks the honest state: the
     * screen opens offline and says the server has no shooter games yet. The engine itself is
     * played on the emulator by [DoomPackTest], with a Freedoom pack.
     */
    private val doom = GameDriver { scenario, _ ->
        scenario.awaitTrue("/Your server has no shooter games yet/.test(document.querySelector('${ShellContract.GAME}').innerText)", timeoutMs = 15_000)
        Acceptance.log("Classic Shooter: no pack on this device, and the screen says so")
    }

    /**
     * Classic Adventures (games/scummvm, #171): its games come from the server's pack only, so
     * on this clean, offline device the driver checks the honest state: the screen opens offline
     * and says the server has no adventures yet. ScummVM itself is played on the emulator by
     * [ScummvmPackTest], with a Lure of the Temptress pack.
     */
    private val scummvm = GameDriver { scenario, _ ->
        scenario.awaitTrue("/Your server has no adventures yet/.test(document.querySelector('${ShellContract.GAME}').innerText)", timeoutMs = 15_000)
        Acceptance.log("Classic Adventures: no pack on this device, and the screen says so")
    }

    fun forGame(id: String): GameDriver? = when (id) {
        TALLY -> tally
        SOLITAIRE -> solitaire
        RETRO_ADVENTURE -> retroAdventure
        DOS_GAMES -> dosGames
        DOOM -> doom
        SCUMMVM -> scummvm
        else -> null
    }
}
