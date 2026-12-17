package app.ludexa.android

import java.net.URI

/**
 * The one API origin the native side may call for optional backup (#14): sign-in (the platform's
 * device authorization flow), renewal and the sync routes. Set at build time
 * (`-Pludexa.apiOrigin=https://...`, `BuildConfig.LUDEXA_API_ORIGIN`); empty means this build has
 * no backup and Settings → Account says so. Never read from the page, a server answer or a remote
 * configuration.
 *
 * Only `https://host[:port]` with no user info, path, query or fragment is accepted. Every URL the
 * native side requests is built here from a fixed path, so no other origin is reachable.
 */
class ApiOrigin private constructor(val origin: String) {

    /** `origin` + `path` (a fixed, app-defined path starting with `/api/`). */
    fun url(path: String): String {
        require(path.startsWith("/api/") && !path.contains("..") && !path.contains("://")) { "not an API path" }
        return origin + path
    }

    /** True when `url` is on this origin (the verification page the system browser opens). */
    fun owns(url: String): Boolean {
        val uri = AppOrigin.parse(url) ?: return false
        if (!uri.scheme.equals("https", ignoreCase = true) || uri.rawUserInfo != null || uri.host == null) return false
        val port = if (uri.port == -1) "" else ":${uri.port}"
        return "https://${uri.host.lowercase()}$port" == origin
    }

    override fun toString(): String = origin

    companion object {
        /** The configured origin, or `null` when [value] is empty or not an acceptable https origin. */
        fun parse(value: String?): ApiOrigin? {
            val text = value?.trim().orEmpty()
            if (text.isEmpty()) return null
            val uri = try {
                URI(text)
            } catch (_: Exception) {
                return null
            }
            if (!uri.scheme.equals("https", ignoreCase = true)) return null
            val host = uri.host?.lowercase() ?: return null
            if (uri.rawUserInfo != null || uri.rawQuery != null || uri.rawFragment != null) return null
            if (!(uri.rawPath.isNullOrEmpty() || uri.rawPath == "/")) return null
            if (host == AppOrigin.HOST) return null
            val port = when (uri.port) {
                -1, 443 -> ""
                else -> ":${uri.port}"
            }
            return ApiOrigin("https://$host$port")
        }
    }
}
