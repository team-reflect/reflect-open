package app.reflect.android

import android.app.Application
import android.webkit.WebView

class ReflectApplication : Application() {
    override fun onCreate() {
        super.onCreate()
        WebView.setWebContentsDebuggingEnabled(true)
        NativeCore.start(this)
    }
}
