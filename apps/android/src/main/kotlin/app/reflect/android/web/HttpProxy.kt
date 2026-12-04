package app.reflect.android.web

import app.reflect.android.core.NativeCore
import app.reflect.android.core.ReflectCore
import java.io.IOException
import java.io.InputStream
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicInteger
import org.json.JSONArray
import org.json.JSONObject

private const val CONNECT_TIMEOUT_MS = 30_000
private const val READ_TIMEOUT_MS = 60_000
private const val CHUNK_BYTES = 64 * 1024
private const val MAX_REDIRECTS = 10
private val REDIRECTS = setOf(301, 302, 303, 307, 308)
private val executor = Executors.newCachedThreadPool()

internal class HttpRequest(
    val url: URL,
    val method: String,
    val headers: List<Pair<String, String>>,
    val body: ByteArray?,
)

/** Returns `url` when it is an `http` or `https` URL. */
internal fun checkScheme(url: URL): URL {
    if (url.protocol != "http" && url.protocol != "https") {
        throw IOException("Only http and https URLs are allowed: $url")
    }
    return url
}

/**
 * The request that follows a redirect response, or null when the response is no redirect. A 303,
 * and a 301 or 302 to a POST, becomes a GET with no body. `Authorization` stays only within one
 * origin.
 */
internal fun redirect(request: HttpRequest, status: Int, location: String?): HttpRequest? {
    if (status !in REDIRECTS || location == null) return null
    val url = checkScheme(URL(request.url, location))
    val toGet = status == 303 || (status in 301..302 && request.method == "POST")
    val sameOrigin = url.protocol == request.url.protocol && url.authority == request.url.authority
    return HttpRequest(
        url,
        if (toGet) "GET" else request.method,
        if (sameOrigin) request.headers
        else request.headers.filterNot { it.first.equals("Authorization", ignoreCase = true) },
        if (toGet) null else request.body,
    )
}

/** Sends the page's HTTP requests from native code, so the WebView's CORS rules do not apply. */
internal class HttpProxy {
    private class Stream(val connection: HttpURLConnection, val body: InputStream)

    private val streams = ConcurrentHashMap<Int, Stream>()
    private val nextStream = AtomicInteger(1)

    /** Takes `{ url, method, headers }`, where `headers` is the JSON text of `[name, value][]`. */
    fun start(meta: JSONObject, body: ByteArray?, reply: NativeCore.Reply) {
        val url = meta.getString("url")
        val method = meta.getString("method")
        val pairs = JSONArray(meta.getString("headers"))
        val headers =
            List(pairs.length()) { pairs.getJSONArray(it).run { getString(0) to getString(1) } }
        executor.execute {
            try {
                val payload = body?.takeIf { it.isNotEmpty() }
                open(HttpRequest(checkScheme(URL(url)), method, headers, payload), reply)
            } catch (error: IOException) {
                reply.fail("network", error.toString())
            } catch (error: IllegalArgumentException) {
                reply.fail("network", error.toString())
            }
        }
    }

    /** Answers the next chunk of the body. An empty chunk ends the body. */
    fun read(id: Int, reply: NativeCore.Reply) {
        val stream =
            streams[id] ?: return reply.onReply(NativeCore.STATUS_BYTES, null, ByteArray(0))
        executor.execute {
            try {
                val buffer = ByteArray(CHUNK_BYTES)
                val count = stream.body.read(buffer)
                if (count <= 0) close(id)
                reply.onReply(NativeCore.STATUS_BYTES, null, buffer.copyOf(count.coerceAtLeast(0)))
            } catch (error: IOException) {
                close(id)
                reply.fail("network", error.toString())
            }
        }
    }

    fun cancel(id: Int, reply: NativeCore.Reply) {
        executor.execute {
            close(id)
            reply.succeed("null")
        }
    }

    fun closeAll() {
        val ids = streams.keys.toList()
        executor.execute { ids.forEach(::close) }
    }

    private fun open(first: HttpRequest, reply: NativeCore.Reply) {
        var request = first
        var redirects = 0
        while (true) {
            val connection = connect(request)
            val status = connection.responseCode
            val next =
                if (redirects < MAX_REDIRECTS) {
                    redirect(request, status, connection.getHeaderField("Location"))
                } else {
                    null
                }
            if (next == null) {
                respond(connection, status, reply)
                return
            }
            connection.disconnect()
            request = next
            redirects += 1
        }
    }

    private fun connect(request: HttpRequest): HttpURLConnection {
        val connection = request.url.openConnection() as HttpURLConnection
        connection.instanceFollowRedirects = false
        connection.requestMethod = request.method
        connection.connectTimeout = CONNECT_TIMEOUT_MS
        connection.readTimeout = READ_TIMEOUT_MS
        for ((name, value) in request.headers) connection.addRequestProperty(name, value)
        if (request.headers.none { it.first.equals("User-Agent", ignoreCase = true) }) {
            connection.setRequestProperty("User-Agent", ReflectCore.USER_AGENT)
        }
        request.body?.let {
            connection.doOutput = true
            connection.setFixedLengthStreamingMode(it.size)
            connection.outputStream.use { output -> output.write(it) }
        }
        return connection
    }

    private fun respond(connection: HttpURLConnection, status: Int, reply: NativeCore.Reply) {
        val headers = JSONArray()
        for ((name, values) in connection.headerFields) {
            if (name == null) continue
            for (value in values) headers.put(JSONArray().put(name).put(value))
        }
        val body =
            if (status >= HttpURLConnection.HTTP_BAD_REQUEST) {
                connection.errorStream ?: ByteArray(0).inputStream()
            } else {
                connection.inputStream
            }
        val stream = nextStream.getAndIncrement()
        streams[stream] = Stream(connection, body)
        val answer =
            JSONObject()
                .put("stream", stream)
                .put("status", status)
                .put("statusText", connection.responseMessage.orEmpty())
                .put("url", connection.url.toString())
                .put("headers", headers)
        reply.succeed(answer.toString())
    }

    private fun close(id: Int) {
        streams.remove(id)?.connection?.disconnect()
    }
}
