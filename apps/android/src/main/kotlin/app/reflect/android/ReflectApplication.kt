package app.reflect.android

import android.webkit.WebView

class ReflectApplication : android.app.Application() {
    override fun onCreate() {
        super.onCreate()
        WebView.setWebContentsDebuggingEnabled(true)
        NativeCore.start(this)
    }
}
