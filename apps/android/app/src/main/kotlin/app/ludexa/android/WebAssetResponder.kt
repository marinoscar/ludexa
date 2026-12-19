package app.ludexa.android

import java.io.ByteArrayInputStream
import java.io.InputStream

/** Reads one packaged file by its asset path (`web/index.html`); `null` when it does not exist. */
fun interface AssetSource {
    fun open(assetPath: String): InputStream?
}

/** One answer of the app-local origin, independent of the Android `WebResourceResponse` it becomes. */
class AssetResponse(
    val status: Int,
    val reason: String,
    val mimeType: String,
    val encoding: String?,
    val headers: Map<String, String>,
    val body: InputStream,
)

/**
 * Answers every request to the app-local origin from the packaged web build (`assets/web/`),
 * with no network (VISION §3.1). Pure Kotlin over [AssetSource], so the JVM tests cover it;
 * `WebAssetPathHandler` adapts it to `WebViewAssetLoader`.
 *
 * - `/` and every extension-less path (a client route such as `/play/solitaire`) serve
 *   `index.html`: the controlled SPA fallback, so cold starts, refreshes and restored history
 *   entries work. `index.html` carries the restrictive [CONTENT_SECURITY_POLICY].
 * - A path with an extension serves that file with its MIME type, or a 404. No directory
 *   listing, no `..`, nothing outside `assets/web/`.
 * - `/api` and `/api/...` answer at once with a local `503` JSON: the bundled app has no
 *   server, and the EAB client code that calls it must fail fast, never hang.
 */
class WebAssetResponder(
    /** A downloaded game pack by file name (`<sha256>.zip`, E04 #165), or `null`. */
    private val packs: (String) -> InputStream? = { null },
    private val source: AssetSource,
) {

    fun respond(requestPath: String): AssetResponse {
        val path = requestPath.trimStart('/')
        val segments = path.split('/')
        if (segments.any { it == ".." || it == "." } || path.contains('\\') || path.contains('\u0000')) {
            return notFound()
        }
        if (segments.first() == "api") return apiUnavailable()
        if (segments.first() == NativePacks.SERVE_PREFIX) {
            val stream = if (segments.size == 2) packs(segments[1]) else null
            return stream?.let { AssetResponse(200, "OK", "application/zip", null, commonHeaders() + mapOf("Cache-Control" to "no-store"), it) } ?: notFound()
        }

        val last = segments.last()
        if (path.isEmpty() || !last.contains('.')) return index()
        if (path == INDEX) return index()

        val stream = source.open("$ASSET_ROOT/$path") ?: return notFound()
        val mime = mimeTypeOf(last)
        return AssetResponse(200, "OK", mime, encodingOf(mime), commonHeaders(), stream)
    }

    private fun index(): AssetResponse {
        val stream = source.open("$ASSET_ROOT/$INDEX")
            ?: return AssetResponse(500, "Internal Error", "text/plain", "utf-8", commonHeaders(), text("The web build is missing from this APK."))
        val headers = commonHeaders() + mapOf(
            "Content-Security-Policy" to CONTENT_SECURITY_POLICY,
            "Cache-Control" to "no-cache",
        )
        return AssetResponse(200, "OK", "text/html", "utf-8", headers, stream)
    }

    private fun notFound(): AssetResponse =
        AssetResponse(404, "Not Found", "text/plain", "utf-8", commonHeaders(), text("Not found"))

    private fun apiUnavailable(): AssetResponse =
        AssetResponse(
            503,
            "Service Unavailable",
            "application/json",
            "utf-8",
            commonHeaders() + mapOf("Cache-Control" to "no-store"),
            text(API_UNAVAILABLE_BODY),
        )

    private fun commonHeaders(): Map<String, String> = mapOf(
        "X-Content-Type-Options" to "nosniff",
        "Referrer-Policy" to "no-referrer",
    )

    private fun text(value: String): InputStream = ByteArrayInputStream(value.toByteArray(Charsets.UTF_8))

    companion object {
        const val ASSET_ROOT: String = "web"
        const val INDEX: String = "index.html"

        /**
         * The bundled origin's CSP: everything from the APK, nothing from anywhere else.
         * `style-src 'unsafe-inline'` because MUI's emotion injects `<style>` elements;
         * scripts stay `'self'` only. `'wasm-unsafe-eval'` lets the page compile WebAssembly from
         * the APK (DOS Games' DOSBox, #172); it does not allow `eval` or inline script.
         * `connect-src` gains the approved sync origin with #sync.
         */
        const val CONTENT_SECURITY_POLICY: String =
            "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; " +
                "img-src 'self' data: blob:; font-src 'self'; media-src 'self' blob:; connect-src 'self'; " +
                "worker-src 'self'; manifest-src 'self'; frame-src 'self'; frame-ancestors 'self'; " +
                "object-src 'none'; base-uri 'self'; form-action 'self'"

        const val API_UNAVAILABLE_BODY: String =
            "{\"statusCode\":503,\"code\":\"OFFLINE_RUNTIME\",\"message\":\"The bundled app has no server.\"}"

        private val MIME_TYPES: Map<String, String> = mapOf(
            "html" to "text/html",
            "htm" to "text/html",
            "js" to "text/javascript",
            "mjs" to "text/javascript",
            "css" to "text/css",
            "json" to "application/json",
            "map" to "application/json",
            "webmanifest" to "application/manifest+json",
            "svg" to "image/svg+xml",
            "png" to "image/png",
            "jpg" to "image/jpeg",
            "jpeg" to "image/jpeg",
            "gif" to "image/gif",
            "webp" to "image/webp",
            "avif" to "image/avif",
            "ico" to "image/x-icon",
            "woff2" to "font/woff2",
            "woff" to "font/woff",
            "ttf" to "font/ttf",
            "otf" to "font/otf",
            "wasm" to "application/wasm",
            "mp3" to "audio/mpeg",
            "ogg" to "audio/ogg",
            "oga" to "audio/ogg",
            "wav" to "audio/wav",
            "m4a" to "audio/mp4",
            "txt" to "text/plain",
            "xml" to "application/xml",
        )

        fun mimeTypeOf(fileName: String): String =
            MIME_TYPES[fileName.substringAfterLast('.', "").lowercase()] ?: "application/octet-stream"

        private fun encodingOf(mime: String): String? =
            if (mime.startsWith("text/") || mime == "application/json" || mime == "application/manifest+json" ||
                mime == "image/svg+xml" || mime == "application/xml"
            ) {
                "utf-8"
            } else {
                null
            }
    }
}
