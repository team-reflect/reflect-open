package app.reflect.android.web

import java.io.IOException
import java.net.URL
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class HttpProxyTest {
    private val post =
        HttpRequest(
            URL("https://api.example.com/v1/upload"),
            "POST",
            listOf("Authorization" to "Bearer key", "Content-Type" to "text/plain"),
            "body".toByteArray(),
        )

    @Test
    fun ignoresResponseThatIsNoRedirect() {
        assertNull(redirect(post, 200, "/other"))
        assertNull(redirect(post, 302, null))
    }

    @Test
    fun changesPostToGetOn302() {
        val next = redirect(post, 302, "/v1/done")!!
        assertEquals(URL("https://api.example.com/v1/done"), next.url)
        assertEquals("GET", next.method)
        assertNull(next.body)
        assertEquals(post.headers, next.headers)
    }

    @Test
    fun keepsMethodAndBodyOn307() {
        val next = redirect(post, 307, "https://api.example.com/v2/upload")!!
        assertEquals("POST", next.method)
        assertEquals("body", next.body?.decodeToString())
    }

    @Test
    fun stripsAuthorizationAcrossOrigins() {
        val next = redirect(post, 307, "https://cdn.example.com/upload")!!
        assertEquals(listOf("Content-Type" to "text/plain"), next.headers)
    }

    @Test(expected = IOException::class)
    fun refusesRedirectToOtherScheme() {
        redirect(post, 302, "file:///etc/hosts")
    }
}
