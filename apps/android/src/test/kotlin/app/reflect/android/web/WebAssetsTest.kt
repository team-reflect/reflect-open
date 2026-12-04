package app.reflect.android.web

import app.reflect.android.isSupportedWebView
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class WebAssetsTest {
    @Test
    fun mapsPathsToBundleFiles() {
        assertEquals("index.html", bundleFile(""))
        assertEquals("index.html", bundleFile("daily/2026-12-05"))
        assertEquals("assets/index-abc.js", bundleFile("assets/index-abc.js"))
    }

    @Test
    fun comparesWebViewMajorVersion() {
        assertTrue(isSupportedWebView("145.0.7632.79"))
        assertFalse(isSupportedWebView("144.0.7559.132"))
        assertFalse(isSupportedWebView(null))
    }
}
