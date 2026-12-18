package app.ludexa.android

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonObjectBuilder
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.longOrNull
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonObject

/** One typed operation the web layer may ask of the native side (#14). Nothing else exists. */
sealed interface BridgeCommand {
    /** `session.state`: signed in, signed out, pending, expired, or unavailable in this build. */
    data object SessionState : BridgeCommand

    /** `session.signIn`: starts the device flow and opens the verification page in the system browser. */
    data object SignIn : BridgeCommand

    /** `session.cancelSignIn`. */
    data object CancelSignIn : BridgeCommand

    /** `session.signOut`: revokes and forgets the token (unpair); local data stays. */
    data object SignOut : BridgeCommand

    /** `sync.push` with the push request body. */
    data class Push(val body: JsonObject) : BridgeCommand

    /** `sync.pull`. */
    data class Pull(val since: Long, val limit: Int, val clientSchemaVersion: Int) : BridgeCommand

    /** `packs.list`: the server's game packs (E04, #165). */
    data object PacksList : BridgeCommand

    /** `packs.fetch`: download one pack, check its sha256, serve it on the app-local origin. */
    data class PacksFetch(val packId: String, val sha256: String) : BridgeCommand

    /** `packs.clear`: delete the downloaded file once the page stored the pack. */
    data object PacksClear : BridgeCommand
}

/** The result of one web-to-native message. */
sealed interface BridgeOutcome {
    /** A message the bridge handled; [json] goes back to the page. */
    data class Reply(val json: String) : BridgeOutcome

    /** A valid operation to run off the main thread; its answer carries [id]. */
    data class Run(val id: String, val command: BridgeCommand) : BridgeOutcome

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
 * Messages are JSON objects with a string `type`, a string `id` (echoed in the reply; required
 * for every type but `ping`) and exactly the fields their type declares:
 *
 * | type | fields | reply |
 * |---|---|---|
 * | `ping` | | `{"type":"pong"}` |
 * | `session.state`, `session.signIn`, `session.cancelSignIn`, `session.signOut` | | `{"type":"session","state":...}` ([sessionReply]) |
 * | `sync.push` | `body` (object) | `{"type":"sync","ok":...}` ([syncReply]) |
 * | `sync.pull` | `since`, `limit`, `clientSchemaVersion` (integers) | `{"type":"sync","ok":...}` |
 * | `packs.list` | | `{"type":"packs","ok":...}` ([packsReply]) |
 * | `packs.fetch` | `packId` (id), `sha256` (64 hex) | `{"type":"packs","ok":true,"data":{"url":"/__packs/<sha256>.zip"}}` |
 * | `packs.clear` | | `{"type":"packs","ok":true}` |
 *
 * Any other key or type is refused: there is no general native call, no file access and no way
 * to read the token from JavaScript (no `addJavascriptInterface` anywhere in the app).
 */
object BridgePolicy {
    const val NAME: String = "ludexaNative"

    /** A push batch of backup records fits; anything larger is refused. */
    const val MAX_MESSAGE_CHARS: Int = 512 * 1024
    const val MAX_ID_CHARS: Int = 64
    const val MAX_PULL_LIMIT: Int = 500

    /** The origin rules for `addWebMessageListener`: the app-local origin and nothing else. */
    val allowedOriginRules: Set<String> = setOf(AppOrigin.ORIGIN)

    private val json = Json { isLenient = false }

    private val fieldsOf: Map<String, Set<String>> = mapOf(
        "ping" to emptySet(),
        "session.state" to emptySet(),
        "session.signIn" to emptySet(),
        "session.cancelSignIn" to emptySet(),
        "session.signOut" to emptySet(),
        "sync.push" to setOf("body"),
        "sync.pull" to setOf("since", "limit", "clientSchemaVersion"),
        "packs.list" to emptySet(),
        "packs.fetch" to setOf("packId", "sha256"),
        "packs.clear" to emptySet(),
    )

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
            is JsonPrimitive -> if (raw.isString && raw.content.isNotEmpty() && raw.content.length <= MAX_ID_CHARS) raw.content else return reject("bad_id", id = null)
            else -> return reject("bad_id", id = null)
        }
        val type = (obj["type"] as? JsonPrimitive)?.takeIf { it.isString }?.content
        if (type == null) {
            return if (obj.keys.any { it != "type" && it != "id" }) reject("unknown_field", id) else reject("malformed", id)
        }
        val fields = fieldsOf[type]
        if (fields == null) {
            return if (obj.keys.any { it != "type" && it != "id" }) reject("unknown_field", id) else reject("unknown_type", id)
        }
        if (obj.keys.any { it != "type" && it != "id" && it !in fields }) return reject("unknown_field", id)
        if (type == "ping") return BridgeOutcome.Reply(envelope("pong", id) {})
        if (id == null) return reject("bad_id", null)

        val command: BridgeCommand = when (type) {
            "session.state" -> BridgeCommand.SessionState
            "session.signIn" -> BridgeCommand.SignIn
            "session.cancelSignIn" -> BridgeCommand.CancelSignIn
            "session.signOut" -> BridgeCommand.SignOut
            "sync.push" -> BridgeCommand.Push(obj["body"] as? JsonObject ?: return reject("bad_field", id))
            "sync.pull" -> {
                val since = obj.long("since")?.takeIf { it >= 0 } ?: return reject("bad_field", id)
                val limit = obj.long("limit")?.takeIf { it in 1..MAX_PULL_LIMIT } ?: return reject("bad_field", id)
                val version = obj.long("clientSchemaVersion")?.takeIf { it in 1..10_000 } ?: return reject("bad_field", id)
                BridgeCommand.Pull(since, limit.toInt(), version.toInt())
            }
            "packs.list" -> BridgeCommand.PacksList
            "packs.fetch" -> {
                val packId = obj.string("packId")?.takeIf { NativePacks.PACK_ID.matches(it) } ?: return reject("bad_field", id)
                val sha256 = obj.string("sha256")?.takeIf { NativePacks.SHA256.matches(it) } ?: return reject("bad_field", id)
                BridgeCommand.PacksFetch(packId, sha256)
            }
            "packs.clear" -> BridgeCommand.PacksClear
            else -> return reject("unknown_type", id)
        }
        return BridgeOutcome.Run(id, command)
    }

    /**
     * The answer to a `session.*` operation: the state, the account's id and name, never the
     * token. Signed out or pending, it also names [server], the origin the app signs in to, which
     * the sign-in screen shows (#140).
     */
    fun sessionReply(id: String, state: SessionState, server: String? = null): String = envelope("session", id) {
        when (state) {
            SessionState.Unavailable -> {
                put("available", false)
                put("state", "signed-out")
            }
            SessionState.SignedOut -> {
                put("available", true)
                put("state", "signed-out")
                server?.let { put("server", it) }
            }
            is SessionState.Pending -> {
                put("available", true)
                put("state", "pending")
                put("userCode", state.userCode)
                server?.let { put("server", it) }
            }
            is SessionState.SignedIn -> {
                put("available", true)
                put("state", "signed-in")
                account(state.account)
                put("expiresAt", java.time.Instant.ofEpochMilli(state.expiresAtMs).toString())
            }
            is SessionState.Expired -> {
                put("available", true)
                put("state", "expired")
                account(state.account)
            }
        }
    }

    /** The answer to a `sync.*` operation, in `@ludexa/cloud-sync`'s terms. */
    fun syncReply(id: String, result: SyncCallResult): String = envelope("sync", id) {
        when (result) {
            is SyncCallResult.Ok -> {
                put("ok", true)
                put("data", result.data)
            }
            is SyncCallResult.Failed -> {
                put("ok", false)
                put("kind", result.kind)
                result.status?.let { put("status", it) }
                result.code?.let { put("code", it) }
            }
        }
    }

    /** The answer to a `packs.*` operation (E04, #165), in the same terms as [syncReply]. */
    fun packsReply(id: String, result: SyncCallResult): String = envelope("packs", id) {
        when (result) {
            is SyncCallResult.Ok -> {
                put("ok", true)
                put("data", result.data)
            }
            is SyncCallResult.Failed -> {
                put("ok", false)
                put("kind", result.kind)
                result.status?.let { put("status", it) }
            }
        }
    }

    /** A sign-in that could not start (offline, server down): the page shows it quietly. */
    fun failureReply(id: String, code: String): String = envelope("error", id) { put("code", code) }

    private fun JsonObjectBuilder.account(account: SessionAccount) {
        putJsonObject("account") {
            put("accountId", account.accountId)
            put("displayName", account.displayName)
        }
    }

    private fun JsonObject.string(key: String): String? =
        (this[key] as? JsonPrimitive)?.takeIf { it.isString }?.content

    private fun JsonObject.long(key: String): Long? =
        (this[key] as? JsonPrimitive)?.takeIf { !it.isString }?.longOrNull

    private fun reject(code: String, id: String?): BridgeOutcome.Reject =
        BridgeOutcome.Reject(code, envelope("error", id) { put("code", code) })

    private fun envelope(type: String, id: String?, body: JsonObjectBuilder.() -> Unit): String =
        buildJsonObject {
            put("type", type)
            if (id != null) put("id", id)
            body()
        }.toString()
}
