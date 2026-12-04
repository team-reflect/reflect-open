package app.reflect.android

import android.app.Application
import android.content.Context
import android.system.Os
import java.io.File
import java.security.KeyStore
import kotlin.concurrent.thread
import org.json.JSONObject

/** The Rust core of the process, in `libreflect_ffi.so`. */
object NativeCore {
    const val STATUS_JSON = 0
    const val STATUS_BYTES = 1
    const val STATUS_ERROR = 2

    fun interface Reply {
        /** Runs once, on any thread. */
        fun onReply(status: Int, payload: ByteArray)

        fun json(json: String) = onReply(STATUS_JSON, json.toByteArray())

        fun bytes(bytes: ByteArray) = onReply(STATUS_BYTES, bytes)

        fun error(kind: String, message: String) = onReply(STATUS_ERROR, errorJson(kind, message))
    }

    /** Receives the core's events, on a Rust thread. */
    @Volatile var onEvent: ((name: String, json: String) -> Unit)? = null

    init {
        System.loadLibrary("reflect_ffi")
    }

    /** Starts the core. Runs once per process. */
    fun start(application: Application) {
        val files = application.filesDir
        // The config directory of the Rust core (`dirs::config_dir()`).
        Os.setenv("XDG_CONFIG_HOME", File(files, "config").path, true)
        val config =
            JSONObject()
                .put("documentDir", File(files, "Documents").apply { mkdirs() }.path)
                .put("appDataDir", files.path)
                .put("userAgent", "Reflect/${BuildConfig.VERSION_NAME}")
        create(application, config.toString(), this)
        thread(name = "ca-certificates") {
            val store = KeyStore.getInstance("AndroidCAStore").apply { load(null) }
            val certificates =
                store
                    .aliases()
                    .toList()
                    .filter { it.startsWith("system:") }
                    .mapNotNull { store.getCertificate(it)?.encoded }
            addCertificates(certificates.toTypedArray())
        }
    }

    fun emit(name: String, json: String) {
        onEvent?.invoke(name, json)
    }

    @JvmStatic private external fun create(context: Context, configJson: String, host: NativeCore)

    /** Adds DER certificates to the trust store of Git over HTTPS. */
    @JvmStatic private external fun addCertificates(certificates: Array<ByteArray>)

    /** Runs one command of the core. `reply` runs on a Rust thread. */
    @JvmStatic
    external fun dispatch(command: String, headers: ByteArray, body: ByteArray, reply: Reply)

    /**
     * Resolves a `reflect-asset` request to an `AssetResolveReply` JSON. `reply` runs on a Rust
     * thread.
     */
    @JvmStatic external fun assetResolve(path: String, query: String?, range: String?, reply: Reply)
}

private fun errorJson(kind: String, message: String): ByteArray =
    JSONObject().put("kind", kind).put("message", message).toString().toByteArray()
