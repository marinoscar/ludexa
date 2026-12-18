package app.ludexa.android

import java.io.IOException
import java.net.UnknownHostException
import java.time.Instant
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive

/**
 * A fake Ludexa API for the JVM and instrumented tests (src/sharedTest): the device
 * flow with a PAT, renewal, the two sync routes and PAT revocation, with switches for every
 * failure the app must survive. No real credential: tokens are `pat_fake-...`.
 */
class FakeApi(val origin: String = "https://api.example.test", private val clock: () -> Long) : HttpTransport {
    enum class Network { UP, DNS_FAILURE, SERVER_DOWN }

    @Volatile
    var network = Network.UP
    @Volatile
    var approved = false
    var denied = false
    @Volatile
    var revoked = false
    val requests: MutableList<HttpRequest> = java.util.Collections.synchronizedList(mutableListOf())
    var tokenExpiresAtMs = 0L
    val token = "pat_fake-0123456789abcdef"
    val tokenId = "00000000-0000-4000-8000-000000000001"
    var pushed: String? = null

    /** The server's game packs (E04, #165): what `GET /api/game-packs` lists and their files by id. */
    @Volatile
    var packsJson: String = "[]"
    val packFiles: MutableMap<String, ByteArray> = java.util.concurrent.ConcurrentHashMap()

    /** Whether [token] is the current, unrevoked, unexpired device token. */
    fun authorizes(headers: Map<String, String>): Boolean =
        headers["Authorization"] == "Bearer $token" && !revoked && tokenExpiresAtMs > clock()

    /**
     * The pack downloads, the way [UrlConnectionPackDownloader] answers: the status, and the
     * file written to `dest` only for a 200 (the same network switches as [send]).
     */
    val downloader = PackDownloader { url, headers, dest, maxBytes ->
        requests += HttpRequest("GET", url, headers)
        when (network) {
            Network.DNS_FAILURE -> throw UnknownHostException("api.example.test")
            Network.SERVER_DOWN -> return@PackDownloader 503
            Network.UP -> Unit
        }
        if (!url.startsWith("$origin/")) throw IOException("wrong origin")
        val id = Regex("^/api/game-packs/([^/]+)/download$").find(url.removePrefix(origin))?.groupValues?.get(1)
        when {
            !authorizes(headers) -> 401
            id == null -> 404
            else -> {
                val bytes = packFiles[id] ?: return@PackDownloader 404
                if (bytes.size > maxBytes) throw IOException("pack too large")
                dest.writeBytes(bytes)
                200
            }
        }
    }

    override fun send(request: HttpRequest): HttpResponse {
        requests += request
        when (network) {
            Network.DNS_FAILURE -> throw UnknownHostException("api.example.test")
            Network.SERVER_DOWN -> return HttpResponse(503, "{\"statusCode\":503}")
            Network.UP -> Unit
        }
        if (!request.url.startsWith("$origin/")) throw IOException("wrong origin")
        val path = request.url.removePrefix(origin)
        val auth = request.headers["Authorization"]
        val authed = auth == "Bearer $token" && !revoked && tokenExpiresAtMs > clock()
        return when {
            path == "/api/auth/device/code" -> ok(
                "{\"deviceCode\":\"dc-1\",\"userCode\":\"ABCD-1234\",\"verificationUri\":\"$origin/activate\"," +
                    "\"verificationUriComplete\":\"$origin/activate?code=ABCD-1234\",\"expiresIn\":900,\"interval\":5}",
            )
            path == "/api/auth/device/token" -> when {
                denied -> HttpResponse(400, "{\"error\":\"access_denied\",\"error_description\":\"denied\"}")
                !approved -> HttpResponse(400, "{\"error\":\"authorization_pending\",\"error_description\":\"wait\"}")
                else -> {
                    approved = false
                    tokenExpiresAtMs = clock() + NativeSession.DEVICE_PAT_EXPIRY_MS
                    ok(
                        "{\"accessToken\":\"$token\",\"tokenType\":\"Bearer\",\"credentialType\":\"pat\"," +
                            "\"tokenId\":\"$tokenId\",\"expiresAt\":\"${Instant.ofEpochMilli(tokenExpiresAtMs)}\"}",
                    )
                }
            }
            path == "/api/device-session/renew" -> if (!authed) {
                HttpResponse(401, "{\"statusCode\":401}")
            } else {
                tokenExpiresAtMs = clock() + NativeSession.DEVICE_PAT_EXPIRY_MS
                ok("{\"accountId\":\"acct-a\",\"displayName\":\"Player A\",\"expiresAt\":\"${Instant.ofEpochMilli(tokenExpiresAtMs)}\"}")
            }
            path == "/api/sync/push" -> if (!authed) {
                HttpResponse(401, "{\"statusCode\":401}")
            } else {
                pushed = request.body
                val ops = (Json.parseToJsonElement(request.body ?: "{}") as JsonObject)["ops"] as? kotlinx.serialization.json.JsonArray
                val acked = ops.orEmpty().mapNotNull { ((it as? JsonObject)?.get("opId") as? JsonPrimitive)?.content }
                ok("{\"acked\":${acked.joinToString(",", "[", "]") { "\"$it\"" }},\"rejected\":[],\"serverRevision\":1}")
            }
            path == "/api/game-packs" -> if (!authed) HttpResponse(401, "{\"statusCode\":401}") else ok("{\"packs\":$packsJson}")
            path.startsWith("/api/sync/pull") -> if (!authed) HttpResponse(401, "{\"statusCode\":401}") else ok("{\"records\":[],\"nextSince\":3,\"hasMore\":false,\"serverRevision\":3}")
            path == "/api/pat/$tokenId" && request.method == "DELETE" -> {
                if (authed) revoked = true
                HttpResponse(204, "")
            }
            else -> HttpResponse(404, "{}")
        }
    }

    private fun ok(data: String) = HttpResponse(200, "{\"data\":$data}")

    companion object {
        fun body(json: String): JsonObject = Json.parseToJsonElement(json) as JsonObject
        fun str(value: String) = JsonPrimitive(value)
    }
}
