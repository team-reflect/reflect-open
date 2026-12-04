package app.reflect.android

import android.content.Intent
import android.os.Bundle
import android.webkit.WebView
import androidx.activity.ComponentActivity
import androidx.activity.enableEdgeToEdge
import androidx.webkit.WebViewCompat
import app.reflect.android.core.ReflectCore
import app.reflect.android.web.APP_HOST
import app.reflect.android.web.WebHost
import app.reflect.android.web.isSupportedWebView
import org.json.JSONArray

class MainActivity : ComponentActivity() {
    private var host: WebHost? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        if (!isSupportedWebView(WebViewCompat.getCurrentWebViewPackage(this)?.versionName)) {
            setContentView(R.layout.update_webview)
            return
        }
        WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG)
        // A debug build loads the dev server URL of the `url` extra.
        val url = intent.getStringExtra("url")?.takeIf { BuildConfig.DEBUG } ?: "https://$APP_HOST/"
        val host = WebHost(this, ReflectCore.get(application), url, ::recreate)
        this.host = host
        setContentView(host.webView)
        // `recreate()` runs `onCreate` again with the same intent.
        if (savedInstanceState == null) deliver(intent)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        deliver(intent)
    }

    override fun onDestroy() {
        host?.destroy()
        super.onDestroy()
    }

    /** Sends a `reflect://` link to the page as `host:open-url`. */
    private fun deliver(intent: Intent) {
        val url =
            intent.data?.takeIf { intent.action == Intent.ACTION_VIEW && it.scheme == "reflect" }
        if (url != null) host?.emit("host:open-url", JSONArray().put(url.toString()).toString())
    }
}
