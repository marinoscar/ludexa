package app.ludexa.android

import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL

/** One request the native side makes to the API origin. */
class HttpRequest(
    val method: String,
    val url: String,
    val headers: Map<String, String> = emptyMap(),
    val body: String? = null,
) {
    /** Never prints a header value (the bearer token is one). */
    override fun toString(): String = "$method $url"
}

class HttpResponse(val status: Int, val body: String)

/** How [NativeSession] reaches the API; a fake in tests. Throws [IOException] when the server is not reached. */
fun interface HttpTransport {
    @Throws(IOException::class)
    fun send(request: HttpRequest): HttpResponse
}

/**
 * `HttpURLConnection` to the [ApiOrigin] only: a URL on any other origin is refused before a
 * socket opens, redirects are not followed (a redirect elsewhere is just a failed call), and
 * nothing is cached or logged. Cleartext is impossible anyway (`network_security_config.xml`).
 */
class UrlConnectionTransport(private val origin: ApiOrigin) : HttpTransport {
    override fun send(request: HttpRequest): HttpResponse {
        if (!request.url.startsWith("$origin/")) throw IOException("refused: not the API origin")
        val connection = URL(request.url).openConnection() as HttpURLConnection
        try {
            connection.instanceFollowRedirects = false
            connection.useCaches = false
            connection.connectTimeout = TIMEOUT_MS
            connection.readTimeout = TIMEOUT_MS
            connection.requestMethod = request.method
            connection.setRequestProperty("Accept", "application/json")
            for ((name, value) in request.headers) connection.setRequestProperty(name, value)
            if (request.body != null) {
                connection.doOutput = true
                connection.setRequestProperty("Content-Type", "application/json")
                connection.outputStream.use { it.write(request.body.toByteArray(Charsets.UTF_8)) }
            }
            val status = connection.responseCode
            val stream = if (status in 200..399) connection.inputStream else connection.errorStream
            val body = stream?.use { input ->
                val bytes = input.readNBytesCompat(MAX_BODY_BYTES + 1)
                if (bytes.size > MAX_BODY_BYTES) throw IOException("response too large")
                String(bytes, Charsets.UTF_8)
            } ?: ""
            return HttpResponse(status, body)
        } finally {
            connection.disconnect()
        }
    }

    private fun java.io.InputStream.readNBytesCompat(limit: Int): ByteArray {
        val out = java.io.ByteArrayOutputStream()
        val buffer = ByteArray(16 * 1024)
        while (out.size() < limit) {
            val read = read(buffer, 0, minOf(buffer.size, limit - out.size()))
            if (read < 0) break
            out.write(buffer, 0, read)
        }
        return out.toByteArray()
    }

    companion object {
        const val TIMEOUT_MS: Int = 15_000
        const val MAX_BODY_BYTES: Int = 4 * 1024 * 1024
    }
}
