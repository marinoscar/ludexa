package app.ludexa.android

/**
 * The device's sign-in, as the native side keeps it. [token] is the device-flow personal access
 * token: it lives only in [SessionStore] (EncryptedSharedPreferences on a phone), never in the
 * WebView, a log or a bridge message. [token] `null` means the session ended (expired or revoked)
 * and the account is kept only so Settings can say "Sign in again" for it.
 */
data class StoredSession(
    val token: String?,
    val tokenId: String?,
    val accountId: String,
    val displayName: String?,
    val expiresAtMs: Long,
    val renewedAtMs: Long,
) {
    /** Never prints the token. */
    override fun toString(): String =
        "StoredSession(account=$accountId, signedIn=${token != null}, expiresAtMs=$expiresAtMs, renewedAtMs=$renewedAtMs)"
}

/** Where the sign-in is kept. One record at most; [clear] forgets it (sign-out). */
interface SessionStore {
    fun read(): StoredSession?
    fun write(session: StoredSession)
    fun clear()
}

/** The JVM tests' store. */
class InMemorySessionStore(private var value: StoredSession? = null) : SessionStore {
    override fun read(): StoredSession? = value
    override fun write(session: StoredSession) {
        value = session
    }
    override fun clear() {
        value = null
    }
}
