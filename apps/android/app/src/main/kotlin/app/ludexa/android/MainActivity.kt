package app.ludexa.android

import android.content.ActivityNotFoundException
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.view.ViewGroup
import android.webkit.WebView
import android.widget.FrameLayout
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.activity.enableEdgeToEdge
import androidx.annotation.VisibleForTesting
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat

/** Asks the page to handle Back (#95, `@ludexa/game-sdk` `requestBack`); "true" when it did. */
private const val BACK_SCRIPT =
    "(function(){try{return typeof window.ludexaBack==='function'&&window.ludexaBack()===true}catch(e){return false}})()"

/**
 * The whole app: one WebView on the app-local origin, showing the bundled web app's library
 * with no server, no sign-in and no network on launch (#10, VISION §3.1).
 *
 * Lifecycle (docs/decisions/android-bundled-runtime.md, "Lifecycle"):
 * - rotation, fold and resize are `configChanges`: the WebView and the game keep running;
 * - Back asks the page first (a game closes its menu or pauses, #95), then walks the web app's
 *   history, then leaves the app;
 * - system bar, cutout and keyboard insets pad the WebView's container (edge to edge);
 * - after process death the saved history is restored and the web app reloads its state from
 *   IndexedDB, where every move is already saved;
 * - a crashed renderer recreates the activity instead of crashing the app.
 */
class MainActivity : ComponentActivity() {

    @VisibleForTesting
    lateinit var webView: WebView
        private set

    private lateinit var container: FrameLayout

    /** Set when the renderer died: the WebView is detached and must not be used again. */
    private var webViewDead = false

    private val backCallback = object : OnBackPressedCallback(false) {
        override fun handleOnBackPressed() {
            // The page first (#95): a game closes its menu, leaves full screen or pauses
            // instead of leaving. Only a Back the page did not handle moves the page back.
            if (webViewDead) return
            webView.evaluateJavascript(BACK_SCRIPT) { handled ->
                if (handled == "true" || webViewDead) return@evaluateJavascript
                if (webView.canGoBack()) webView.goBack() else isEnabled = false
            }
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)

        container = FrameLayout(this).apply { setBackgroundColor(getColor(R.color.brand_background)) }
        setContentView(container)
        ViewCompat.setOnApplyWindowInsetsListener(container) { view, insets ->
            val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
            val ime = insets.getInsets(WindowInsetsCompat.Type.ime())
            view.setPadding(bars.left, bars.top, bars.right, maxOf(bars.bottom, ime.bottom))
            WindowInsetsCompat.CONSUMED
        }

        // Remote debugging in debug builds only; a release WebView cannot be inspected.
        WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG)

        val assetLoader = WebAssetPathHandler.loader(assets, NativePacks.dirIn(filesDir))
        LudexaWebView.routeServiceWorkers(assetLoader)
        webView = WebView(this)
        LudexaWebView.configure(
            webView,
            LudexaWebViewClient(
                assetLoader = assetLoader,
                openExternally = ::openInBrowser,
                onHistoryChanged = { backCallback.isEnabled = it.canGoBack() },
                onRendererGone = { onRendererGone(it) },
            ),
            openExternally = ::openInBrowser,
        )
        container.addView(webView, ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        onBackPressedDispatcher.addCallback(this, backCallback)

        val restored = savedInstanceState?.let { webView.restoreState(it) } != null
        if (!restored) webView.loadUrl(AppOrigin.START_URL)
        backCallback.isEnabled = webView.canGoBack()
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        if (!webViewDead) webView.saveState(outState)
    }

    override fun onResume() {
        super.onResume()
        if (webViewDead) return
        webView.onResume()
        webView.resumeTimers()
    }

    override fun onPause() {
        // Backgrounded: stop timers and animations (a game's clock pauses with the app).
        if (!webViewDead) {
            webView.onPause()
            webView.pauseTimers()
        }
        super.onPause()
    }

    override fun onDestroy() {
        if (::webView.isInitialized) {
            container.removeView(webView)
            webView.destroy()
        }
        super.onDestroy()
    }

    private fun onRendererGone(view: WebView) {
        webViewDead = true
        container.removeView(view)
        recreate() // onDestroy destroys the dead WebView; the new activity starts a fresh one
    }

    /** A remote link from the page: the system browser, never this WebView. */
    private fun openInBrowser(uri: Uri) {
        val intent = Intent(Intent.ACTION_VIEW, uri).addCategory(Intent.CATEGORY_BROWSABLE)
        try {
            startActivity(intent)
        } catch (_: ActivityNotFoundException) {
            Toast.makeText(this, R.string.external_link_unavailable, Toast.LENGTH_SHORT).show()
        }
    }
}
