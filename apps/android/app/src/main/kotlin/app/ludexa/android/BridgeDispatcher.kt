package app.ludexa.android

import java.util.concurrent.ScheduledExecutorService
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Runs the bridge's typed operations ([BridgeCommand]) on [executor], never on the main thread,
 * and posts each answer back through [onMain]. The device flow's polling runs on the same
 * executor. The game never waits for any of it: the web layer calls these only from Settings →
 * Account and from the background sync runtime.
 */
class BridgeDispatcher(
    private val session: NativeSession,
    private val executor: ScheduledExecutorService,
    /** The server's game packs (E04, #165); `null` in a build or test without them. */
    private val packs: NativePacks? = null,
    private val onMain: (() -> Unit) -> Unit,
) {
    private val polling = AtomicBoolean(false)

    /**
     * Runs [run] and delivers its JSON answer to [reply] on the main thread. [openBrowser] opens
     * the device flow's verification page (on the API origin) in the system browser.
     */
    fun dispatch(run: BridgeOutcome.Run, openBrowser: (String) -> Unit, reply: (String) -> Unit) {
        executor.execute {
            val answer = try {
                answer(run, openBrowser)
            } catch (_: Exception) {
                BridgePolicy.failureReply(run.id, "native_error")
            }
            onMain { reply(answer) }
        }
    }

    private fun answer(run: BridgeOutcome.Run, openBrowser: (String) -> Unit): String = when (val command = run.command) {
        BridgeCommand.SessionState -> BridgePolicy.sessionReply(run.id, session.state(), session.server)
        BridgeCommand.SignIn -> {
            val pending = session.state() as? SessionState.Pending ?: session.startSignIn()
            if (pending == null) {
                BridgePolicy.failureReply(run.id, "sign_in_unreachable")
            } else {
                onMain { openBrowser(pending.verificationUri) }
                schedulePoll()
                BridgePolicy.sessionReply(run.id, pending, session.server)
            }
        }
        BridgeCommand.CancelSignIn -> {
            session.cancelSignIn()
            BridgePolicy.sessionReply(run.id, session.state(), session.server)
        }
        BridgeCommand.SignOut -> {
            session.signOut()
            BridgePolicy.sessionReply(run.id, session.state(), session.server)
        }
        is BridgeCommand.Push -> BridgePolicy.syncReply(run.id, session.push(command.body))
        is BridgeCommand.Pull -> BridgePolicy.syncReply(run.id, session.pull(command.since, command.limit, command.clientSchemaVersion))
        BridgeCommand.PacksList -> BridgePolicy.packsReply(run.id, packs?.list() ?: SyncCallResult.Failed("unavailable"))
        is BridgeCommand.PacksFetch -> BridgePolicy.packsReply(run.id, packs?.fetch(command.packId, command.sha256) ?: SyncCallResult.Failed("unavailable"))
        BridgeCommand.PacksClear -> BridgePolicy.packsReply(run.id, packs?.clear() ?: SyncCallResult.Failed("unavailable"))
    }

    private fun schedulePoll() {
        if (!polling.compareAndSet(false, true)) return
        executor.schedule(::pollTick, session.pollIntervalMs, TimeUnit.MILLISECONDS)
    }

    private fun pollTick() {
        val more = try {
            session.pollSignIn()
        } catch (_: Exception) {
            false
        }
        if (more) executor.schedule(::pollTick, session.pollIntervalMs, TimeUnit.MILLISECONDS) else polling.set(false)
    }
}
