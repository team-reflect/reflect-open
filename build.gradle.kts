// The Kotlin version of the built-in Kotlin of AGP.
buildscript { dependencies { classpath(libs.kotlin.gradle.plugin) } }

plugins {
    alias(libs.plugins.android.application) apply false
    alias(libs.plugins.detekt) apply false
    alias(libs.plugins.ktfmt)
}

ktfmt {
    kotlinLangStyle()
}
