package app.reflect.android.web

import android.content.Context
import android.util.Log
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import androidx.webkit.WebViewAssetLoader
import app.reflect.android.NativeCore
import java.io.FileInputStream
import java.io.FilterInputStream
import java.io.IOException
import java.io.InputStream
import java.net.HttpURLConnection
import java.util.concurrent.CountDownLatch
import org.json.JSONObject

private const val TAG = "Reflect"
internal const val APP_HOST = "android.reflect.localhost"
internal const val APP_ORIGIN = "https://$APP_HOST"
internal const val ASSET_HOST = "reflect-asset.localhost"

/** The file under `assets/web/` for a path of the app's origin: `index.html` without extension. */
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
        if (file == "index.html") {
            response.responseHeaders = mapOf("Content-Security-Policy" to contentSecurityPolicy)
        }
        return response
    }
}

/**
 * Serves graph files at `https://reflect-asset.localhost/<percent-encoded "<generation>/<path>">`,
 * with `Range` support.
 */
internal object AssetRoute {
    fun respond(request: WebResourceRequest): WebResourceResponse =
        try {
            answer(resolve(request))
        } catch (error: IOException) {
            Log.w(TAG, "The asset route failed", error)
            refuse(HttpURLConnection.HTTP_INTERNAL_ERROR, null)
        }

    /** Asks the core for the file of the request and waits for its answer. */
    private fun resolve(request: WebResourceRequest): JSONObject {
        // `Uri.getPath` decodes the percent-encoding.
        val path = request.url.path.orEmpty().removePrefix("/")
        val range =
            request.requestHeaders.entries.firstOrNull { it.key.equals("Range", true) }?.value
        val latch = CountDownLatch(1)
        var status = NativeCore.STATUS_ERROR
        lateinit var answer: ByteArray
        NativeCore.assetResolve(path, request.url.encodedQuery, range) { replyStatus, payload ->
            status = replyStatus
            answer = payload
            latch.countDown()
        }
        latch.await()
        if (status != NativeCore.STATUS_JSON) throw IOException(answer.decodeToString())
        return JSONObject(answer.decodeToString())
    }

    private fun answer(file: JSONObject): WebResourceResponse {
        if (file.getString("kind") != "file") {
            return refuse(file.getInt("status"), file.optLong("total", -1).takeIf { it >= 0 })
        }
        val total = file.getLong("total")
        val selected = file.optJSONObject("range")
        val start = selected?.getLong("start") ?: 0
        val end = selected?.getLong("end") ?: (total - 1)
        val length = end - start + 1
        val headers =
            mutableMapOf(
                "Access-Control-Allow-Origin" to APP_ORIGIN,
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

    private fun refuse(status: Int, total: Long?): WebResourceResponse {
        val headers = mutableMapOf("Access-Control-Allow-Origin" to APP_ORIGIN)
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
