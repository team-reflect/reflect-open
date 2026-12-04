// The build script of the root project `:` (the repository root). It only
// declares the plugins with `apply false`: Gradle resolves them here, once,
// and puts them on the root project's classpath, which every subproject
// inherits. The root project itself applies nothing and has no tasks; the
// app is `:apps-android`.
//
// Each project's build script gets its own classloader. Without this file,
// every module that applies a plugin with a version loads its own copy of
// it. With more than one module, AGP and the Kotlin plugin then run as
// several copies, and the Kotlin plugin warns that it was "loaded multiple
// times in different subprojects". With only `:apps-android` the build also
// works without this file (tested); it stays so that a second module needs
// no build changes.
//
// `android create` generated this file once. No tool regenerates or
// overwrites it: Gradle only reads it, and plugin versions live in
// gradle/libs.versions.toml, which is where upgrades (by hand or by Android
// Studio's AGP Upgrade Assistant) change them.
plugins {
  alias(libs.plugins.android.application) apply false
  alias(libs.plugins.kotlin.compose) apply false
}
