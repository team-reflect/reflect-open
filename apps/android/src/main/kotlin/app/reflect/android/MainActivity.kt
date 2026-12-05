package app.reflect.android

import android.net.Uri
import android.os.Bundle
import android.view.ViewGroup
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.webkit.RenderProcessGoneDetail
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.dynamicDarkColorScheme
import androidx.compose.material3.dynamicLightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.webkit.WebViewAssetLoader
import androidx.webkit.WebViewClientCompat
import app.reflect.android.web.APP_HOST
import app.reflect.android.web.ASSET_HOST
import app.reflect.android.web.AssetRoute
import app.reflect.android.web.HostBridge
import app.reflect.android.web.WebBundle
import app.reflect.android.web.openExternalUrl

private const val MINIMUM_WEBVIEW_MAJOR = 145

internal fun isSupportedWebView(versionName: String?): Boolean =
    (versionName?.substringBefore('.')?.toIntOrNull() ?: 0) >= MINIMUM_WEBVIEW_MAJOR

class MainActivity : ComponentActivity() {
    private lateinit var bridge: HostBridge
    private var fileCallback: ValueCallback<Array<Uri>>? = null
    private val openDocument =
        registerForActivityResult(ActivityResultContracts.OpenDocument()) {
            answerFileChooser(listOfNotNull(it))
        }
    private val openDocuments =
        registerForActivityResult(
            ActivityResultContracts.OpenMultipleDocuments(),
            ::answerFileChooser,
        )

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        val supported = isSupportedWebView(WebView.getCurrentWebViewPackage()?.versionName)
        setContent {
            ReflectTheme {
                Surface(Modifier.fillMaxSize()) {
                    if (supported) {
                        AndroidView(
                            factory = { createWebView() },
                            onRelease = {
                                bridge.destroy()
                                it.destroy()
                            },
                            modifier = Modifier.fillMaxSize(),
                        )
                    } else {
                        UpdateWebView()
                    }
                }
            }
        }
    }

    private fun createWebView() =
        WebView(this).apply {
            // A WebView that wraps its content lays out `height: 100%` against a zero height.
            layoutParams = ViewGroup.LayoutParams(MATCH_PARENT, MATCH_PARENT)
            settings.apply {
                javaScriptEnabled = true
                domStorageEnabled = true
                allowContentAccess = false
                setSupportZoom(false)
            }
            bridge = HostBridge(this)
            webViewClient = Client()
            webChromeClient = ChromeClient()
            loadUrl("https://$APP_HOST/")
        }

    /** An empty list cancels the chooser, so the page can open it again. */
    private fun answerFileChooser(uris: List<Uri>) {
        fileCallback?.onReceiveValue(uris.toTypedArray().takeIf { it.isNotEmpty() })
        fileCallback = null
    }

    private inner class ChromeClient : WebChromeClient() {
        override fun onShowFileChooser(
            view: WebView,
            callback: ValueCallback<Array<Uri>>,
            params: FileChooserParams,
        ): Boolean {
            fileCallback?.onReceiveValue(null)
            fileCallback = callback
            val types = params.acceptTypes.filter { '/' in it }.ifEmpty { listOf("*/*") }
            val launcher =
                if (params.mode == FileChooserParams.MODE_OPEN_MULTIPLE) openDocuments
                else openDocument
            launcher.launch(types.toTypedArray())
            return true
        }
    }

    private inner class Client : WebViewClientCompat() {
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
            openExternalUrl(view.context, request.url)
            return true
        }

        override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
            recreate()
            return true
        }
    }
}

@Composable
private fun ReflectTheme(content: @Composable () -> Unit) {
    val context = LocalContext.current
    val colorScheme =
        if (isSystemInDarkTheme()) dynamicDarkColorScheme(context)
        else dynamicLightColorScheme(context)
    MaterialTheme(colorScheme = colorScheme, content = content)
}

@Composable
private fun UpdateWebView() {
    Box(Modifier.fillMaxSize().padding(32.dp), contentAlignment = Alignment.Center) {
        Text(stringResource(R.string.update_webview))
    }
}

// x
