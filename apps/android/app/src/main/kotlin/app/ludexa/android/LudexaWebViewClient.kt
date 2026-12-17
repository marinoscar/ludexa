package app.ludexa.android

import android.annotation.SuppressLint
import android.net.Uri
import android.net.http.SslError
import android.util.Log
import android.webkit.RenderProcessGoneDetail
import android.webkit.SslErrorHandler
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import androidx.core.net.toUri
import androidx.webkit.WebViewAssetLoader
import androidx.webkit.WebViewClientCompat

/**
 * The game WebView's client: every request is answered locally (the app-local origin from APK
 * assets, anything else with a local 403), every navigation goes through [NavigationPolicy].
 */
class LudexaWebViewClient(
    private val assetLoader: WebViewAssetLoader,
    private val openExternally: (Uri) -> Unit,
    private val onHistoryChanged: (WebView) -> Unit,
    private val onRendererGone: (WebView) -> Unit,
) : WebViewClientCompat() {

    override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse =
        intercept(assetLoader, request.url)

    override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean =
        when (val decision = NavigationPolicy.decide(request.url.toString(), request.isForMainFrame)) {
            NavigationDecision.LoadInApp -> false
            is NavigationDecision.OpenExternally -> {
                openExternally(decision.url.toUri())
                true
            }
            is NavigationDecision.Refuse -> {
                Log.w(TAG, "Refused a navigation (${decision.reason}).")
                true
            }
        }

    override fun doUpdateVisitedHistory(view: WebView, url: String?, isReload: Boolean) {
        onHistoryChanged(view)
    }

    // The app-local origin never presents a certificate; any TLS error is a remote page: refuse it.
    @SuppressLint("WebViewClientOnReceivedSslError")
    override fun onReceivedSslError(view: WebView, handler: SslErrorHandler, error: SslError) {
        handler.cancel()
    }

    // The renderer crashed or was killed for memory: rebuild the WebView instead of crashing the app.
    // The player's progress is in IndexedDB (saved on every move), so the reload resumes it.
    override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
        Log.w(TAG, "WebView renderer gone (crash=${detail.didCrash()}); recreating.")
        onRendererGone(view)
        return true
    }

    companion object {
        private const val TAG = "Ludexa"

        /** The one interception rule, shared with the service-worker client. */
        fun intercept(assetLoader: WebViewAssetLoader, url: Uri): WebResourceResponse {
            if (!NavigationPolicy.allowsRequest(url.toString())) return WebAssetPathHandler.blocked()
            return assetLoader.shouldInterceptRequest(url) ?: WebAssetPathHandler.blocked()
        }
    }
}
