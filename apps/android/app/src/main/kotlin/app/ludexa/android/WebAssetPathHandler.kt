package app.ludexa.android

import android.content.res.AssetManager
import android.webkit.WebResourceResponse
import androidx.webkit.WebViewAssetLoader
import java.io.ByteArrayInputStream
import java.io.IOException

/** `WebViewAssetLoader.PathHandler` for `/`: [WebAssetResponder] over the APK's `assets/`. */
class WebAssetPathHandler(assets: AssetManager) : WebViewAssetLoader.PathHandler {
    private val responder = WebAssetResponder { path ->
        try {
            assets.open(path, AssetManager.ACCESS_STREAMING)
        } catch (_: IOException) {
            null
        }
    }

    override fun handle(path: String): WebResourceResponse = responder.respond(path).toWebResourceResponse()

    companion object {
        /** The app-local origin's loader: `https://appassets.androidplatform.net/` → [WebAssetPathHandler]. */
        fun loader(assets: AssetManager): WebViewAssetLoader =
            WebViewAssetLoader.Builder()
                .setDomain(AppOrigin.HOST)
                .setHttpAllowed(false)
                .addPathHandler("/", WebAssetPathHandler(assets))
                .build()

        /** The local answer to a request for anything that is not the app-local origin. */
        fun blocked(): WebResourceResponse =
            WebResourceResponse("text/plain", "utf-8", 403, "Forbidden", mapOf("Cache-Control" to "no-store"), ByteArrayInputStream(ByteArray(0)))
    }
}

fun AssetResponse.toWebResourceResponse(): WebResourceResponse =
    WebResourceResponse(mimeType, encoding, status, reason, headers, body)
