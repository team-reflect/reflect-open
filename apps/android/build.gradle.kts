import org.jetbrains.kotlin.gradle.ExperimentalKotlinGradlePluginApi
import org.jetbrains.kotlin.gradle.dsl.ReturnValueCheckerMode

plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.compose)
    alias(libs.plugins.detekt)
    alias(libs.plugins.ktfmt)
}

android {
    namespace = "app.reflect.android"
    providers.environmentVariable("ANDROID_NDK_VERSION").orNull?.let { ndkVersion = it }
    defaultConfig {
        applicationId = "app.reflect.android"
        versionCode = 1
        versionName = "0.0.0"
    }
    signingConfigs {
        getByName("debug") {
            storeFile = file("debug.keystore")
            storePassword = "android"
            keyAlias = "androiddebugkey"
            keyPassword = "android"
        }
    }
    buildTypes {
        debug {
            applicationIdSuffix = ".dev"
        }
    }
    sourceSets {
        named("main") {
            jniLibs.directories.add("build/rust/jniLibs")
            assets.directories.add("build/web-assets")
        }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    buildFeatures {
        buildConfig = true
        compose = true
    }
    lint {
        warningsAsErrors = true
    }
}

kotlin {
    compilerOptions {
        allWarningsAsErrors = true
        extraWarnings = true
    }
    @OptIn(ExperimentalKotlinGradlePluginApi::class)
    returnValueCheckerMode = ReturnValueCheckerMode.Full
}

ktfmt {
    kotlinLangStyle()
}

detekt {
    config.setFrom("detekt.yml")
    buildUponDefaultConfig = true
}

tasks.named("check") { dependsOn("detektMain") }

dependencies {
    implementation(platform(libs.androidx.compose.bom))
    implementation(libs.androidx.activity.compose)
    implementation(libs.androidx.compose.material3)
    implementation(libs.androidx.webkit)
    implementation(libs.rustls.platform.verifier)
    testImplementation(libs.junit)
    lintChecks(libs.slack.compose.lints)
    detektPlugins(libs.compose.rules.detekt)
}
