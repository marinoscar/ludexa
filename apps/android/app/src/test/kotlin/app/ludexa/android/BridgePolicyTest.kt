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
}
