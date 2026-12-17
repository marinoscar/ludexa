package app.ludexa.android

import android.os.SystemClock
import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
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

    /** OFF-01: the library opens with no setup, no sign-in and no timeout. CI runs it as the APK's very first launch. */
    @Test
    fun off01_libraryOpensOfflineWithNoSetup() {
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
            Acceptance.screenshot("off01-library")

            val info = scenario.buildInfo()
            Acceptance.log("OFF-01: web build ${info.version} (${info.gitSha ?: "no commit"}), shell ${info.shell}, games ${info.games}")
            info.assertExpectedShell()
            if (info.shell == "ludexa") {
                // Game half: the library itself, at the root route, with no sign-in in front of it.
                scenario.awaitTrue(ShellContract.LIBRARY_READY, timeoutMs = 5_000)
                assertEquals("\"/\"", scenario.js("location.pathname"))
                val interactiveMs = (scenario.jsValue("performance.getEntriesByName('ludexa:library-interactive')[0].startTime") as Number).toLong()
                Acceptance.log("OFF-01: library interactive ${interactiveMs}ms after navigation start")
                assertTrue("the library must be interactive within ${FIRST_RENDER_LIMIT_MS}ms (took ${interactiveMs}ms)", interactiveMs <= FIRST_RENDER_LIMIT_MS)
                assertEquals("no sign-in or setup field in front of the library", "0", scenario.js("document.querySelectorAll('input[type=password], input[type=email]').length"))
                for (id in info.games) {
                    assertEquals("the library lists $id", "true", scenario.js(ShellContract.card(id)))
                }
                Acceptance.screenshot("off01-library-games")
            } else {
                notApplicableOnStarter("OFF-01", "the library, its game cards and the no-sign-in check", info)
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
                    when (val outcome = driver.play(scenario, id)) {
                        DriveOutcome.Completed -> {
                            Acceptance.screenshot("off02-$id-completed")
                            Acceptance.log("OFF-02: $id started, played and completed")
                        }
                        is DriveOutcome.NotYetCompletable -> {
                            Acceptance.screenshot("off02-$id-played")
                            Acceptance.log("OFF-02: $id started and played; COMPLETION NOT YET DRIVABLE: ${outcome.missing}")
                        }
                    }
                }
            }
            if (info.shell != "ludexa") notApplicableOnStarter("OFF-02", "starting, playing and completing ${info.games}", info)
        }
    }
}

/** What a driver could do with a game through its real UI. */
sealed interface DriveOutcome {
    /** Started, played and finished: the shell's "Game over" footer is on screen. */
    data object Completed : DriveOutcome

    /**
     * Started and played as far as the game's UI takes input today, and it cannot be finished
     * through the UI yet. [missing] names what is missing; the driver must fail (a tripwire) as
     * soon as that input exists, so the gap cannot outlive the feature that closes it.
     */
    data class NotYetCompletable(val missing: String) : DriveOutcome
}

/** Plays one game through its real UI; one per registered game (OFF-02 fails for a game without one). */
fun interface GameDriver {
    fun play(scenario: ActivityScenario<MainActivity>, id: String): DriveOutcome
}

/**
 * Plays [id] to its end, or fails: for a check that needs a finished game. A game its UI cannot
 * finish yet fails here with what is missing (never reported as finished).
 */
fun GameDriver.playToTheEnd(scenario: ActivityScenario<MainActivity>, id: String) {
    val outcome = play(scenario, id)
    if (outcome is DriveOutcome.NotYetCompletable) fail("$id cannot be played to its end through its UI yet: ${outcome.missing}")
}

object GameDrivers {
    const val TALLY = "test-game"
    const val SOLITAIRE = "solitaire"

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
                return@GameDriver DriveOutcome.Completed
            }
            assertEquals("Tally's Take button", "true", scenario.js(ShellContract.click("Take")))
            moves += 1
            SystemClock.sleep(250)
        }
        fail("Tally did not end after 20 Take presses") as Nothing
    }

    /**
     * Solitaire (games/solitaire/src/view/, #22). The board renders, but takes no move input
     * yet: taps, drags and keyboard focus on `[data-pile]`/`[data-card]` arrive with #23. So
     * this driver checks a fresh deal on screen (13 piles; 28 cards on the columns, 24 in the stock, empty waste and foundations; Moves 0) and plays what the
     * UI offers today: Hint (the engine's ranked move, shown as a ring on the board or "No
     * more useful moves."), and the Table and cards menu, opened and closed. It reports the
     * game as not yet completable, and FAILS once the board takes input (a pile or card gets
     * a tabindex or a button role), so #23 must extend it to play a deal to the end.
     */
    private val solitaire = GameDriver { scenario, _ ->
        val root = "${ShellContract.GAME} [data-solitaire]"
        scenario.awaitTrue("document.querySelectorAll('$root [data-pile]').length === 13", timeoutMs = 10_000)
        // A fresh deal: 28 cards on the seven columns, 24 in the stock (only its top is drawn),
        // the waste and the foundations empty.
        assertEquals("28 cards on the columns", "28", scenario.js("document.querySelectorAll('$root [data-pile^=\"T\"] [data-card]').length"))
        val stockLabel = jsString(scenario.js("document.querySelector('$root [data-pile=\"stock\"]').getAttribute('aria-label')"))
        assertEquals("the stock", "Stock, 24 cards", stockLabel)
        assertEquals("the waste", "\"Waste, empty\"", scenario.js("document.querySelector('$root [data-pile=\"waste\"]').getAttribute('aria-label')"))
        assertEquals("the foundations", "0", scenario.js("document.querySelectorAll('$root [data-pile^=\"F\"] [data-card]').length"))
        Acceptance.log("Solitaire dealt: $stockLabel; columns: " + jsString(scenario.js("[...document.querySelectorAll('$root [data-pile^=\"T\"]')].map(p => p.getAttribute('aria-label')).join(' | ')")))

        // Tripwire: the board takes input now (#23), so this driver must play a whole deal.
        val interactive = scenario.js(
            "document.querySelectorAll('$root [data-board] [tabindex], $root [data-board] [role=button], $root [data-pile][tabindex], $root [data-card][tabindex]').length",
        )
        assertEquals(
            "Solitaire's board takes input now (tap, drag or keyboard, #23): extend the OFF-02 Solitaire driver to play a deal to the end",
            "0",
            interactive,
        )

        // Hint: the engine's best move for this deal, on screen.
        assertEquals("Solitaire's Hint button", "true", scenario.js(ShellContract.click("Hint")))
        scenario.awaitTrue("/^(Hint: |No more useful moves)/.test(document.querySelector('$root [role=status]').textContent)", timeoutMs = 5_000)
        val hint = jsString(scenario.js("document.querySelector('$root [role=status]').textContent"))
        if (hint.startsWith("Hint: ")) {
            assertEquals("the hint ring on the board", "true", scenario.js("!!document.querySelector('$root [data-ring=\"hint\"]')"))
        }
        Acceptance.log("Solitaire hint: $hint")
        Acceptance.screenshot("off02-solitaire-hint")
        if (hint.startsWith("Hint: ")) assertEquals("true", scenario.js(ShellContract.click("Close")))

        // The game menu opens over the table and closes.
        assertEquals("Solitaire's Menu button", "true", scenario.js(ShellContract.click("Menu")))
        scenario.awaitTrue("!!document.querySelector('$root [role=dialog][aria-label=\"Table and cards\"]')", timeoutMs = 5_000)
        assertEquals("true", scenario.js(ShellContract.click("Close")))
        scenario.awaitTrue("!document.querySelector('$root [role=dialog]')", timeoutMs = 5_000)
        assertEquals("no move was made: the UI takes none yet", "true", scenario.js("/Moves\\s*0$/.test(document.querySelector('$root [data-stat=\"moves\"]').textContent)"))

        DriveOutcome.NotYetCompletable("Solitaire's board takes no move input yet (taps, drags and keyboard arrive with #23)")
    }

    fun forGame(id: String): GameDriver? = when (id) {
        TALLY -> tally
        SOLITAIRE -> solitaire
        else -> null
    }
}
