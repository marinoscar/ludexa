package app.ludexa.android

import android.content.Context
import android.content.SharedPreferences
import androidx.core.content.edit
import androidx.security.crypto.EncryptedSharedPreferences
import androidx.security.crypto.MasterKey

/**
 * [SessionStore] in `EncryptedSharedPreferences` (`shared_prefs/ludexa_session.xml`): keys and
 * values encrypted with an AES-256 key held by the Android Keystore. The file is excluded from
 * cloud backup and device transfer (`backup_rules.xml`, `data_extraction_rules.xml`): the Keystore
 * key never leaves the phone, so a restored copy could not be read anyway, and a sign-in belongs
 * to one device. Only the native side opens it; the WebView has no file access.
 */
@Suppress("DEPRECATION") // security-crypto marks its API deprecated; it is the store #14 specifies.
class EncryptedSessionStore(context: Context) : SessionStore {
    private val prefs: SharedPreferences by lazy {
        val key = MasterKey.Builder(context.applicationContext).setKeyScheme(MasterKey.KeyScheme.AES256_GCM).build()
        EncryptedSharedPreferences.create(
            context.applicationContext,
            FILE_NAME,
            key,
            EncryptedSharedPreferences.PrefKeyEncryptionScheme.AES256_SIV,
            EncryptedSharedPreferences.PrefValueEncryptionScheme.AES256_GCM,
        )
    }

    override fun read(): StoredSession? {
        val accountId = prefs.getString(ACCOUNT, null) ?: return null
        return StoredSession(
            token = prefs.getString(TOKEN, null),
            tokenId = prefs.getString(TOKEN_ID, null),
            accountId = accountId,
            displayName = prefs.getString(NAME, null),
            expiresAtMs = prefs.getLong(EXPIRES, 0L),
            renewedAtMs = prefs.getLong(RENEWED, 0L),
        )
    }

    override fun write(session: StoredSession) {
        prefs.edit(commit = true) {
            if (session.token == null) remove(TOKEN) else putString(TOKEN, session.token)
            if (session.tokenId == null) remove(TOKEN_ID) else putString(TOKEN_ID, session.tokenId)
            putString(ACCOUNT, session.accountId)
            if (session.displayName == null) remove(NAME) else putString(NAME, session.displayName)
            putLong(EXPIRES, session.expiresAtMs)
            putLong(RENEWED, session.renewedAtMs)
        }
    }

    override fun clear() {
        prefs.edit(commit = true) { clear() }
    }

    companion object {
        /** Also named in backup_rules.xml and data_extraction_rules.xml. */
        const val FILE_NAME: String = "ludexa_session"
        private const val TOKEN = "token"
        private const val TOKEN_ID = "token_id"
        private const val ACCOUNT = "account_id"
        private const val NAME = "display_name"
        private const val EXPIRES = "expires_at"
        private const val RENEWED = "renewed_at"
    }
}
