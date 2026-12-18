package app.ludexa.android

import java.io.File
import java.nio.file.Files
import java.security.MessageDigest
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The server's game packs on the device (E04, #165): listed and downloaded with the device token,
 * checked against the list's sha256, kept in app storage and served on the app-local origin.
 */
class NativePacksTest {
    private var now = 1_800_000_000_000L
    private val day = 24L * 60 * 60 * 1000
    private val api = FakeApi(clock = { now })
    private val store = InMemorySessionStore(StoredSession(api.token, api.tokenId, "acct-a", "Player A", now + 365 * day, now))
    private val session = NativeSession(ApiOrigin.parse(api.origin), store, api, clock = { now })
    private val dir: File = Files.createTempDirectory("packs").toFile()
    private val packs = NativePacks(session, api.downloader, dir)
    private val bytes = "a game pack's bytes".toByteArray()
    private val sha = MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { "%02x".format(it) }

    init {
        api.tokenExpiresAtMs = now + 365 * day
        api.packFiles["pack-1"] = bytes
        api.packsJson = "[{\"id\":\"pack-1\",\"typeId\":\"retro-adventure\",\"title\":\"Pack\",\"version\":1,\"sha256\":\"$sha\",\"sizeBytes\":${bytes.size}}]"
    }

    @After
    fun clean() {
        dir.deleteRecursively()
    }

    private fun data(result: SyncCallResult) = ((result as SyncCallResult.Ok).data as JsonObject)

    @Test
    fun listsThePacksWithTheDeviceToken() {
        val result = packs.list()
        val listed = data(result)["packs"].toString()
        assertTrue(listed, listed.contains("\"id\":\"pack-1\"") && listed.contains(sha))
        assertEquals("Bearer ${api.token}", api.requests.last().headers["Authorization"])
    }

    @Test
    fun downloadsChecksAndServesThePackOnTheAppOrigin() {
        val result = packs.fetch("pack-1", sha)
        assertEquals("/__packs/$sha.zip", (data(result)["url"] as JsonPrimitive).content)
        assertEquals("${api.origin}/api/game-packs/pack-1/download", api.requests.last().url)
        val served = NativePacks.open(dir, "$sha.zip")
        assertNotNull(served)
        assertTrue(served!!.use { it.readBytes() }.contentEquals(bytes))
        assertEquals(listOf("$sha.zip"), dir.list()!!.toList())
        packs.clear()
        assertNull(NativePacks.open(dir, "$sha.zip"))
        assertEquals(0, dir.list()!!.size)
    }

    @Test
    fun aFileThatDoesNotMatchTheListIsRefusedAndNotKept() {
        api.packFiles["pack-1"] = "other bytes".toByteArray()
        assertEquals(SyncCallResult.Failed("checksum"), packs.fetch("pack-1", sha))
        assertEquals(0, dir.list()!!.size)
    }

    @Test
    fun offlineOrServerDownFailsQuietlyAndKeepsNothing() {
        api.network = FakeApi.Network.DNS_FAILURE
        assertEquals(SyncCallResult.Failed("offline"), packs.fetch("pack-1", sha))
        api.network = FakeApi.Network.SERVER_DOWN
        assertEquals("server", (packs.fetch("pack-1", sha) as SyncCallResult.Failed).kind)
        assertEquals(0, dir.list()!!.size)
        // Recovery: the next attempt, back online, succeeds.
        api.network = FakeApi.Network.UP
        assertTrue(packs.fetch("pack-1", sha) is SyncCallResult.Ok)
    }

    @Test
    fun aRevokedTokenEndsTheSessionAndDownloadsNothing() {
        api.revoked = true
        assertEquals("unauthorized", (packs.fetch("pack-1", sha) as SyncCallResult.Failed).kind)
        assertNull(store.read()!!.token)
        assertEquals(0, dir.list()!!.size)
        assertEquals("unauthorized", (packs.list() as SyncCallResult.Failed).kind)
    }

    @Test
    fun aBadIdOrHashIsRefusedBeforeAnyRequest() {
        val before = api.requests.size
        assertEquals(SyncCallResult.Failed("invalid"), packs.fetch("../etc", sha))
        assertEquals(SyncCallResult.Failed("invalid"), packs.fetch("pack-1", "not-a-hash"))
        assertEquals(before, api.requests.size)
    }

    @Test
    fun onlyASha256ZipNameIsServed() {
        packs.fetch("pack-1", sha)
        assertNull(NativePacks.open(dir, "$sha.part"))
        assertNull(NativePacks.open(dir, "../$sha.zip"))
        assertNull(NativePacks.open(dir, "x.zip"))
        assertNotNull(NativePacks.open(dir, "$sha.zip"))
    }
}
