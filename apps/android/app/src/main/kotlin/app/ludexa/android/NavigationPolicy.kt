package app.ludexa.android

/** What the WebView does with a navigation it is asked to make. */
sealed interface NavigationDecision {
    /** An app-local page: the WebView loads it. */
    data object LoadInApp : NavigationDecision

    /** A remote http(s) page in the main frame: never loaded in the game WebView; the system browser opens it. */
    data class OpenExternally(val url: String) : NavigationDecision

    /** Anything else: refused, nothing opens. */
    data class Refuse(val reason: String) : NavigationDecision
}

/**
 * The navigation rules of the game WebView (SEC-01, VISION §3.1). Pure Kotlin, so the JVM unit
 * tests cover every branch; `LudexaWebViewClient.shouldOverrideUrlLoading` only applies it.
 *
 * - The app-local origin (`AppOrigin`) loads in the WebView, in any frame.
 * - A remote `https`/`http` page in the main frame is blocked and handed to the system
 *   browser (external links, a later OAuth sign-in), never a privileged game context.
 * - A remote page in a sub-frame is refused (no frame may open the browser either).
 * - Every other scheme (`file:`, `content:`, `javascript:`, `intent:`, `data:`, `mailto:`, ...)
 *   and the app-local host on any other scheme or port (cleartext `http`, `:8443`) are refused.
 */
object NavigationPolicy {
    fun decide(url: String, isMainFrame: Boolean): NavigationDecision {
        val uri = AppOrigin.parse(url) ?: return NavigationDecision.Refuse("unparseable")
        if (AppOrigin.isAppLocal(uri)) return NavigationDecision.LoadInApp

        val scheme = uri.scheme?.lowercase() ?: return NavigationDecision.Refuse("relative")
        if (scheme != "https" && scheme != "http") return NavigationDecision.Refuse("scheme:$scheme")

        val host = uri.host?.lowercase()
        if (host.isNullOrEmpty()) return NavigationDecision.Refuse("no-host")
        if (host == AppOrigin.HOST) return NavigationDecision.Refuse("app-host-not-app-origin")
        if (uri.rawUserInfo != null) return NavigationDecision.Refuse("user-info")
        if (!isMainFrame) return NavigationDecision.Refuse("remote-subframe")

        return NavigationDecision.OpenExternally(uri.toString())
    }

    /** Sub-resources (scripts, styles, `fetch`): only the app-local origin is answered; the rest gets a local 403. */
    fun allowsRequest(url: String): Boolean = AppOrigin.isAppLocal(url)
}
