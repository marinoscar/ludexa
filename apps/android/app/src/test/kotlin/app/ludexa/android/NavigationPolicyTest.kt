package app.ludexa.android

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

// SEC-01: remote top-level navigation never loads in the game WebView.
class NavigationPolicyTest {

    @Test
    fun appLocalPagesLoadInTheWebView() {
        for (url in listOf(
            "https://appassets.androidplatform.net/",
            "https://appassets.androidplatform.net/play/solitaire?seed=1#top",
            "https://APPASSETS.androidplatform.net/settings",
            "https://appassets.androidplatform.net:443/",
        )) {
            assertEquals(url, NavigationDecision.LoadInApp, NavigationPolicy.decide(url, isMainFrame = true))
            assertEquals(url, NavigationDecision.LoadInApp, NavigationPolicy.decide(url, isMainFrame = false))
        }
    }

    @Test
    fun remoteMainFrameNavigationIsBlockedAndOpenedInTheBrowser() {
        assertEquals(
            NavigationDecision.OpenExternally("https://example.test/help"),
            NavigationPolicy.decide("https://example.test/help", isMainFrame = true),
        )
        assertEquals(
            NavigationDecision.OpenExternally("http://example.test/"),
            NavigationPolicy.decide("http://example.test/", isMainFrame = true),
        )
    }

    @Test
    fun lookalikeHostsAreRemote() {
        for (url in listOf(
            "https://appassets.androidplatform.net.example.test/",
            "https://evil-appassets.androidplatform.net/",
        )) {
            assertTrue(url, NavigationPolicy.decide(url, isMainFrame = true) is NavigationDecision.OpenExternally)
            assertFalse(url, NavigationPolicy.allowsRequest(url))
        }
    }

    @Test
    fun userInfoIsRefused() {
        val decision = NavigationPolicy.decide("https://appassets.androidplatform.net@example.test/", isMainFrame = true)
        assertTrue(decision is NavigationDecision.Refuse)
        assertFalse(NavigationPolicy.allowsRequest("https://user@appassets.androidplatform.net/"))
    }

    @Test
    fun remoteSubFramesAreRefusedWithoutOpeningAnything() {
        assertEquals(
            NavigationDecision.Refuse("remote-subframe"),
            NavigationPolicy.decide("https://example.test/ad", isMainFrame = false),
        )
    }

    @Test
    fun nonHttpsSchemesAreRefused() {
        for (url in listOf(
            "file:///android_asset/web/index.html",
            "content://com.example.provider/x",
            "javascript:alert(1)",
            "intent://scan/#Intent;scheme=zxing;end",
            "data:text/html,<p>x</p>",
            "mailto:player@example.test",
            "tel:5550100",
            "about:blank",
            "ftp://example.test/",
        )) {
            assertTrue(url, NavigationPolicy.decide(url, isMainFrame = true) is NavigationDecision.Refuse)
            assertFalse(url, NavigationPolicy.allowsRequest(url))
        }
    }

    @Test
    fun theAppHostOnAnotherSchemeOrPortIsRefused() {
        for (url in listOf("http://appassets.androidplatform.net/", "https://appassets.androidplatform.net:8443/")) {
            assertEquals(url, NavigationDecision.Refuse("app-host-not-app-origin"), NavigationPolicy.decide(url, isMainFrame = true))
            assertFalse(url, NavigationPolicy.allowsRequest(url))
        }
    }

    @Test
    fun unparseableAndRelativeUrlsAreRefused() {
        assertEquals(NavigationDecision.Refuse("unparseable"), NavigationPolicy.decide("https://exa mple.test/", isMainFrame = true))
        assertEquals(NavigationDecision.Refuse("relative"), NavigationPolicy.decide("/play", isMainFrame = true))
    }

    @Test
    fun onlyTheAppOriginIsAnsweredForSubresources() {
        assertTrue(NavigationPolicy.allowsRequest("https://appassets.androidplatform.net/assets/index.js"))
        assertFalse(NavigationPolicy.allowsRequest("https://fonts.example.test/font.woff2"))
    }

    @Test
    fun theOriginIsPermanent() {
        // Changing it loses every player's saves (IndexedDB is origin-scoped). Never edit this test.
        assertEquals("https://appassets.androidplatform.net", AppOrigin.ORIGIN)
        assertEquals("https://appassets.androidplatform.net/", AppOrigin.START_URL)
    }
}
