package app.reflect.android.web

import android.content.Context
import android.util.Log
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import androidx.webkit.WebViewAssetLoader
import app.reflect.android.core.ReflectCore
import java.io.FileInputStream
import java.io.FilterInputStream
import java.io.IOException
import java.io.InputStream
import java.net.HttpURLConnection
import java.util.concurrent.CountDownLatch
import org.json.JSONException
import org.json.JSONObject

private const val TAG = "Reflect"
private const val IMMUTABLE = "public, max-age=31536000, immutable"

/**
 * The file under `assets/web/` for a path of the app's origin. A path with no extension is
 * `index.html`.
 */
internal fun bundleFile(path: String): String =
    if ('.' in path.substringAfterLast('/')) path else "index.html"

/** Serves the Vite bundle in `assets/web/`. */
internal class WebBundle(context: Context) : WebViewAssetLoader.PathHandler {
    private val assets = WebViewAssetLoader.AssetsPathHandler(context)
    private val contentSecurityPolicy =
        context.assets.open("content-security-policy.txt").bufferedReader().use {
            it.readText().trim()
        }

    override fun handle(path: String): WebResourceResponse? {
        val file = bundleFile(path)
        val response = assets.handle("web/$file") ?: return null
        response.responseHeaders = buildMap {
            put("Cache-Control", if (file.startsWith("assets/")) IMMUTABLE else "no-cache")
            if (file == "index.html") put("Content-Security-Policy", contentSecurityPolicy)
        }
        return response
    }
}

/**
 * Serves graph files at `https://reflect-asset.localhost/<percent-encoded "<generation>/<path>">`,
 * with `Range` support. Every response allows the page `origin` to read it.
 */
internal class AssetRoute(private val core: ReflectCore, private val origin: String) {
    fun respond(request: WebResourceRequest): WebResourceResponse =
        try {
            if (request.method == "GET") answer(resolve(request))
            else refuse(HttpURLConnection.HTTP_BAD_METHOD, null)
        } catch (error: IOException) {
            fail(error)
        } catch (error: JSONException) {
            fail(error)
        } catch (error: InterruptedException) {
            fail(error)
        }

    /** Asks the core for the file of the request and waits for its answer. */
    private fun resolve(request: WebResourceRequest): JSONObject {
        // `Uri.getPath` decodes the percent-encoding.
        val path = request.url.path.orEmpty().removePrefix("/")
        val range =
            request.requestHeaders.entries.firstOrNull { it.key.equals("Range", true) }?.value
        val latch = CountDownLatch(1)
        var answer: ByteArray? = null
        core.assetResolve(path, request.url.encodedQuery, range) { _, json, _ ->
            answer = json
            latch.countDown()
        }
        latch.await()
        return JSONObject(answer?.decodeToString().orEmpty())
    }

    private fun answer(file: JSONObject): WebResourceResponse {
        if (file.getString("kind") != "file") {
            return refuse(file.getInt("status"), file.optLong("total", -1).takeIf { it >= 0 })
        }
        val total = file.getLong("total")
        val selected = file.optJSONObject("range")
        val start = selected?.getLong("start") ?: 0
        val end = selected?.getLong("end") ?: (total - 1)
        val length = if (total == 0L) 0 else end - start + 1
        val headers =
            mutableMapOf(
                "Access-Control-Allow-Origin" to origin,
                "Accept-Ranges" to "bytes",
                "Content-Length" to length.toString(),
            )
        if (selected != null) headers["Content-Range"] = "bytes $start-$end/$total"
        val stream = FileInputStream(file.getString("path"))
        stream.channel.position(start)
        return WebResourceResponse(
            file.getString("mime"),
            null,
            if (selected == null) HttpURLConnection.HTTP_OK else HttpURLConnection.HTTP_PARTIAL,
            if (selected == null) "OK" else "Partial Content",
            headers,
            BoundedInputStream(stream, length),
        )
    }

    private fun fail(error: Exception): WebResourceResponse {
        Log.w(TAG, "The asset route failed", error)
        return refuse(HttpURLConnection.HTTP_INTERNAL_ERROR, null)
    }

    private fun refuse(status: Int, total: Long?): WebResourceResponse {
        val headers = mutableMapOf("Access-Control-Allow-Origin" to origin)
        if (total != null) headers["Content-Range"] = "bytes */$total"
        return WebResourceResponse(
            "text/plain",
            null,
            status,
            "Refused",
            headers,
            ByteArray(0).inputStream(),
        )
    }
}

/** Reads at most `left` bytes of `input`. */
private class BoundedInputStream(input: InputStream, private var left: Long) :
    FilterInputStream(input) {
    override fun read(): Int {
        if (left <= 0) return -1
        val byte = super.read()
        if (byte >= 0) left -= 1
        return byte
    }

    override fun read(buffer: ByteArray, offset: Int, length: Int): Int {
        if (left <= 0) return -1
        val count = super.read(buffer, offset, minOf(length.toLong(), left).toInt())
        if (count > 0) left -= count
        return count
    }
}
