package app.reflect.android

class ReflectApplication : android.app.Application() {
    override fun onCreate() {
        super.onCreate()
        NativeCore.start(this)
    }
}
