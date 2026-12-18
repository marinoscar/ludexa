package app.ludexa.android

import java.io.File
import java.io.IOException
import java.io.InputStream
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

/**
 * Downloads one file from the API origin to [dest]; a fake in tests. Returns the HTTP status
 * (the file is written only for a 2xx). Throws [IOException] when the server is not reached.
 */
fun interface PackDownloader {
    @Throws(IOException::class)
    fun download(url: String, headers: Map<String, String>, dest: File, maxBytes: Long): Int
}

/**
 * `HttpURLConnection` to the [ApiOrigin] only, streamed to disk (a pack is far larger than an
 * API answer): no other origin, no redirects, no cache, at most `maxBytes`.
 */
class UrlConnectionPackDownloader(private val origin: ApiOrigin) : PackDownloader {
    override fun download(url: String, headers: Map<String, String>, dest: File, maxBytes: Long): Int {
        if (!url.startsWith("$origin/")) throw IOException("refused: not the API origin")
        val connection = URL(url).openConnection() as HttpURLConnection
        try {
            connection.instanceFollowRedirects = false
            connection.useCaches = false
            connection.connectTimeout = UrlConnectionTransport.TIMEOUT_MS
            connection.readTimeout = READ_TIMEOUT_MS
            connection.requestMethod = "GET"
            for ((name, value) in headers) connection.setRequestProperty(name, value)
            val status = connection.responseCode
            if (status !in 200..299) return status
            connection.inputStream.use { input -> dest.outputStream().use { output -> copyCapped(input, output, maxBytes) } }
            return status
        } finally {
            connection.disconnect()
        }
    }

    companion object {
        const val READ_TIMEOUT_MS: Int = 60_000

        fun copyCapped(input: InputStream, output: java.io.OutputStream, maxBytes: Long) {
            val buffer = ByteArray(64 * 1024)
            var total = 0L
            while (true) {
                val read = input.read(buffer)
                if (read < 0) break
                total += read
                if (total > maxBytes) throw IOException("pack too large")
                output.write(buffer, 0, read)
            }
        }
    }
}

/**
 * The server's game packs on this device (E04, #165). The WebView never reaches the network
 * (`connect-src 'self'`), so the native side lists and downloads them with the device token,
 * checks the sha256 the list gave, and keeps the file in app storage ([dir]) where
 * [WebAssetResponder] serves it on the app-local origin (`/__packs/<sha256>.zip`). The page
 * reads it once, hands it to the game (which validates and stores it, as on the web), and
 * asks for [clear]. At most one file is kept; the token never reaches the page.
 */
class NativePacks(
    private val session: NativeSession,
    private val downloader: PackDownloader,
    private val dir: File,
) {
    /** `GET /api/game-packs`: `{ packs: [...] }`, in the sync answer's terms. */
    fun list(): SyncCallResult = session.listPacks()

    /** Downloads [packId], checks it against [sha256] and makes it readable at the answer's `url`. */
    fun fetch(packId: String, sha256: String): SyncCallResult {
        if (!PACK_ID.matches(packId) || !SHA256.matches(sha256)) return SyncCallResult.Failed("invalid")
        if (!dir.isDirectory && !dir.mkdirs()) return SyncCallResult.Failed("storage")
        clear()
        val part = File(dir, "$sha256.part")
        val result = session.downloadPack(packId, part, downloader, MAX_PACK_BYTES)
        if (result !is SyncCallResult.Ok) {
            part.delete()
            return result
        }
        if (sha256Of(part) != sha256) {
            part.delete()
            return SyncCallResult.Failed("checksum")
        }
        val file = File(dir, "$sha256.zip")
        if (!part.renameTo(file)) {
            part.delete()
            return SyncCallResult.Failed("storage")
        }
        return SyncCallResult.Ok(buildJsonObject { put("url", "/$SERVE_PREFIX/$sha256.zip") })
    }

    /** Deletes every downloaded file (after the page stored the pack, or before a new download). */
    fun clear(): SyncCallResult {
        dir.listFiles()?.forEach { it.delete() }
        return SyncCallResult.Ok(buildJsonObject {})
    }

    companion object {
        /** The app-local path the page reads a downloaded pack from. */
        const val SERVE_PREFIX: String = "__packs"
        const val MAX_PACK_BYTES: Long = 512L * 1024 * 1024
        val PACK_ID = Regex("^[A-Za-z0-9_-]{1,64}$")
        val SHA256 = Regex("^[0-9a-f]{64}$")

        /** The directory the packs are kept in (app storage, never backed up or shared). */
        fun dirIn(filesDir: File): File = File(filesDir, "game-packs")

        /** Opens the downloaded pack named `<sha256>.zip` in [dir], or `null`. */
        fun open(dir: File, name: String): InputStream? {
            if (!name.endsWith(".zip") || !SHA256.matches(name.removeSuffix(".zip"))) return null
            val file = File(dir, name)
            return if (file.isFile) file.inputStream() else null
        }

        fun sha256Of(file: File): String {
            val digest = MessageDigest.getInstance("SHA-256")
            file.inputStream().use { input ->
                val buffer = ByteArray(64 * 1024)
                while (true) {
                    val read = input.read(buffer)
                    if (read < 0) break
                    digest.update(buffer, 0, read)
                }
            }
            return digest.digest().joinToString("") { "%02x".format(it) }
        }
    }
}
