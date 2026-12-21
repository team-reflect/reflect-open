package app.reflect.android

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class MainActivityTest {
    @Test
    fun comparesWebViewMajorVersion() {
        assertTrue(isSupportedWebView("145.0.7632.79"))
        assertFalse(isSupportedWebView("144.0.7559.132"))
        assertFalse(isSupportedWebView(null))
    }
}
