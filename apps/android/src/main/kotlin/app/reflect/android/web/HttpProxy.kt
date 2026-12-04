package app.reflect.android.web

import app.reflect.android.NativeCore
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
private val executor = Executors.newCachedThreadPool()

/**
 * Sends one page's HTTP requests from native code, so the WebView's CORS rules do not apply. The
 * bridge closes it when the page goes.
 */
internal class HttpProxy {
    private class Stream(val connection: HttpURLConnection, val body: InputStream)

    private val streams = ConcurrentHashMap<Int, Stream>()
    private val nextStream = AtomicInteger(1)
    @Volatile private var closed = false

    /** Takes `{ url, method, headers }`, where `headers` is the JSON text of `[name, value][]`. */
    fun start(meta: JSONObject, body: ByteArray, reply: NativeCore.Reply) {
        val headers = JSONArray(meta.getString("headers"))
        execute(reply) {
            val url = URL(meta.getString("url"))
            require(url.protocol == "http" || url.protocol == "https") {
                "Only http and https URLs are allowed: $url"
            }
            val connection = url.openConnection() as HttpURLConnection
            connection.requestMethod = meta.getString("method")
            connection.connectTimeout = CONNECT_TIMEOUT_MS
            connection.readTimeout = READ_TIMEOUT_MS
            for (index in 0 until headers.length()) {
                val header = headers.getJSONArray(index)
                connection.addRequestProperty(header.getString(0), header.getString(1))
            }
            if (body.isNotEmpty()) {
                connection.doOutput = true
                connection.setFixedLengthStreamingMode(body.size)
                connection.outputStream.use { it.write(body) }
            }
            respond(connection, reply)
        }
    }

    /** Answers the next chunk of the body. An empty chunk ends the body. */
    fun read(id: Int, reply: NativeCore.Reply) {
        val stream = streams[id] ?: return reply.bytes(ByteArray(0))
        execute(reply, onFailure = { close(id) }) {
            val buffer = ByteArray(CHUNK_BYTES)
            val count = stream.body.read(buffer)
            if (count < 0) close(id)
            reply.bytes(buffer.copyOf(maxOf(count, 0)))
        }
    }

    fun cancel(id: Int, reply: NativeCore.Reply) =
        execute(reply) {
            close(id)
            reply.json("null")
        }

    fun close() {
        closed = true
        val ids = streams.keys.toList()
        executor.execute { ids.forEach(::close) }
    }

    private fun execute(reply: NativeCore.Reply, onFailure: () -> Unit = {}, task: () -> Unit) =
        executor.execute {
            try {
                task()
            } catch (error: IOException) {
                onFailure()
                reply.error("network", error.toString())
            } catch (error: IllegalArgumentException) {
                onFailure()
                reply.error("network", error.toString())
            }
        }

    private fun respond(connection: HttpURLConnection, reply: NativeCore.Reply) {
        val status = connection.responseCode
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
        // Register first: `close()` then either sees this stream or this line sees `closed`.
        if (closed) return close(stream)
        val answer =
            JSONObject()
                .put("stream", stream)
                .put("status", status)
                .put("statusText", connection.responseMessage.orEmpty())
                .put("headers", headers)
        reply.json(answer.toString())
    }

    private fun close(id: Int) {
        streams.remove(id)?.connection?.disconnect()
    }
}
