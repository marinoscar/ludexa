package app.ludexa.android

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.ByteArrayInputStream

class WebAssetResponderTest {
    private val files = mapOf(
        "web/index.html" to "<!doctype html><div id=root></div>",
        "web/assets/index-abc.js" to "console.log(1)",
        "web/assets/worker.mjs" to "export {}",
        "web/assets/index-abc.css" to "body{}",
        "web/fonts/game.woff2" to "w2",
        "web/manifest.webmanifest" to "{}",
        "web/favicon.svg" to "<svg/>",
        "web/cards/ace.png" to "png",
        "web/build-info.json" to "{}",
        "web/sounds/deal.mp3" to "mp3",
    )
    private val opened = mutableListOf<String>()
    private val responder = WebAssetResponder { path ->
        opened += path
        files[path]?.let { ByteArrayInputStream(it.toByteArray()) }
    }

    private fun body(response: AssetResponse) = response.body.readBytes().toString(Charsets.UTF_8)

    @Test
    fun servesPackagedFilesWithTheirMimeTypes() {
        val expected = mapOf(
            "assets/index-abc.js" to "text/javascript",
            "assets/worker.mjs" to "text/javascript",
            "assets/index-abc.css" to "text/css",
            "fonts/game.woff2" to "font/woff2",
            "manifest.webmanifest" to "application/manifest+json",
            "favicon.svg" to "image/svg+xml",
            "cards/ace.png" to "image/png",
            "build-info.json" to "application/json",
            "sounds/deal.mp3" to "audio/mpeg",
        )
        for ((path, mime) in expected) {
            val response = responder.respond(path)
            assertEquals(path, 200, response.status)
            assertEquals(path, mime, response.mimeType)
            assertEquals(path, files.getValue("web/$path"), body(response))
            assertEquals("nosniff", response.headers["X-Content-Type-Options"])
            assertFalse(path, response.headers.containsKey("Content-Security-Policy"))
        }
        assertEquals("utf-8", responder.respond("assets/index-abc.js").encoding)
        assertNull(responder.respond("cards/ace.png").encoding)
    }

    @Test
    fun theRootAndClientRoutesServeIndexWithTheCsp() {
        for (path in listOf("", "/", "index.html", "play/solitaire", "settings/account", "library/")) {
            val response = responder.respond(path)
            assertEquals(path, 200, response.status)
            assertEquals(path, "text/html", response.mimeType)
            assertEquals(path, files.getValue("web/index.html"), body(response))
            assertEquals(path, WebAssetResponder.CONTENT_SECURITY_POLICY, response.headers["Content-Security-Policy"])
            assertEquals(path, "no-cache", response.headers["Cache-Control"])
        }
    }

    @Test
    fun theCspAllowsOnlyTheBundle() {
        val csp = WebAssetResponder.CONTENT_SECURITY_POLICY
        assertTrue(csp.contains("default-src 'self'"))
        assertTrue(csp.contains("script-src 'self' 'wasm-unsafe-eval';"))
        assertTrue(csp.contains("connect-src 'self'"))
        // The DOOM engine's player page (#170) is a frame of the APK's own origin, and nothing else.
        assertTrue(csp.contains("frame-src 'self';"))
        assertTrue(csp.contains("frame-ancestors 'self';"))
        assertTrue(csp.contains("object-src 'none'"))
        // WebAssembly from the APK only (#172): no inline script, no eval.
        val scripts = csp.substringAfter("script-src").substringBefore(";").split(' ').filter { it.isNotBlank() }
        assertEquals(listOf("'self'", "'wasm-unsafe-eval'"), scripts)
        assertFalse("no remote source", csp.contains("http"))
    }

    @Test
    fun aMissingFileIsA404NotTheApp() {
        val response = responder.respond("assets/missing-123.js")
        assertEquals(404, response.status)
        assertEquals("text/plain", response.mimeType)
    }

    @Test
    fun theApiAnswersAFastLocal503WithoutTouchingAssets() {
        for (path in listOf("api", "api/", "api/auth/me", "/api/health/live")) {
            opened.clear()
            val response = responder.respond(path)
            assertEquals(path, 503, response.status)
            assertEquals(path, "application/json", response.mimeType)
            assertEquals(path, WebAssetResponder.API_UNAVAILABLE_BODY, body(response))
            assertEquals("no-store", response.headers["Cache-Control"])
            assertTrue(path, opened.isEmpty())
        }
        // A client route that only starts with "api" is still the app.
        assertEquals("text/html", responder.respond("apiary").mimeType)
    }

    @Test
    fun pathTraversalNeverLeavesTheWebBuild() {
        for (path in listOf("../secrets.xml", "assets/../../x.js", "./index.html", "a\\b.js", "x\u0000.js")) {
            assertEquals(path, 404, responder.respond(path).status)
        }
        assertTrue(opened.none { !it.startsWith("web/") })
    }

    @Test
    fun aBuildWithoutIndexFailsLoudly() {
        val empty = WebAssetResponder { null }
        assertEquals(500, empty.respond("").status)
    }

    @Test
    fun unknownExtensionsAreOctetStream() {
        assertEquals("application/octet-stream", WebAssetResponder.mimeTypeOf("data.bin"))
        assertEquals("text/javascript", WebAssetResponder.mimeTypeOf("A.JS"))
    }

    @Test
    fun aDownloadedGamePackIsServedByItsHashOnlyAndNeverCached() {
        val sha = "b".repeat(64)
        val withPacks = WebAssetResponder(packs = { name -> if (name == "$sha.zip") ByteArrayInputStream("zip".toByteArray()) else null }) { path -> files[path]?.let { ByteArrayInputStream(it.toByteArray()) } }
        val served = withPacks.respond("/__packs/$sha.zip")
        assertEquals(200, served.status)
        assertEquals("application/zip", served.mimeType)
        assertEquals("no-store", served.headers["Cache-Control"])
        assertEquals("zip", body(served))
        assertEquals(404, withPacks.respond("/__packs/${"c".repeat(64)}.zip").status)
        assertEquals(404, withPacks.respond("/__packs/a/$sha.zip").status)
        assertEquals(404, withPacks.respond("/__packs/../$sha.zip").status)
        // Without packs (the default), the path is not found, never the SPA.
        assertEquals(404, responder.respond("/__packs/$sha.zip").status)
    }
}
