package app.reflect.android.web

import android.content.Context
import android.content.res.AssetFileDescriptor
import android.os.ParcelFileDescriptor
import android.os.ParcelFileDescriptor.MODE_READ_ONLY
import android.util.Log
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import androidx.webkit.WebViewAssetLoader
import app.reflect.android.NativeCore
import java.io.File
import java.io.IOException
import java.net.HttpURLConnection
import java.util.concurrent.CompletableFuture
import org.json.JSONObject

private const val TAG = "Reflect"
internal const val APP_HOST = "reflect-android.localhost"
internal const val APP_ORIGIN = "https://$APP_HOST"
internal const val ASSET_HOST = "reflect-asset.localhost"

/** Serves the Vite bundle in `assets/web/`. */
internal class WebBundle(context: Context) : WebViewAssetLoader.PathHandler {
    private val assets = WebViewAssetLoader.AssetsPathHandler(context)
    private val contentSecurityPolicy =
        context.assets.open("content-security-policy.txt").bufferedReader().use {
            it.readText().trim()
        }

    override fun handle(path: String): WebResourceResponse? {
        val file = path.ifEmpty { "index.html" }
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
        val reply = CompletableFuture<Pair<Int, String>>()
        NativeCore.assetResolve(path, request.url.encodedQuery, range) { status, payload ->
            reply.complete(status to payload.decodeToString())
        }
        val (status, text) = reply.get()
        if (status != NativeCore.STATUS_JSON) throw IOException(text)
        return JSONObject(text)
    }

    private fun answer(file: JSONObject): WebResourceResponse {
        if (file.getString("kind") != "file") {
            return refuse(file.getInt("status"), file.optLong("total", -1).takeIf { it >= 0 })
        }
        val total = file.getLong("total")
        val selected = file.optJSONObject("range")
        val end = selected?.getLong("end") ?: (total - 1)
        val headers =
            mutableMapOf("Access-Control-Allow-Origin" to APP_ORIGIN, "Accept-Ranges" to "bytes")
        if (selected != null) {
            headers["Content-Range"] = "bytes ${selected.getLong("start")}-$end/$total"
        }
        val (status, reason) =
            if (selected == null) HttpURLConnection.HTTP_OK to "OK"
            else HttpURLConnection.HTTP_PARTIAL to "Partial Content"
        // WebView skips to the start of the request's `Range` itself, so the stream starts at the
        // start of the file and ends at the end of the range.
        val descriptor = ParcelFileDescriptor.open(File(file.getString("path")), MODE_READ_ONLY)
        return WebResourceResponse(
            file.getString("mime"),
            null,
            status,
            reason,
            headers,
            AssetFileDescriptor(descriptor, 0, end + 1).createInputStream(),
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
