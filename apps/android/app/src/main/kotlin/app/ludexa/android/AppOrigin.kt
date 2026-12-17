package app.ludexa.android

import java.net.URI

/**
 * The app-local origin the bundled web app runs on: `https://appassets.androidplatform.net`,
 * the default domain of AndroidX `WebViewAssetLoader`, answered from APK assets and never
 * from the network.
 *
 * PERMANENT. The player's data (IndexedDB, local storage) is scoped to this origin by the
 * WebView: changing the scheme, host or port, or calling `WebView.setDataDirectorySuffix`,
 * would make every save invisible after an upgrade. docs/decisions/android-bundled-runtime.md.
 */
object AppOrigin {
    const val HOST: String = "appassets.androidplatform.net"
    const val ORIGIN: String = "https://$HOST"

    /** The library: the web app's `/`, served from `assets/web/index.html`. */
    const val START_URL: String = "$ORIGIN/"

    /** True only for `https://appassets.androidplatform.net[:443]/...` with no user info. */
    fun isAppLocal(url: String): Boolean {
        val uri = parse(url) ?: return false
        return isAppLocal(uri)
    }

    internal fun isAppLocal(uri: URI): Boolean =
        uri.scheme.equals("https", ignoreCase = true) &&
            uri.rawAuthority != null &&
            uri.host.equals(HOST, ignoreCase = true) &&
            (uri.port == -1 || uri.port == 443) &&
            uri.rawUserInfo == null

    internal fun parse(url: String): URI? = try {
        URI(url.trim())
    } catch (_: Exception) {
        null
    }
}
