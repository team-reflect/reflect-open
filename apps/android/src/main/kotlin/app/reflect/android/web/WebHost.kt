package app.reflect.android.web

import android.content.Context
import android.graphics.Bitmap
import android.view.ViewGroup
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import androidx.core.net.toUri
import androidx.webkit.WebViewAssetLoader
import androidx.webkit.WebViewClientCompat
import app.reflect.android.core.ReflectCore
import app.reflect.android.core.openExternalUrl

internal const val APP_HOST = "android.reflect.localhost"
private const val APP_ORIGIN = "https://$APP_HOST"
private const val ASSET_HOST = "reflect-asset.localhost"
private const val MINIMUM_WEBVIEW_MAJOR = 145

/** Whether a WebView `versionName` is at least the oldest WebView that the app supports. */
internal fun isSupportedWebView(versionName: String?): Boolean =
    (versionName?.substringBefore('.')?.toIntOrNull() ?: 0) >= MINIMUM_WEBVIEW_MAJOR

/** The app's WebView with the web bundle, the asset route, and the bridge. */
internal class WebHost(
    context: Context,
    core: ReflectCore,
    startUrl: String,
    private val onRenderProcessGone: () -> Unit,
) {
    val webView = WebView(context)
    private val page = startUrl.toUri()
    private val origin = "${page.scheme}://${page.authority}"
    private val bridge = Bridge(webView, setOf(APP_ORIGIN, origin), core)
    private val assetRoute = AssetRoute(core, origin)
    private val assetLoader =
        WebViewAssetLoader.Builder()
            .setDomain(APP_HOST)
            .addPathHandler("/", WebBundle(context))
            .build()

    init {
        webView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            allowFileAccess = false
            allowContentAccess = false
            mediaPlaybackRequiresUserGesture = false
            setSupportZoom(false)
        }
        webView.webViewClient = Client()
        webView.loadUrl(startUrl)
    }

    fun emit(name: String, json: String) = bridge.emit(name, json)

    fun destroy() {
        bridge.destroy()
        (webView.parent as ViewGroup).removeView(webView)
        webView.destroy()
    }

    private inner class Client : WebViewClientCompat() {
        override fun shouldInterceptRequest(
            view: WebView,
            request: WebResourceRequest,
        ): WebResourceResponse? =
            when (request.url.host) {
                ASSET_HOST -> assetRoute.respond(request)
                APP_HOST -> assetLoader.shouldInterceptRequest(request.url)
                else -> null
            }

        /** A main-frame navigation to another host opens outside the app. */
        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
            if (!request.isForMainFrame || request.url.host == page.host) return false
            openExternalUrl(view.context, request.url.toString())
            return true
        }

        override fun onPageStarted(view: WebView, url: String?, favicon: Bitmap?) {
            bridge.reset()
        }

        override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
            onRenderProcessGone()
            return true
        }
    }
}
