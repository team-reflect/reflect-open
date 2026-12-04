package app.reflect.android.core

import android.content.Context

/** The JNI functions of `libreflect_ffi.so`. */
object NativeCore {
    const val STATUS_JSON = 0
    const val STATUS_BYTES = 1
    const val STATUS_ERROR = 2

    const val LOG_ERROR = 1
    const val LOG_WARN = 2
    const val LOG_INFO = 3

    fun interface Reply {
        /** Runs once, on any thread. */
        fun onReply(status: Int, json: ByteArray?, bytes: ByteArray?)
    }

    interface Callbacks {
        fun onEvent(name: String, json: String)

        /** Posts `runTask(task)` to the main thread. */
        fun onMain(task: Long)

        fun onOpenUrl(url: String): Boolean
    }

    init {
        System.loadLibrary("reflect_ffi")
    }

    /** Starts the core and returns its handle. Throws a `RuntimeException` when it fails. */
    @JvmStatic external fun start(context: Context, configJson: String, callbacks: Callbacks): Long

    /** Adds DER certificates to the trust store of Git over HTTPS. */
    @JvmStatic external fun addCertificates(certificates: Array<ByteArray>)

    @JvmStatic
    external fun dispatch(
        core: Long,
        command: String,
        args: ByteArray?,
        headers: ByteArray?,
        body: ByteArray?,
        reply: Reply,
    )

    @JvmStatic
    external fun assetResolve(
        core: Long,
        path: String,
        query: String?,
        range: String?,
        reply: Reply,
    )

    @JvmStatic external fun log(level: Int, message: String)

    @JvmStatic external fun runTask(task: Long)
}
