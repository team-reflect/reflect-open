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
        fun onReply(status: Int, json: ByteArray?, bytes: ByteArray?)
    }

    /** Receives the core's events, on a Rust thread. */
    @Volatile var onEvent: (name: String, json: String) -> Unit = { _, _ -> }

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
                .put("userAgent", "Reflect/${BuildConfig.VERSION_NAME} (Android)")
        create(application, config.toString(), this)
        thread(name = "ca-certificates") {
            val store = KeyStore.getInstance("AndroidCAStore").apply { load(null) }
            val certificates =
                store.aliases().toList().mapNotNull { store.getCertificate(it)?.encoded }
            addCertificates(certificates.toTypedArray())
        }
    }

    /** Called by the core for each event. */
    fun emit(name: String, json: String) = onEvent(name, json)

    @JvmStatic
    private external fun create(context: Context, configJson: String, callbacks: NativeCore)

    /** Adds DER certificates to the trust store of Git over HTTPS. */
    @JvmStatic private external fun addCertificates(certificates: Array<ByteArray>)

    @JvmStatic
    external fun dispatch(
        command: String,
        args: ByteArray?,
        headers: ByteArray?,
        body: ByteArray?,
        reply: Reply,
    )

    @JvmStatic external fun assetResolve(path: String, query: String?, range: String?, reply: Reply)
}
