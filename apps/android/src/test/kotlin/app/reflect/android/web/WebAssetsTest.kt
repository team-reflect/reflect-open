package app.reflect.android.web

import org.junit.Assert.assertEquals
import org.junit.Test

class WebAssetsTest {
    @Test
    fun mapsPathsToBundleFiles() {
        assertEquals("index.html", bundleFile(""))
        assertEquals("index.html", bundleFile("daily/2026-12-05"))
        assertEquals("assets/index-abc.js", bundleFile("assets/index-abc.js"))
    }
}
