package app.reflect.android.web

import android.webkit.WebView
import androidx.core.net.toUri
import androidx.webkit.JavaScriptReplyProxy
import androidx.webkit.WebMessageCompat
import androidx.webkit.WebViewCompat
import app.reflect.android.NativeCore
import java.nio.ByteBuffer
import java.nio.ByteOrder
import org.json.JSONObject

internal const val MAX_FRAME_BYTES = 16 * 1024 * 1024
// Literal JSON: `org.json` is a stub in the JVM unit tests that cover `encodeReply`.
private val TOO_LARGE =
    """{"kind":"io","message":"The reply is larger than ${MAX_FRAME_BYTES shr 20} MiB."}"""
        .toByteArray()
private const val PORT = "reflectHost"

/** A call from the page. A JSON command has no `headers`, and its `body` is the arguments. */
internal class Call(val id: Int, val command: String, val headers: ByteArray, val body: ByteArray)

/** Decodes `[u32 id][u16 commandLength][command][u32 headersLength][headers JSON][body]`. */
internal fun decodeCall(frame: ByteArray): Call {
    val buffer = ByteBuffer.wrap(frame).order(ByteOrder.LITTLE_ENDIAN)
    val id = buffer.int
    val command = buffer.take(buffer.short.toUShort().toInt()).decodeToString()
    val headers = buffer.take(buffer.int)
    return Call(id, command, headers, buffer.take(buffer.remaining()))
}

private fun ByteBuffer.take(count: Int) = ByteArray(count).also { get(it) }

/** Encodes `[u32 id][u8 status][payload]`. A frame over `MAX_FRAME_BYTES` becomes an `io` error. */
internal fun encodeReply(id: Int, status: Int, payload: ByteArray): ByteArray {
    val size = Int.SIZE_BYTES + 1 + payload.size
    if (size > MAX_FRAME_BYTES) return encodeReply(id, NativeCore.STATUS_ERROR, TOO_LARGE)
    return ByteBuffer.allocate(size)
        .order(ByteOrder.LITTLE_ENDIAN)
        .putInt(id)
        .put(status.toByte())
        .put(payload)
        .array()
}

private fun ByteArray.toJson() = JSONObject(decodeToString())

private val Call.stream
    get() = body.toJson().getInt("stream")

/**
 * The `reflectHost` message port: the page's calls, their replies, and events to the page. Each new
 * main-frame document posts `document-start`, and events wait until it posts `ready`.
 */
internal class HostBridge(webView: WebView) {
    private val context = webView.context
    private var http = HttpProxy()
    private val lock = Any()
    private var page: JavaScriptReplyProxy? = null
    private val pending = ArrayDeque<String>()
    private val eventHandler: (String, String) -> Unit = ::emit

    init {
        val origins = setOf(APP_ORIGIN)
        WebViewCompat.addWebMessageListener(webView, PORT, origins) {
            _,
            message,
            _,
            isMainFrame,
            replyProxy ->
            if (isMainFrame) {
                when (message.type) {
                    WebMessageCompat.TYPE_ARRAY_BUFFER -> onCall(message.arrayBuffer, replyProxy)
                    WebMessageCompat.TYPE_STRING ->
                        when (message.data) {
                            "document-start" -> reset()
                            "ready" -> onReady(replyProxy)
                        }
                }
            }
        }
        WebViewCompat.addDocumentStartJavaScript(
            webView,
            "$PORT.postMessage('document-start')",
            origins,
        )
        NativeCore.onEvent = eventHandler
    }

    fun destroy() {
        if (NativeCore.onEvent === eventHandler) NativeCore.onEvent = null
        http.close()
    }

    /** Queues events until the new page is ready and closes the old page's HTTP streams. */
    private fun reset() {
        synchronized(lock) { page = null }
        http.close()
        http = HttpProxy()
    }

    /** Sends an event to the page, or queues it until the page is ready. */
    private fun emit(name: String, json: String) {
        val event = "$name\n$json"
        // Sending under the lock keeps the events in order.
        synchronized(lock) {
            val target = page
            if (target != null) {
                target.postMessage(event)
            } else {
                pending.addLast(event)
            }
        }
    }

    private fun onReady(target: JavaScriptReplyProxy) {
        synchronized(lock) {
            page = target
            pending.forEach(target::postMessage)
            pending.clear()
        }
    }

    private fun onCall(frame: ByteArray, target: JavaScriptReplyProxy) {
        val call = decodeCall(frame)
        // `postMessage` runs on any thread.
        val reply = NativeCore.Reply { status, payload ->
            target.postMessage(encodeReply(call.id, status, payload))
        }
        when (call.command) {
            "host.open_url" -> {
                val url = call.body.toJson().getString("url")
                if (openExternalUrl(context, url.toUri())) reply.json("null")
                else reply.error("io", "No app opens $url")
            }
            "host.http_start" -> http.start(call.headers.toJson(), call.body, reply)
            "host.http_read" -> http.read(call.stream, reply)
            "host.http_cancel" -> http.cancel(call.stream, reply)
            else -> NativeCore.dispatch(call.command, call.headers, call.body, reply)
        }
    }
}
