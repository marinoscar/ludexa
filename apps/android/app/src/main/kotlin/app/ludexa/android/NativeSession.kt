package app.ludexa.android

import java.io.IOException
import java.time.Instant
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.longOrNull
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonObject

/** The account a session belongs to: an id and a name, never a credential. */
data class SessionAccount(val accountId: String, val displayName: String?)

/** What the web layer may know about the sign-in (`session.state`): never the token. */
sealed interface SessionState {
    /** This build has no API origin: backup is not available. */
    data object Unavailable : SessionState

    data object SignedOut : SessionState

    /** Waiting for the player to approve the code in the system browser. */
    data class Pending(val userCode: String, val verificationUri: String) : SessionState

    data class SignedIn(val account: SessionAccount, val expiresAtMs: Long) : SessionState

    /** The session expired or was revoked: backup pauses until the player signs in again. */
    data class Expired(val account: SessionAccount) : SessionState
}

/** The outcome of one sync call, in the web transport's error kinds (`@ludexa/cloud-sync` `SyncErrorKind`). */
sealed interface SyncCallResult {
    /** The response's `data` (the API's envelope removed), as JSON. */
    data class Ok(val data: JsonElement) : SyncCallResult

    data class Failed(val kind: String, val status: Int? = null, val code: String? = null) : SyncCallResult
}

/**
 * The Android app's optional sign-in and the sync calls made with it (#14, docs/accounts.md,
 * "Android"). Pure Kotlin over [HttpTransport] and [SessionStore], so the JVM tests cover it;
 * [BridgeDispatcher] runs it off the main thread.
 *
 * - Sign-in is the platform's device authorization flow with a personal access token
 *   (`clientInfo.tokenType: "pat"`): the player approves the code in the system browser, never
 *   in the game WebView; this class polls for the token and keeps it in the [SessionStore].
 * - The token lives 365 days (`DEVICE_PAT_EXPIRY_DAYS`); when online, at most once a day,
 *   it is renewed (`POST /api/device-session/renew`) before a sync call, so regular use keeps
 *   the session alive.
 * - Expired (by the clock or a 401), the token is forgotten and the account kept: the state is
 *   [SessionState.Expired], sync answers `unauthorized` without a request, and Settings says
 *   "Sign in again". Nothing here touches the player's local data.
 * - Every URL is built from [ApiOrigin] and a fixed path; the token is sent only there.
 */
class NativeSession(
    private val origin: ApiOrigin?,
    private val store: SessionStore,
    private val http: HttpTransport,
    private val clock: () -> Long = System::currentTimeMillis,
    private val deviceName: String = "Ludexa on Android",
) {
    private class Pending(
        val deviceCode: String,
        val userCode: String,
        val verificationUri: String,
        val expiresAtMs: Long,
        var intervalMs: Long,
        var collected: Collected? = null,
    )

    private class Collected(val token: String, val tokenId: String?, val expiresAtMs: Long)

    private val json = Json { ignoreUnknownKeys = true }

    @Volatile
    private var pending: Pending? = null

    /** The poll interval the server asked for (RFC 8628), for [BridgeDispatcher]. */
    val pollIntervalMs: Long get() = pending?.intervalMs ?: DEFAULT_POLL_MS

    /** The server this app signs in to (built in, `ludexa android build --api-url`), or `null` when the build has none. */
    val server: String? get() = origin?.toString()

    @Synchronized
    fun state(): SessionState {
        if (origin == null) return SessionState.Unavailable
        val now = clock()
        pending?.let { flow ->
            if (flow.expiresAtMs > now) return SessionState.Pending(flow.userCode, flow.verificationUri)
            pending = null
        }
        val stored = store.read() ?: return SessionState.SignedOut
        val account = SessionAccount(stored.accountId, stored.displayName)
        if (stored.token == null) return SessionState.Expired(account)
        if (stored.expiresAtMs <= now) {
            end(stored)
            return SessionState.Expired(account)
        }
        return SessionState.SignedIn(account, stored.expiresAtMs)
    }

    /**
     * Starts the device authorization flow: asks the API for a code and returns
     * [SessionState.Pending] with the verification page to open in the system browser. A failure
     * (offline, server down, an unexpected answer) returns `null` and changes nothing.
     */
    @Synchronized
    fun startSignIn(): SessionState.Pending? {
        val api = origin ?: return null
        val body = buildJsonObject {
            putJsonObject("clientInfo") {
                put("tokenType", "pat")
                put("deviceName", deviceName)
                put("platform", "android")
            }
        }.toString()
        val response = try {
            http.send(HttpRequest("POST", api.url("/api/auth/device/code"), body = body))
        } catch (_: IOException) {
            return null
        }
        if (response.status != 200) return null
        val data = dataOf(response.body) ?: return null
        val deviceCode = data.string("deviceCode") ?: return null
        val userCode = data.string("userCode") ?: return null
        val verificationUri = data.string("verificationUriComplete") ?: data.string("verificationUri") ?: return null
        // The page the browser opens must be on the API's own origin (same-origin hosting).
        if (!api.owns(verificationUri)) return null
        val expiresIn = (data["expiresIn"] as? JsonPrimitive)?.longOrNull ?: 900L
        val interval = (data["interval"] as? JsonPrimitive)?.longOrNull ?: 5L
        val flow = Pending(deviceCode, userCode, verificationUri, clock() + expiresIn * 1000, maxOf(interval, 1L) * 1000)
        pending = flow
        return SessionState.Pending(flow.userCode, flow.verificationUri)
    }

    /**
     * One poll of the device flow. Returns `true` while the flow should keep polling. On approval
     * the token is collected, renewed once (which also tells whose it is) and stored.
     */
    @Synchronized
    fun pollSignIn(): Boolean {
        val api = origin ?: return false
        val flow = pending ?: return false
        if (flow.expiresAtMs <= clock()) {
            pending = null
            return false
        }
        val collected = flow.collected ?: run {
            val body = buildJsonObject { put("deviceCode", flow.deviceCode) }.toString()
            val response = try {
                http.send(HttpRequest("POST", api.url("/api/auth/device/token"), body = body))
            } catch (_: IOException) {
                return true
            }
            if (response.status != 200) {
                return when (errorOf(response.body)) {
                    "authorization_pending" -> true
                    "slow_down" -> {
                        flow.intervalMs += 5_000
                        true
                    }
                    else -> {
                        // expired_token, access_denied, invalid_grant, anything else: the flow is over.
                        pending = null
                        false
                    }
                }
            }
            val data = dataOf(response.body)
            val token = data?.string("accessToken")
            if (data == null || token == null || !token.startsWith("pat_")) {
                pending = null
                return false
            }
            val expiresAt = data.string("expiresAt")?.let { parseInstant(it) } ?: (clock() + DEVICE_PAT_EXPIRY_MS)
            Collected(token, data.string("tokenId"), expiresAt).also { flow.collected = it }
        }
        // Whose token is it: the renewal answers the account (and moves the expiry to 365 days from now).
        val renewed = try {
            http.send(HttpRequest("POST", api.url("/api/device-session/renew"), headers = bearer(collected.token)))
        } catch (_: IOException) {
            return true // keep the collected token in memory; try again on the next poll
        }
        if (renewed.status != 200) {
            pending = null
            return false
        }
        val info = dataOf(renewed.body)
        val accountId = info?.string("accountId")
        if (accountId == null) {
            pending = null
            return false
        }
        val now = clock()
        store.write(
            StoredSession(
                token = collected.token,
                tokenId = collected.tokenId,
                accountId = accountId,
                displayName = info.string("displayName"),
                expiresAtMs = info.string("expiresAt")?.let { parseInstant(it) } ?: collected.expiresAtMs,
                renewedAtMs = now,
            ),
        )
        pending = null
        return false
    }

    /** Cancels a sign-in in progress (the token, if one was already collected, is revoked best-effort). */
    @Synchronized
    fun cancelSignIn() {
        val collected = pending?.collected
        pending = null
        if (collected?.tokenId != null) revokeQuietly(collected.token, collected.tokenId)
    }

    /**
     * Signs out (or unpairs): revokes the token on the server when it can be reached, and forgets
     * the token and the account on this device. The player's games, profiles and saves (the
     * WebView's IndexedDB) are not touched.
     */
    @Synchronized
    fun signOut() {
        cancelSignIn()
        val stored = store.read()
        store.clear()
        if (stored?.token != null && stored.tokenId != null) revokeQuietly(stored.token, stored.tokenId)
    }

    /** `POST /api/sync/push` with [body] (a JSON object, forwarded as is: the server validates it). */
    fun push(body: JsonObject): SyncCallResult = call("POST", "/api/sync/push", body.toString())

    /** `GET /api/game-packs` (E04, #165): the server's packs, with the device token. */
    fun listPacks(): SyncCallResult = call("GET", "/api/game-packs", null)

    /**
     * Downloads pack [packId]'s file to [dest] with the device token (E04, #165), through
     * [downloader] (streamed; the token stays here). The same session rules as a sync call: a
     * 401 ends the session, no network is `offline`.
     */
    @Synchronized
    fun downloadPack(packId: String, dest: java.io.File, downloader: PackDownloader, maxBytes: Long): SyncCallResult {
        val api = origin ?: return SyncCallResult.Failed("unauthorized")
        val signedIn = state() as? SessionState.SignedIn ?: return SyncCallResult.Failed("unauthorized")
        renewIfDue(api)?.let { return it }
        val stored = store.read()
        val token = stored?.token ?: return SyncCallResult.Failed("unauthorized")
        if (stored.accountId != signedIn.account.accountId) return SyncCallResult.Failed("unauthorized")
        val status = try {
            downloader.download(api.url("/api/game-packs/$packId/download"), bearer(token), dest, maxBytes)
        } catch (_: IOException) {
            return SyncCallResult.Failed("offline")
        }
        if (status in 200..299) return SyncCallResult.Ok(kotlinx.serialization.json.JsonObject(emptyMap()))
        if (status == 401) end(stored)
        return SyncCallResult.Failed(kindOfStatus(status), status)
    }

    /** `GET /api/sync/pull`. */
    fun pull(since: Long, limit: Int, clientSchemaVersion: Int): SyncCallResult =
        call("GET", "/api/sync/pull?since=$since&limit=$limit&clientSchemaVersion=$clientSchemaVersion", null)

    @Synchronized
    private fun call(method: String, path: String, body: String?): SyncCallResult {
        val api = origin ?: return SyncCallResult.Failed("unauthorized")
        val signedIn = state() as? SessionState.SignedIn ?: return SyncCallResult.Failed("unauthorized")
        renewIfDue(api)?.let { return it }
        val stored = store.read()
        val token = stored?.token ?: return SyncCallResult.Failed("unauthorized")
        if (stored.accountId != signedIn.account.accountId) return SyncCallResult.Failed("unauthorized")
        val response = try {
            http.send(HttpRequest(method, api.url(path), headers = bearer(token), body = body))
        } catch (_: IOException) {
            return SyncCallResult.Failed("offline")
        }
        if (response.status in 200..299) {
            val data = dataElementOf(response.body) ?: return SyncCallResult.Failed("invalid", response.status)
            return SyncCallResult.Ok(data)
        }
        if (response.status == 401) end(stored)
        return SyncCallResult.Failed(kindOfStatus(response.status), response.status, codeOf(response.body))
    }

    /** At most once a day, when online: move the expiry to 365 days from now. A 401 ends the session. */
    private fun renewIfDue(api: ApiOrigin): SyncCallResult? {
        val stored = store.read() ?: return null
        val token = stored.token ?: return null
        val now = clock()
        if (now - stored.renewedAtMs < RENEW_EVERY_MS) return null
        val response = try {
            http.send(HttpRequest("POST", api.url("/api/device-session/renew"), headers = bearer(token)))
        } catch (_: IOException) {
            return null // offline: the sync call reports it
        }
        when (response.status) {
            200 -> {
                val info = dataOf(response.body)
                val expiresAt = info?.string("expiresAt")?.let { parseInstant(it) }
                if (info?.string("accountId") == stored.accountId && expiresAt != null) {
                    store.write(stored.copy(expiresAtMs = expiresAt, renewedAtMs = now, displayName = info.string("displayName") ?: stored.displayName))
                }
            }
            401 -> {
                end(stored)
                return SyncCallResult.Failed("unauthorized", 401)
            }
        }
        return null
    }

    /** The session is over: forget the token, keep the account (Settings: "Sign in again"). */
    private fun end(stored: StoredSession) {
        store.write(stored.copy(token = null, tokenId = null))
    }

    private fun revokeQuietly(token: String, tokenId: String) {
        val api = origin ?: return
        if (!TOKEN_ID.matches(tokenId)) return
        try {
            http.send(HttpRequest("DELETE", api.url("/api/pat/$tokenId"), headers = bearer(token)))
        } catch (_: IOException) {
            // Offline: the token is forgotten here; the player can revoke it from any browser.
        }
    }

    private fun bearer(token: String) = mapOf("Authorization" to "Bearer $token")

    private fun dataElementOf(body: String): JsonElement? = try {
        val root = json.parseToJsonElement(body)
        (root as? JsonObject)?.get("data") ?: root
    } catch (_: Exception) {
        null
    }

    private fun dataOf(body: String): JsonObject? = dataElementOf(body) as? JsonObject

    private fun rootOf(body: String): JsonObject? = try {
        json.parseToJsonElement(body) as? JsonObject
    } catch (_: Exception) {
        null
    }

    /** RFC 8628's `error` (the device token endpoint's body). */
    private fun errorOf(body: String): String? = rootOf(body)?.string("error")

    /** The API error envelope's `code` (`client_newer`, `client_too_old`, ...). */
    private fun codeOf(body: String): String? {
        val root = rootOf(body) ?: return null
        return root.string("code") ?: (root["details"] as? JsonObject)?.string("code")
            ?: ((root["error"] as? JsonObject)?.string("code"))
    }

    private fun JsonObject.string(key: String): String? = (this[key] as? JsonPrimitive)?.takeIf { it.isString }?.content

    private fun parseInstant(value: String): Long? = try {
        Instant.parse(value).toEpochMilli()
    } catch (_: Exception) {
        null
    }

    companion object {
        const val DEVICE_PAT_EXPIRY_MS: Long = 365L * 24 * 60 * 60 * 1000
        const val RENEW_EVERY_MS: Long = 24L * 60 * 60 * 1000
        const val DEFAULT_POLL_MS: Long = 5_000
        private val TOKEN_ID = Regex("^[0-9a-fA-F-]{36}$")

        /** The same mapping as `@ludexa/cloud-sync`'s `kindOfStatus`. */
        fun kindOfStatus(status: Int): String = when {
            status == 401 || status == 403 -> "unauthorized"
            status == 409 || status == 426 -> "deferred"
            status == 429 || status >= 500 -> "server"
            else -> "invalid"
        }
    }
}
