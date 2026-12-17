package app.ludexa.android

import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** The Android sign-in and its sync calls (#14): success, failure and recovery, with a fake clock. */
class NativeSessionTest {
    private val day = 24L * 60 * 60 * 1000
    private var now = 1_800_000_000_000L
    private val api = FakeApi(clock = { now })
    private val store = InMemorySessionStore()
    private val session = NativeSession(ApiOrigin.parse(api.origin), store, api, clock = { now })
    private val pushBody = FakeApi.body("{\"clientSchemaVersion\":1,\"deviceId\":\"d\",\"ops\":[]}")

    private fun signIn() {
        val pending = session.startSignIn()
        assertNotNull(pending)
        assertTrue(session.pollSignIn()) // pending
        api.approved = true
        assertFalse(session.pollSignIn()) // collected, renewed, stored
    }

    @Test
    fun signInUsesTheDeviceFlowWithAPatAndOpensTheApiOriginOnly() {
        assertEquals(SessionState.SignedOut, session.state())
        val pending = session.startSignIn()!!
        assertEquals("ABCD-1234", pending.userCode)
        assertEquals("https://api.example.test/activate?code=ABCD-1234", pending.verificationUri)
        assertTrue(api.requests.first().body!!.contains("\"tokenType\":\"pat\""))
        assertEquals(pending, session.state())
        api.approved = true
        assertFalse(session.pollSignIn())
        val state = session.state() as SessionState.SignedIn
        assertEquals(SessionAccount("acct-a", "Player A"), state.account)
        assertEquals(now + 180 * day, state.expiresAtMs)
        assertEquals(api.token, store.read()!!.token)
    }

    @Test
    fun aVerificationPageOnAnotherOriginIsNeverOpened() {
        val evil = object : HttpTransport {
            override fun send(request: HttpRequest) = HttpResponse(
                200,
                "{\"data\":{\"deviceCode\":\"d\",\"userCode\":\"u\",\"verificationUriComplete\":\"https://evil.example.test/activate\",\"expiresIn\":900,\"interval\":5}}",
            )
        }
        assertNull(NativeSession(ApiOrigin.parse(api.origin), store, evil, clock = { now }).startSignIn())
    }

    @Test
    fun aDeniedOrExpiredCodeEndsTheFlowQuietly() {
        session.startSignIn()
        api.denied = true
        assertFalse(session.pollSignIn())
        assertEquals(SessionState.SignedOut, session.state())
        api.denied = false
        session.startSignIn()
        now += 901_000
        assertEquals(SessionState.SignedOut, session.state())
    }

    @Test
    fun signInOfflineFailsQuietlyAndChangesNothing() {
        api.network = FakeApi.Network.DNS_FAILURE
        assertNull(session.startSignIn())
        assertEquals(SessionState.SignedOut, session.state())
    }

    @Test
    fun aCollectedTokenSurvivesALostConnectionDuringTheFlow() {
        // Collected, then the renewal cannot reach the server: keep polling, keep the token in memory.
        val flaky = object : HttpTransport {
            var failedOnce = false
            override fun send(request: HttpRequest): HttpResponse {
                if (request.url.endsWith("/renew") && !failedOnce) {
                    failedOnce = true
                    throw java.net.SocketTimeoutException()
                }
                return api.send(request)
            }
        }
        val s = NativeSession(ApiOrigin.parse(api.origin), store, flaky, clock = { now })
        s.startSignIn()
        api.approved = true
        assertTrue(s.pollSignIn())
        assertEquals("the code is collected once", 1, api.requests.count { it.url.endsWith("/device/token") })
        assertFalse(s.pollSignIn())
        assertEquals(1, api.requests.count { it.url.endsWith("/device/token") })
        assertTrue(s.state() is SessionState.SignedIn)
    }

    @Test
    fun syncCallsCarryTheTokenOnlyToTheApiOriginAndUnwrapTheEnvelope() {
        signIn()
        val result = session.push(pushBody) as SyncCallResult.Ok
        assertEquals(JsonPrimitive(1), (result.data as JsonObject)["serverRevision"])
        val pull = session.pull(0, 100, 1) as SyncCallResult.Ok
        assertEquals(JsonPrimitive(3), (pull.data as JsonObject)["nextSince"])
        assertTrue(api.requests.all { it.url.startsWith("https://api.example.test/api/") })
        assertTrue(api.requests.last().url.endsWith("/api/sync/pull?since=0&limit=100&clientSchemaVersion=1"))
    }

    @Test
    fun renewingWhenOnlineKeepsTheSessionAliveForever() {
        signIn()
        // Two years, opening the app online every few months.
        for (gap in listOf(30L, 179, 1, 120, 179, 60, 161)) {
            now += gap * day
            assertTrue(session.push(pushBody) is SyncCallResult.Ok)
            assertEquals(now + 180 * day, (session.state() as SessionState.SignedIn).expiresAtMs)
        }
    }

    @Test
    fun renewalIsAtMostOnceADay() {
        signIn()
        val before = api.requests.count { it.url.endsWith("/renew") }
        repeat(5) { session.push(pushBody) }
        assertEquals(before, api.requests.count { it.url.endsWith("/renew") })
        now += day
        session.push(pushBody)
        assertEquals(before + 1, api.requests.count { it.url.endsWith("/renew") })
    }

    @Test
    fun after180DaysUnusedTheSessionExpiresWithoutARequestAndKeepsTheAccount() {
        signIn()
        now += 180 * day + 1
        api.requests.clear()
        assertEquals(SessionState.Expired(SessionAccount("acct-a", "Player A")), session.state())
        assertEquals(SyncCallResult.Failed("unauthorized"), session.push(pushBody))
        assertTrue("no request after expiry", api.requests.isEmpty())
        assertNull("the token is forgotten", store.read()!!.token)
    }

    @Test
    fun aRevokedTokenEndsTheSessionOnTheFirst401() {
        signIn()
        api.revoked = true
        val result = session.pull(0, 10, 1) as SyncCallResult.Failed
        assertEquals("unauthorized", result.kind)
        assertTrue(session.state() is SessionState.Expired)
        api.requests.clear()
        session.pull(0, 10, 1)
        assertTrue("a revoked token is never sent again", api.requests.isEmpty())
    }

    @Test
    fun dnsFailureAndServerDownAreOfflineAndServerAndKeepTheSession() {
        signIn()
        api.network = FakeApi.Network.DNS_FAILURE
        assertEquals("offline", (session.push(pushBody) as SyncCallResult.Failed).kind)
        api.network = FakeApi.Network.SERVER_DOWN
        assertEquals("server", (session.push(pushBody) as SyncCallResult.Failed).kind)
        assertTrue(session.state() is SessionState.SignedIn)
        api.network = FakeApi.Network.UP
        assertTrue(session.push(pushBody) is SyncCallResult.Ok)
    }

    @Test
    fun signingInAgainAfterExpiryRecovers() {
        signIn()
        now += 200 * day
        assertTrue(session.state() is SessionState.Expired)
        signIn()
        assertTrue(session.state() is SessionState.SignedIn)
        assertTrue(session.push(pushBody) is SyncCallResult.Ok)
    }

    @Test
    fun signOutRevokesAndForgetsTheToken() {
        signIn()
        session.signOut()
        assertTrue(api.revoked)
        assertNull(store.read())
        assertEquals(SessionState.SignedOut, session.state())
    }

    @Test
    fun signOutOfflineStillForgetsTheToken() {
        signIn()
        api.network = FakeApi.Network.DNS_FAILURE
        session.signOut()
        assertNull(store.read())
        assertEquals(SessionState.SignedOut, session.state())
    }

    @Test
    fun withoutAnApiOriginBackupIsUnavailableAndNothingIsSent() {
        val none = NativeSession(null, store, api, clock = { now })
        assertEquals(SessionState.Unavailable, none.state())
        assertNull(none.startSignIn())
        assertEquals(SyncCallResult.Failed("unauthorized"), none.push(pushBody))
        assertTrue(api.requests.isEmpty())
    }

    @Test
    fun theStoredSessionNeverPrintsItsToken() {
        signIn()
        assertFalse(store.read().toString().contains("pat_"))
        assertFalse(api.requests.joinToString().contains("pat_"))
    }
}
