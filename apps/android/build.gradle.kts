import org.jetbrains.kotlin.gradle.ExperimentalKotlinGradlePluginApi
import org.jetbrains.kotlin.gradle.dsl.ReturnValueCheckerMode

plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.detekt)
    alias(libs.plugins.ktfmt)
}

android {
    namespace = "app.reflect.android"
    defaultConfig {
        applicationId = "app.reflect.android"
        versionCode = 1
        versionName = "0.0.0"
        ndk { abiFilters += listOf("arm64-v8a", "x86_64") }
        proguardFiles("proguard-rules.pro")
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

val checkBuildInputs =
    tasks.register("checkBuildInputs") {
        val jniLibs = file("build/rust/jniLibs")
        val index = file("build/web-assets/web/index.html")
        doLast {
            val hasCore = jniLibs.listFiles().orEmpty().any { File(it, "libreflect_ffi.so").isFile }
            if (!hasCore || !index.isFile) {
                throw GradleException(
                    "The Rust core or the web bundle is missing. Run `mise run android:build`.",
                )
            }
        }
    }

tasks.named("preBuild") { dependsOn(checkBuildInputs) }

tasks.named("check") { dependsOn("detektMain") }

dependencies {
    implementation(libs.androidx.activity)
    implementation(libs.androidx.webkit)
    implementation(libs.rustls.platform.verifier)
    testImplementation(libs.junit)
}
