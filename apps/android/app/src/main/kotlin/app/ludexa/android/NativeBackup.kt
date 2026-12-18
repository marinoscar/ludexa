package app.ludexa.android

import android.content.Context
import android.os.Handler
import android.os.Looper
import androidx.annotation.VisibleForTesting
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledExecutorService

/**
 * The process-wide optional backup: one [NativeSession] over the encrypted store and the build's
 * API origin, one background thread, one [BridgeDispatcher]. Created on first use (the first
 * bridge message), never on the launch path.
 */
object NativeBackup {
    @Volatile
    private var instance: BridgeDispatcher? = null

    /** Tests: a session over a fake transport, store and clock. */
    @VisibleForTesting
    @Volatile
    var sessionForTests: NativeSession? = null

    /** Tests: the game pack downloads go to this fake (E04, #165). */
    @VisibleForTesting
    @Volatile
    var packDownloaderForTests: PackDownloader? = null

    fun dispatcher(context: Context): BridgeDispatcher =
        instance ?: synchronized(this) {
            instance ?: create(context).also { instance = it }
        }

    @VisibleForTesting
    fun reset() {
        synchronized(this) { instance = null }
    }

    private fun create(context: Context): BridgeDispatcher {
        val origin = ApiOrigin.parse(BuildConfig.LUDEXA_API_ORIGIN)
        val session = sessionForTests ?: NativeSession(
            origin = origin,
            store = EncryptedSessionStore(context),
            http = origin?.let(::UrlConnectionTransport) ?: HttpTransport { throw java.io.IOException("backup is not configured") },
        )
        val executor: ScheduledExecutorService = Executors.newSingleThreadScheduledExecutor { runnable ->
            Thread(runnable, "ludexa-backup").apply { isDaemon = true }
        }
        val main = Handler(Looper.getMainLooper())
        val downloader = packDownloaderForTests
            ?: origin?.let(::UrlConnectionPackDownloader)
            ?: PackDownloader { _, _, _, _ -> throw java.io.IOException("the server is not configured") }
        val packs = NativePacks(session, downloader, NativePacks.dirIn(context.filesDir))
        return BridgeDispatcher(session, executor, packs) { block -> main.post(block) }
    }
}
