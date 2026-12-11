import groovy.json.JsonSlurper
import org.jetbrains.kotlin.gradle.ExperimentalKotlinGradlePluginApi
import org.jetbrains.kotlin.gradle.dsl.ReturnValueCheckerMode

plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.compose)
    alias(libs.plugins.detekt)
    alias(libs.plugins.ktfmt)
}

// Filled by the `rustLibs` and `webAssets` tasks below.
val jniLibsDir = "build/rust/jniLibs"
val webAssetsDir = "build/web-assets"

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
            jniLibs.directories.add(jniLibsDir)
            assets.directories.add(webAssetsDir)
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
        // Keep builds reproducible when upstream packages publish newer versions.
        disable += setOf("GradleDependency", "NewerVersionAvailable")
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

// `assets/web/` holds the web app from `pnpm build:web:android`, without the source maps.
// `assets/content-security-policy.txt` holds the policy of the Tauri app.
val webAssets =
    tasks.register<Sync>("webAssets") {
        val csp =
            providers
                .fileContents(layout.settingsDirectory.file("apps/tauri/tauri.conf.json"))
                .asText
                .map {
                    val config = JsonSlurper().parseText(it) as? Map<*, *>
                    val security = (config?.get("app") as? Map<*, *>)?.get("security") as? Map<*, *>
                    security?.get("csp") as? String
                        ?: error("tauri.conf.json has no `app.security.csp`")
                }
        inputs.property("csp", csp)
        from(layout.settingsDirectory.dir("apps/web/dist/android")) {
            into("web")
            exclude("**/*.map")
        }
        into(webAssetsDir)
        doLast { destinationDir.resolve("content-security-policy.txt").writeText(csp.get()) }
    }

// `reflect-ffi#build:android` builds every `cdylib` in the dependency graph, and the app loads only
// `libreflect_ffi.so`.
val rustLibs =
    tasks.register<Sync>("rustLibs") {
        from(layout.buildDirectory.dir("rust/stage")) { include("*/libreflect_ffi.so") }
        into(jniLibsDir)
    }

tasks.named("preBuild") { dependsOn(webAssets, rustLibs) }

// The Kotlin half of the `rustls-platform-verifier` crate. Rust calls it over JNI, so it has the
// version of the `rustls-platform-verifier-android` crate.
val rustlsPlatformVerifier =
    providers.fileContents(layout.settingsDirectory.file("Cargo.lock")).asText.map {
        val version =
            Regex("""name = "rustls-platform-verifier-android"\nversion = "(.+)"""").find(it)
                ?: error("Cargo.lock has no `rustls-platform-verifier-android`")
        "org.rustls:rustls-platform-verifier:${version.groupValues[1]}"
    }

dependencies {
    implementation(platform(libs.androidx.compose.bom))
    implementation(libs.androidx.activity.compose)
    implementation(libs.androidx.compose.material3)
    implementation(libs.androidx.webkit)
    implementation(rustlsPlatformVerifier)
    testImplementation(libs.junit)
    lintChecks(libs.slack.compose.lints)
    detektPlugins(libs.compose.rules.detekt)
}
