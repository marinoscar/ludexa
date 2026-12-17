package app.ludexa.android

import android.annotation.SuppressLint
import android.net.Uri
import android.util.Log
import android.webkit.WebSettings
import android.webkit.WebView
import androidx.core.net.toUri
import androidx.webkit.ServiceWorkerClientCompat
import androidx.webkit.ServiceWorkerControllerCompat
import androidx.webkit.WebMessageCompat
import androidx.webkit.WebSettingsCompat
import androidx.webkit.WebViewAssetLoader
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature

/**
 * The game WebView's configuration (SEC-01). Every setting is reviewed in
 * docs/decisions/android-bundled-runtime.md, "Security review".
 */
object LudexaWebView {
    private const val TAG = "Ludexa"

    @SuppressLint("SetJavaScriptEnabled")
    fun configure(webView: WebView, client: LudexaWebViewClient, openExternally: (Uri) -> Unit) {
        webView.settings.apply {
            javaScriptEnabled = true // the web app is JavaScript; it runs only from APK assets
            domStorageEnabled = true // local storage; IndexedDB is always on
            allowFileAccess = false
            allowContentAccess = false
            @Suppress("DEPRECATION")
            allowFileAccessFromFileURLs = false
            @Suppress("DEPRECATION")
            allowUniversalAccessFromFileURLs = false
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            setGeolocationEnabled(false)
            setSupportMultipleWindows(false) // window.open navigates this WebView, through NavigationPolicy
            javaScriptCanOpenWindowsAutomatically = false
            mediaPlaybackRequiresUserGesture = true
            builtInZoomControls = false
            displayZoomControls = false
            setSupportZoom(false)
            // Safe Browsing stays at the platform default (on).
        }
        if (WebViewFeature.isFeatureSupported(WebViewFeature.ALGORITHMIC_DARKENING)) {
            // The web app draws its own light and dark themes.
            WebSettingsCompat.setAlgorithmicDarkeningAllowed(webView.settings, false)
        }
        webView.webViewClient = client
        webView.webChromeClient = LudexaChromeClient()
        installBridge(webView, openExternally)
    }

    /**
     * The `ludexaNative` channel, only for the app-local origin's main frame ([BridgePolicy]).
     * On a WebView too old for `addWebMessageListener` the channel is simply absent; the web
     * app must not depend on it for play (IndexedDB is the store, VISION §2.4), and backup is
     * then unavailable. Typed operations (sign-in, sync) run on [NativeBackup]'s background
     * thread; their answers come back on the main thread. A message is never logged.
     */
    // Lint cannot see the feature check through the early return; the listener and its
    // reply proxy exist only when WEB_MESSAGE_LISTENER is supported.
    @SuppressLint("RequiresFeature")
    private fun installBridge(webView: WebView, openExternally: (Uri) -> Unit) {
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
            Log.i(TAG, "WebMessageListener unsupported; ${BridgePolicy.NAME} not installed.")
            return
        }
        WebViewCompat.addWebMessageListener(webView, BridgePolicy.NAME, BridgePolicy.allowedOriginRules) { _, message, sourceOrigin, isMainFrame, replyProxy ->
            val text = if (message.type == WebMessageCompat.TYPE_STRING) message.data else null
            when (val outcome = BridgePolicy.handle(text, sourceOrigin.toString(), isMainFrame)) {
                is BridgeOutcome.Reply -> replyProxy.postMessage(outcome.json)
                is BridgeOutcome.Run ->
                    NativeBackup.dispatcher(webView.context).dispatch(outcome, openBrowser = { url -> openExternally(url.toUri()) }) { json ->
                        // The page may have gone (navigation, renderer death): the answer is then dropped.
                        try {
                            replyProxy.postMessage(json)
                        } catch (_: Exception) {
                            Log.i(TAG, "A ${BridgePolicy.NAME} answer was dropped: the page is gone.")
                        }
                    }
                is BridgeOutcome.Reject -> {
                    Log.w(TAG, "Rejected a ${BridgePolicy.NAME} message (${outcome.reason}).")
                    outcome.reply?.let(replyProxy::postMessage)
                }
            }
        }
    }

    /**
     * A service worker the web app registers (the PWA's `/sw.js`) fetches through the same local
     * rules as the page: app-local from assets, anything else a local 403. Android never needs
     * the worker to start (VISION §3.2); this only keeps it from reaching the network.
     */
    fun routeServiceWorkers(assetLoader: WebViewAssetLoader) {
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.SERVICE_WORKER_BASIC_USAGE) ||
            !WebViewFeature.isFeatureSupported(WebViewFeature.SERVICE_WORKER_SHOULD_INTERCEPT_REQUEST)
        ) {
            return
        }
        val controller = ServiceWorkerControllerCompat.getInstance()
        if (WebViewFeature.isFeatureSupported(WebViewFeature.SERVICE_WORKER_FILE_ACCESS)) {
            controller.serviceWorkerWebSettings.allowFileAccess = false
        }
        if (WebViewFeature.isFeatureSupported(WebViewFeature.SERVICE_WORKER_CONTENT_ACCESS)) {
            controller.serviceWorkerWebSettings.allowContentAccess = false
        }
        controller.setServiceWorkerClient(
            object : ServiceWorkerClientCompat() {
                override fun shouldInterceptRequest(request: android.webkit.WebResourceRequest) =
                    LudexaWebViewClient.intercept(assetLoader, request.url)
            },
        )
    }
}
