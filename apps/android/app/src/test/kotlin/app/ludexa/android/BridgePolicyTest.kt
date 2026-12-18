package app.ludexa.android

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

// SEC-01: an unauthorized message is rejected.
class BridgePolicyTest {
    private val origin = "https://appassets.androidplatform.net"

    @Test
    fun pingFromTheAppOriginIsAnswered() {
        assertEquals(BridgeOutcome.Reply("{\"type\":\"pong\"}"), BridgePolicy.handle("{\"type\":\"ping\"}", origin, isMainFrame = true))
        assertEquals(
            BridgeOutcome.Reply("{\"type\":\"pong\",\"id\":\"r1\"}"),
            BridgePolicy.handle("{\"type\":\"ping\",\"id\":\"r1\"}", origin, isMainFrame = true),
        )
    }

    @Test
    fun theListenerIsRestrictedToExactlyTheAppOrigin() {
        assertEquals(setOf("https://appassets.androidplatform.net"), BridgePolicy.allowedOriginRules)
        assertEquals("ludexaNative", BridgePolicy.NAME)
    }

    @Test
    fun anotherOriginIsDroppedWithoutAnAnswer() {
        for (other in listOf(
            "https://example.test",
            "http://appassets.androidplatform.net",
            "https://appassets.androidplatform.net:8443",
            "https://appassets.androidplatform.net.example.test",
            "null",
            "",
        )) {
            val outcome = BridgePolicy.handle("{\"type\":\"ping\"}", other, isMainFrame = true)
            assertEquals(other, BridgeOutcome.Reject("origin", null), outcome)
        }
    }

    @Test
    fun aSubFrameIsDroppedWithoutAnAnswer() {
        assertEquals(BridgeOutcome.Reject("subframe", null), BridgePolicy.handle("{\"type\":\"ping\"}", origin, isMainFrame = false))
    }

    @Test
    fun anUnknownTypeIsRejected() {
        val outcome = BridgePolicy.handle("{\"type\":\"readFile\",\"id\":\"7\"}", origin, isMainFrame = true)
        assertEquals(BridgeOutcome.Reject("unknown_type", "{\"type\":\"error\",\"id\":\"7\",\"code\":\"unknown_type\"}"), outcome)
    }

    @Test
    fun malformedMessagesAreRejected() {
        for (message in listOf("ping", "[]", "\"ping\"", "{\"type\":1}", "{}", "{\"type\":\"ping\"", "{type:'ping'}")) {
            val outcome = BridgePolicy.handle(message, origin, isMainFrame = true)
            assertEquals(message, "malformed", (outcome as BridgeOutcome.Reject).reason)
        }
    }

    @Test
    fun extraFieldsAndBadIdsAreRejected() {
        assertEquals("unknown_field", (BridgePolicy.handle("{\"type\":\"ping\",\"path\":\"/\"}", origin, true) as BridgeOutcome.Reject).reason)
        assertEquals("bad_id", (BridgePolicy.handle("{\"type\":\"ping\",\"id\":5}", origin, true) as BridgeOutcome.Reject).reason)
        assertEquals("bad_id", (BridgePolicy.handle("{\"type\":\"ping\",\"id\":\"${"x".repeat(65)}\"}", origin, true) as BridgeOutcome.Reject).reason)
    }

    @Test
    fun nonTextAndOversizeMessagesAreRejected() {
        assertEquals("not_text", (BridgePolicy.handle(null, origin, true) as BridgeOutcome.Reject).reason)
        val big = "{\"type\":\"ping\",\"id\":\"" + "x".repeat(BridgePolicy.MAX_MESSAGE_CHARS) + "\"}"
        val outcome = BridgePolicy.handle(big, origin, true) as BridgeOutcome.Reject
        assertEquals("too_large", outcome.reason)
        assertNull("no echo of an oversize id", outcome.reply?.takeIf { it.contains("xxxx") })
    }

    @Test
    fun theTypedOperationsAreParsed() {
        fun run(message: String) = BridgePolicy.handle(message, origin, true) as BridgeOutcome.Run
        assertEquals(BridgeOutcome.Run("1", BridgeCommand.SessionState), run("{\"type\":\"session.state\",\"id\":\"1\"}"))
        assertEquals(BridgeCommand.SignIn, run("{\"type\":\"session.signIn\",\"id\":\"1\"}").command)
        assertEquals(BridgeCommand.CancelSignIn, run("{\"type\":\"session.cancelSignIn\",\"id\":\"1\"}").command)
        assertEquals(BridgeCommand.SignOut, run("{\"type\":\"session.signOut\",\"id\":\"1\"}").command)
        assertEquals(
            BridgeCommand.Pull(5, 200, 1),
            run("{\"type\":\"sync.pull\",\"id\":\"1\",\"since\":5,\"limit\":200,\"clientSchemaVersion\":1}").command,
        )
        val push = run("{\"type\":\"sync.push\",\"id\":\"1\",\"body\":{\"ops\":[]}}").command as BridgeCommand.Push
        assertEquals("{\"ops\":[]}", push.body.toString())
    }

    @Test
    fun anOperationNeedsAnIdAndExactlyItsFields() {
        fun reason(message: String) = (BridgePolicy.handle(message, origin, true) as BridgeOutcome.Reject).reason
        assertEquals("bad_id", reason("{\"type\":\"session.state\"}"))
        assertEquals("unknown_field", reason("{\"type\":\"session.state\",\"id\":\"1\",\"token\":true}"))
        assertEquals("unknown_field", reason("{\"type\":\"sync.push\",\"id\":\"1\",\"body\":{},\"url\":\"https://evil.example.test\"}"))
        assertEquals("bad_field", reason("{\"type\":\"sync.push\",\"id\":\"1\",\"body\":\"x\"}"))
        assertEquals("bad_field", reason("{\"type\":\"sync.pull\",\"id\":\"1\",\"since\":-1,\"limit\":1,\"clientSchemaVersion\":1}"))
        assertEquals("bad_field", reason("{\"type\":\"sync.pull\",\"id\":\"1\",\"since\":\"0\",\"limit\":1,\"clientSchemaVersion\":1}"))
        assertEquals("bad_field", reason("{\"type\":\"sync.pull\",\"id\":\"1\",\"since\":0,\"limit\":501,\"clientSchemaVersion\":1}"))
        assertEquals("bad_field", reason("{\"type\":\"sync.pull\",\"id\":\"1\",\"since\":0,\"limit\":1}"))
    }

    @Test
    fun thereIsNoGeneralNativeCallFileAccessOrTokenRead() {
        for (type in listOf("session.token", "readFile", "exec", "http", "fetch", "storage.get", "sync.request", "session.getToken")) {
            val outcome = BridgePolicy.handle("{\"type\":\"$type\",\"id\":\"1\"}", origin, true) as BridgeOutcome.Reject
            assertEquals(type, "unknown_type", outcome.reason)
        }
    }

    @Test
    fun anOperationFromAnotherOriginOrASubFrameIsDropped() {
        val signOut = "{\"type\":\"session.signOut\",\"id\":\"1\"}"
        assertEquals(BridgeOutcome.Reject("origin", null), BridgePolicy.handle(signOut, "https://evil.example.test", true))
        assertEquals(BridgeOutcome.Reject("subframe", null), BridgePolicy.handle(signOut, origin, false))
    }

    @Test
    fun sessionRepliesNameTheAccountAndNeverTheToken() {
        val signedIn = BridgePolicy.sessionReply("1", SessionState.SignedIn(SessionAccount("acct-a", "Player A"), 0L))
        assertEquals(
            "{\"type\":\"session\",\"id\":\"1\",\"available\":true,\"state\":\"signed-in\",\"account\":{\"accountId\":\"acct-a\",\"displayName\":\"Player A\"},\"expiresAt\":\"1970-01-01T00:00:00Z\"}",
            signedIn,
        )
        assertEquals(
            "{\"type\":\"session\",\"id\":\"2\",\"available\":false,\"state\":\"signed-out\"}",
            BridgePolicy.sessionReply("2", SessionState.Unavailable),
        )
        // Signed out, the reply names the server the app signs in to (#140), and only that.
        assertEquals(
            "{\"type\":\"session\",\"id\":\"4\",\"available\":true,\"state\":\"signed-out\",\"server\":\"https://api.example.test\"}",
            BridgePolicy.sessionReply("4", SessionState.SignedOut, "https://api.example.test"),
        )
        assertEquals(
            "{\"type\":\"sync\",\"id\":\"3\",\"ok\":false,\"kind\":\"deferred\",\"status\":426,\"code\":\"client_too_old\"}",
            BridgePolicy.syncReply("3", SyncCallResult.Failed("deferred", 426, "client_too_old")),
        )
    }

    @Test
    fun packOperationsAreTypedAndChecked() {
        val sha = "a".repeat(64)
        assertEquals(BridgeCommand.PacksList, (BridgePolicy.handle("{\"type\":\"packs.list\",\"id\":\"p\"}", AppOrigin.ORIGIN, true) as BridgeOutcome.Run).command)
        assertEquals(BridgeCommand.PacksClear, (BridgePolicy.handle("{\"type\":\"packs.clear\",\"id\":\"p\"}", AppOrigin.ORIGIN, true) as BridgeOutcome.Run).command)
        val fetch = BridgePolicy.handle("{\"type\":\"packs.fetch\",\"id\":\"p\",\"packId\":\"pack-1\",\"sha256\":\"$sha\"}", AppOrigin.ORIGIN, true) as BridgeOutcome.Run
        assertEquals(BridgeCommand.PacksFetch("pack-1", sha), fetch.command)
        for (bad in listOf(
            "{\"type\":\"packs.fetch\",\"id\":\"p\",\"packId\":\"../x\",\"sha256\":\"$sha\"}",
            "{\"type\":\"packs.fetch\",\"id\":\"p\",\"packId\":\"pack-1\",\"sha256\":\"ABC\"}",
            "{\"type\":\"packs.fetch\",\"id\":\"p\",\"packId\":1,\"sha256\":\"$sha\"}",
        )) {
            assertEquals(bad, "bad_field", (BridgePolicy.handle(bad, AppOrigin.ORIGIN, true) as BridgeOutcome.Reject).reason)
        }
        val extra = BridgePolicy.handle("{\"type\":\"packs.list\",\"id\":\"p\",\"url\":\"https://elsewhere\"}", AppOrigin.ORIGIN, true) as BridgeOutcome.Reject
        assertEquals("unknown_field", extra.reason)
    }

    @Test
    fun aPacksAnswerNeverCarriesMoreThanTheResult() {
        val ok = BridgePolicy.packsReply("p", SyncCallResult.Ok(kotlinx.serialization.json.buildJsonObject { put("url", kotlinx.serialization.json.JsonPrimitive("/__packs/x.zip")) }))
        assertEquals("{\"type\":\"packs\",\"id\":\"p\",\"ok\":true,\"data\":{\"url\":\"/__packs/x.zip\"}}", ok)
        assertEquals("{\"type\":\"packs\",\"id\":\"p\",\"ok\":false,\"kind\":\"checksum\"}", BridgePolicy.packsReply("p", SyncCallResult.Failed("checksum")))
    }
}
