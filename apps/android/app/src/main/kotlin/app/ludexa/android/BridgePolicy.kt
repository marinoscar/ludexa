package app.ludexa.android

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

/** The result of one web-to-native message. */
sealed interface BridgeOutcome {
    /** A message the bridge handled; [json] goes back to the page. */
    data class Reply(val json: String) : BridgeOutcome

    /**
     * A refused message. [reply] is the error sent back to the page (only for a message from
     * the trusted origin's main frame); `null` means the message is dropped without an answer.
     */
    data class Reject(val reason: String, val reply: String?) : BridgeOutcome
}

/**
 * The web-to-native message channel `ludexaNative` (SEC-01). Installed with
 * `WebViewCompat.addWebMessageListener`, whose allowed origin rules are exactly
 * [allowedOriginRules]; this policy checks the origin again (defence in depth), refuses
 * sub-frames, oversize and malformed messages, and answers only the message types it knows.
 *
 * Messages are JSON objects with a string `type` and an optional string `id` (echoed in the
 * reply). Today the one type is `{"type":"ping"}` → `{"type":"pong"}`; #14 adds the storage
 * operations. Any other key or type is refused: the bridge is narrow by construction, never a
 * general-purpose interface (no `addJavascriptInterface` anywhere in the app).
 */
object BridgePolicy {
    const val NAME: String = "ludexaNative"
    const val MAX_MESSAGE_CHARS: Int = 16 * 1024
    const val MAX_ID_CHARS: Int = 64

    /** The origin rules for `addWebMessageListener`: the app-local origin and nothing else. */
    val allowedOriginRules: Set<String> = setOf(AppOrigin.ORIGIN)

    private val json = Json { isLenient = false }
    private val allowedKeys = setOf("type", "id")

    fun handle(message: String?, sourceOrigin: String, isMainFrame: Boolean): BridgeOutcome {
        if (sourceOrigin != AppOrigin.ORIGIN) return BridgeOutcome.Reject("origin", reply = null)
        if (!isMainFrame) return BridgeOutcome.Reject("subframe", reply = null)
        if (message == null) return reject("not_text", id = null)
        if (message.length > MAX_MESSAGE_CHARS) return reject("too_large", id = null)

        val obj = try {
            json.parseToJsonElement(message) as? JsonObject
        } catch (_: Exception) {
            null
        } ?: return reject("malformed", id = null)

        val id = when (val raw = obj["id"]) {
            null -> null
            is JsonPrimitive -> if (raw.isString && raw.content.length <= MAX_ID_CHARS) raw.content else return reject("bad_id", id = null)
            else -> return reject("bad_id", id = null)
        }
        if (obj.keys.any { it !in allowedKeys }) return reject("unknown_field", id)
        val type = (obj["type"] as? JsonPrimitive)?.takeIf { it.isString }?.content ?: return reject("malformed", id)

        return when (type) {
            "ping" -> BridgeOutcome.Reply(envelope("pong", id) {})
            else -> reject("unknown_type", id)
        }
    }

    private fun reject(code: String, id: String?): BridgeOutcome.Reject =
        BridgeOutcome.Reject(code, envelope("error", id) { put("code", code) })

    private fun envelope(type: String, id: String?, body: kotlinx.serialization.json.JsonObjectBuilder.() -> Unit): String =
        buildJsonObject {
            put("type", type)
            if (id != null) put("id", id)
            body()
        }.toString()
}
