package app.reflect.android.web

import android.util.Log
import android.webkit.WebView
import androidx.webkit.JavaScriptReplyProxy
import androidx.webkit.WebMessageCompat
import androidx.webkit.WebViewCompat
import app.reflect.android.core.NativeCore
import app.reflect.android.core.ReflectCore
import app.reflect.android.core.openExternalUrl
import java.nio.BufferUnderflowException
import java.nio.ByteBuffer
import java.nio.ByteOrder
import org.json.JSONException
import org.json.JSONObject

private const val TAG = "Reflect"
private const val PENDING_LIMIT = 1024
internal const val MAX_FRAME_BYTES = 16 * 1024 * 1024
private val TOO_LARGE =
    """{"kind":"io","message":"The reply is larger than 16 MiB."}""".toByteArray()

/** A call from the page. A JSON command has `args`; a binary command has `headers` and `body`. */
internal class Call(
    val id: Int,
    val command: String,
    val args: ByteArray?,
    val headers: ByteArray?,
    val body: ByteArray?,
)

/** Decodes `[u32 id][u16 commandLength][command][u32 headersLength][headers JSON][body]`. */
internal fun decodeCall(frame: ByteArray): Call {
    val buffer = ByteBuffer.wrap(frame).order(ByteOrder.LITTLE_ENDIAN)
    val id = buffer.int
    val command = buffer.take(buffer.short.toInt() and 0xffff).decodeToString()
    val headers = buffer.take(buffer.int)
    val body = buffer.take(buffer.remaining())
    return if (headers.isEmpty()) Call(id, command, body, null, null)
    else Call(id, command, null, headers, body)
}

private fun ByteBuffer.take(count: Int): ByteArray {
    if (count !in 0..remaining()) throw BufferUnderflowException()
    return ByteArray(count).also { get(it) }
}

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

internal fun NativeCore.Reply.succeed(json: String) =
    onReply(NativeCore.STATUS_JSON, json.toByteArray(), null)

internal fun NativeCore.Reply.fail(kind: String, message: String) {
    val error = JSONObject().put("kind", kind).put("message", message)
    onReply(NativeCore.STATUS_ERROR, error.toString().toByteArray(), null)
}

private fun ByteArray?.toJson() = JSONObject(this?.decodeToString().orEmpty())

/** The `reflectHost` message port: the page's calls, their replies, and events to the page. */
internal class Bridge(webView: WebView, origins: Set<String>, private val core: ReflectCore) {
    private val context = webView.context
    private val http = HttpProxy()
    private val lock = Any()
    private var page: JavaScriptReplyProxy? = null
    private val pending = ArrayDeque<String>()
    private val listener = ReflectCore.EventListener(::emit)

    init {
        WebViewCompat.addWebMessageListener(webView, "reflectHost", origins) {
            _,
            message,
            _,
            isMainFrame,
            replyProxy ->
            if (isMainFrame) {
                when (message.type) {
                    WebMessageCompat.TYPE_ARRAY_BUFFER -> onCall(message.arrayBuffer, replyProxy)
                    WebMessageCompat.TYPE_STRING -> if (message.data == "ready") onReady(replyProxy)
                }
            }
        }
        core.addEventListener(listener)
    }

    /** Sends an event to the page, or queues it until the page is ready. */
    fun emit(name: String, json: String) {
        val event = "$name\n$json"
        // Sending under the lock keeps the events in order.
        synchronized(lock) {
            val target = page
            if (target != null) {
                target.postMessage(event)
            } else {
                if (pending.size == PENDING_LIMIT) pending.removeFirst()
                pending.addLast(event)
            }
        }
    }

    /** Queues events until the new page is ready and closes the old page's HTTP streams. */
    fun reset() {
        synchronized(lock) { page = null }
        http.closeAll()
    }

    fun destroy() {
        core.removeEventListener(listener)
        http.closeAll()
    }

    private fun onReady(target: JavaScriptReplyProxy) {
        synchronized(lock) {
            page = target
            pending.forEach(target::postMessage)
            pending.clear()
        }
    }

    private fun onCall(frame: ByteArray, target: JavaScriptReplyProxy) {
        val call =
            try {
                decodeCall(frame)
            } catch (error: BufferUnderflowException) {
                Log.w(TAG, "Dropped a malformed call frame", error)
                return
            }
        // `postMessage` runs on any thread.
        val reply = NativeCore.Reply { status, json, bytes ->
            target.postMessage(encodeReply(call.id, status, bytes ?: json ?: ByteArray(0)))
        }
        try {
            handle(call, reply)
        } catch (error: JSONException) {
            reply.fail("parse", "${call.command}: ${error.message}")
        }
    }

    private fun handle(call: Call, reply: NativeCore.Reply) {
        when (call.command) {
            "host.log" -> {
                val args = call.args.toJson()
                val level =
                    when (args.getString("level")) {
                        "error" -> NativeCore.LOG_ERROR
                        "warn" -> NativeCore.LOG_WARN
                        else -> NativeCore.LOG_INFO
                    }
                NativeCore.log(level, args.getString("message"))
                reply.succeed("null")
            }
            "host.open_url" -> {
                val url = call.args.toJson().getString("url")
                if (openExternalUrl(context, url)) reply.succeed("null")
                else reply.fail("io", "No app opens $url")
            }
            "host.http_start" -> http.start(call.headers.toJson(), call.body, reply)
            "host.http_read" -> http.read(call.args.toJson().getInt("stream"), reply)
            "host.http_cancel" -> http.cancel(call.args.toJson().getInt("stream"), reply)
            else ->
                if (call.command.startsWith("host.") || call.command.startsWith("plugin:")) {
                    reply.fail("notFound", "The Android shell has no command ${call.command}")
                } else {
                    core.dispatch(call.command, call.args, call.headers, call.body, reply)
                }
        }
    }
}
