package app.ludexa.android

import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** The bridge's operations run off the caller's thread, open only the API origin and poll the device flow. */
class BridgeDispatcherTest {
    private var now = 1_800_000_000_000L
    private val api = FakeApi(clock = { now })
    private val session = NativeSession(ApiOrigin.parse(api.origin), InMemorySessionStore(), api, clock = { now })
    private val executor = Executors.newSingleThreadScheduledExecutor()
    private val dispatcher = BridgeDispatcher(session, executor) { it() }

    @After
    fun stop() {
        executor.shutdownNow()
    }

    private fun send(message: String, opened: MutableList<String> = mutableListOf()): String {
        val run = BridgePolicy.handle(message, AppOrigin.ORIGIN, true) as BridgeOutcome.Run
        val latch = CountDownLatch(1)
        var answer = ""
        dispatcher.dispatch(run, openBrowser = { opened += it }) {
            answer = it
            latch.countDown()
        }
        assertTrue(latch.await(5, TimeUnit.SECONDS))
        return answer
    }

    @Test
    fun signInOpensTheVerificationPageAndTheStateFollowsTheFlow() {
        val opened = mutableListOf<String>()
        val pending = send("{\"type\":\"session.signIn\",\"id\":\"a\"}", opened)
        assertTrue(pending.contains("\"state\":\"pending\""))
        assertEquals(listOf("https://api.example.test/activate?code=ABCD-1234"), opened)
        api.approved = true
        assertTrue(session.pollSignIn().not())
        val state = send("{\"type\":\"session.state\",\"id\":\"b\"}")
        assertTrue(state, state.contains("\"state\":\"signed-in\""))
        assertFalse("never the token", state.contains("pat_"))
    }

    @Test
    fun syncOperationsAnswerInTheTransportsTerms() {
        api.network = FakeApi.Network.DNS_FAILURE
        assertEquals("{\"type\":\"sync\",\"id\":\"p\",\"ok\":false,\"kind\":\"unauthorized\"}", send("{\"type\":\"sync.pull\",\"id\":\"p\",\"since\":0,\"limit\":10,\"clientSchemaVersion\":1}"))
    }

    @Test
    fun signInOfflineAnswersQuietly() {
        api.network = FakeApi.Network.DNS_FAILURE
        assertEquals("{\"type\":\"error\",\"id\":\"s\",\"code\":\"sign_in_unreachable\"}", send("{\"type\":\"session.signIn\",\"id\":\"s\"}"))
    }
}
