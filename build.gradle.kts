// Pins the Kotlin Gradle plugin that AGP's built-in Kotlin uses.
buildscript { dependencies { classpath(libs.kotlin.gradle.plugin) } }

plugins {
    alias(libs.plugins.android.application) apply false
    alias(libs.plugins.detekt) apply false
    alias(libs.plugins.ktfmt)
}

ktfmt {
    kotlinLangStyle()
}
