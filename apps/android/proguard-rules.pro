# The Rust core calls these classes through JNI.
-keep class app.reflect.android.core.NativeCore { *; }
-keep class app.reflect.android.core.NativeCore$* { *; }
-keep, includedescriptorclasses class org.rustls.platformverifier.** { *; }
