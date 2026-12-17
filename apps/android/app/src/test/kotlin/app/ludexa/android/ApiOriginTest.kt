package app.ludexa.android

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** Only the approved API origin is reachable (#14). */
class ApiOriginTest {
    @Test
    fun acceptsOnlyABareHttpsOrigin() {
        assertEquals("https://api.example.test", ApiOrigin.parse("https://api.example.test").toString())
        assertEquals("https://api.example.test", ApiOrigin.parse("https://API.example.test:443/").toString())
        assertEquals("https://api.example.test:8443", ApiOrigin.parse("https://api.example.test:8443").toString())
        for (bad in listOf(
            "", " ", "http://api.example.test", "https://user@api.example.test", "https://api.example.test/api",
            "https://api.example.test?x=1", "https://api.example.test#f", "ftp://api.example.test", "api.example.test",
            "https://appassets.androidplatform.net", "javascript:alert(1)",
        )) {
            assertNull(bad, ApiOrigin.parse(bad))
        }
        assertNull(ApiOrigin.parse(null))
    }

    @Test
    fun buildsOnlyApiPathsOnItsOwnOrigin() {
        val origin = ApiOrigin.parse("https://api.example.test")!!
        assertEquals("https://api.example.test/api/sync/push", origin.url("/api/sync/push"))
        for (bad in listOf("/sync", "//evil.example.test/api/x", "/api/../x", "/api/x?u=https://evil.example.test")) {
            assertTrue(bad, runCatching { origin.url(bad) }.isFailure)
        }
    }

    @Test
    fun ownsOnlyItsOwnPages() {
        val origin = ApiOrigin.parse("https://api.example.test")!!
        assertTrue(origin.owns("https://api.example.test/activate?code=X"))
        for (other in listOf("https://evil.example.test/activate", "http://api.example.test/activate", "https://api.example.test.evil.example.test/", "https://u@api.example.test/")) {
            assertFalse(other, origin.owns(other))
        }
    }

    @Test
    fun theTransportRefusesAnotherOriginBeforeConnecting() {
        val transport = UrlConnectionTransport(ApiOrigin.parse("https://api.example.test")!!)
        assertTrue(runCatching { transport.send(HttpRequest("GET", "https://evil.example.test/api/x")) }.exceptionOrNull() is java.io.IOException)
        assertTrue(runCatching { transport.send(HttpRequest("GET", "https://api.example.test.evil.example.test/api/x")) }.exceptionOrNull() is java.io.IOException)
    }

    @Test
    fun aRequestNeverPrintsItsHeaders() {
        assertEquals("GET https://api.example.test/api/x", HttpRequest("GET", "https://api.example.test/api/x", mapOf("Authorization" to "Bearer pat_secret")).toString())
    }
}
