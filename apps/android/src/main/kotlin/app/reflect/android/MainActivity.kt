package app.reflect.android

import android.graphics.Bitmap
import android.os.Bundle
import android.view.ViewGroup
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import androidx.activity.ComponentActivity
import androidx.activity.enableEdgeToEdge
import androidx.webkit.WebViewAssetLoader
import androidx.webkit.WebViewClientCompat
import androidx.webkit.WebViewCompat
import app.reflect.android.web.APP_HOST
import app.reflect.android.web.ASSET_HOST
import app.reflect.android.web.AssetRoute
import app.reflect.android.web.Bridge
import app.reflect.android.web.WebBundle
import app.reflect.android.web.openExternalUrl

private const val MINIMUM_WEBVIEW_MAJOR = 145

/** Whether a WebView `versionName` is at least the oldest WebView that the app supports. */
internal fun isSupportedWebView(versionName: String?): Boolean =
    (versionName?.substringBefore('.')?.toIntOrNull() ?: 0) >= MINIMUM_WEBVIEW_MAJOR

class MainActivity : ComponentActivity() {
    private var webView: WebView? = null
    private var bridge: Bridge? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        if (!isSupportedWebView(WebViewCompat.getCurrentWebViewPackage(this)?.versionName)) {
            setContentView(R.layout.update_webview)
            return
        }
        WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG)
        val webView = WebView(this)
        val bridge = Bridge(webView)
        webView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            allowContentAccess = false
            setSupportZoom(false)
        }
        webView.webViewClient = Client(bridge)
        webView.loadUrl("https://$APP_HOST/")
        setContentView(webView)
        this.webView = webView
        this.bridge = bridge
    }

    override fun onDestroy() {
        bridge?.destroy()
        webView?.let {
            (it.parent as ViewGroup).removeView(it)
            it.destroy()
        }
        super.onDestroy()
    }

    private inner class Client(private val bridge: Bridge) : WebViewClientCompat() {
        private val assetLoader =
            WebViewAssetLoader.Builder()
                .setDomain(APP_HOST)
                .addPathHandler("/", WebBundle(this@MainActivity))
                .build()

        override fun shouldInterceptRequest(
            view: WebView,
            request: WebResourceRequest,
        ): WebResourceResponse? =
            when (request.url.host) {
                ASSET_HOST -> AssetRoute.respond(request)
                APP_HOST -> assetLoader.shouldInterceptRequest(request.url)
                else -> null
            }

        /** A main-frame navigation to another host opens outside the app. */
        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
            if (!request.isForMainFrame || request.url.host == APP_HOST) return false
            openExternalUrl(view.context, request.url.toString())
            return true
        }

        override fun onPageStarted(view: WebView, url: String?, favicon: Bitmap?) {
            bridge.reset()
        }

        override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
            recreate()
            return true
        }
    }
}
