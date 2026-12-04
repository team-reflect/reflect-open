package app.reflect.android.core

import android.app.Application
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.os.Handler
import android.os.Looper
import androidx.core.net.toUri
import app.reflect.android.BuildConfig
import java.io.File
import java.security.KeyStore
import java.util.concurrent.CopyOnWriteArrayList
import kotlin.concurrent.thread
import org.json.JSONObject

private val EXTERNAL_SCHEMES = setOf("http", "https", "mailto")

/** Opens an `http`, `https`, or `mailto` URL in another app. Returns whether an app opened it. */
internal fun openExternalUrl(context: Context, url: String): Boolean {
    val uri = url.toUri().normalizeScheme()
    if (uri.scheme !in EXTERNAL_SCHEMES) return false
    return try {
        context.startActivity(
            Intent(Intent.ACTION_VIEW, uri).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
        )
        true
    } catch (_: ActivityNotFoundException) {
        false
    }
}

/** The Rust core of the process. It starts once and lives as long as the process. */
class ReflectCore private constructor(private val application: Application) : NativeCore.Callbacks {
    fun interface EventListener {
        fun onEvent(name: String, json: String)
    }

    private val main = Handler(Looper.getMainLooper())
    private val listeners = CopyOnWriteArrayList<EventListener>()
    private val handle: Long

    init {
        val documents = File(application.filesDir, "Documents").apply { mkdirs() }
        val config =
            JSONObject()
                .put("documentDir", documents.path)
                .put("appDataDir", application.filesDir.path)
                .put("userAgent", USER_AGENT)
        handle = NativeCore.start(application, config.toString(), this)
        thread(name = "ca-certificates") {
            val store = KeyStore.getInstance("AndroidCAStore").apply { load(null) }
            val certificates =
                store.aliases().toList().mapNotNull { store.getCertificate(it)?.encoded }
            NativeCore.addCertificates(certificates.toTypedArray())
        }
    }

    fun addEventListener(listener: EventListener) {
        listeners += listener
    }

    fun removeEventListener(listener: EventListener) {
        listeners -= listener
    }

    fun dispatch(
        command: String,
        args: ByteArray?,
        headers: ByteArray?,
        body: ByteArray?,
        reply: NativeCore.Reply,
    ) = NativeCore.dispatch(handle, command, args, headers, body, reply)

    fun assetResolve(path: String, query: String?, range: String?, reply: NativeCore.Reply) =
        NativeCore.assetResolve(handle, path, query, range, reply)

    override fun onEvent(name: String, json: String) {
        for (listener in listeners) listener.onEvent(name, json)
    }

    override fun onMain(task: Long) {
        main.post { NativeCore.runTask(task) }
    }

    override fun onOpenUrl(url: String): Boolean = openExternalUrl(application, url)

    companion object {
        const val USER_AGENT = "Reflect/${BuildConfig.VERSION_NAME} (Android)"

        @Volatile private var instance: ReflectCore? = null

        fun get(application: Application): ReflectCore =
            instance
                ?: synchronized(this) {
                    instance ?: ReflectCore(application).also { instance = it }
                }
    }
}
