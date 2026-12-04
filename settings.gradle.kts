pluginManagement {
    val agp =
        file("gradle/libs.versions.toml").readLines().firstNotNullOf {
            Regex("""^agp = "(.+)"$""").find(it)?.groupValues?.get(1)
        }
    plugins { id("com.android.settings") version agp }
    repositories {
        google {
            content {
                includeGroupByRegex("androidx.*")
                includeGroupByRegex("com\\.android.*")
                includeGroupByRegex("com\\.google.*")
            }
        }
        // Google's Maven Central mirror: Maven Central rate-limits GitHub runners.
        // https://maven-central.storage.googleapis.com/index.html
        maven("https://maven-central.storage-download.googleapis.com/maven2/")
        gradlePluginPortal()
        // Last, so only artifacts missing from the mirror and the portal reach it.
        mavenCentral()
    }
}

plugins { id("com.android.settings") }

android {
    compileSdk { version = release(37) { minorApiLevel = 2 } }
    minSdk { version = release(36) }
    targetSdk { version = release(37) }
}

dependencyResolutionManagement {
    repositoriesMode = RepositoriesMode.FAIL_ON_PROJECT_REPOS
    repositories {
        google()
        maven("https://maven-central.storage-download.googleapis.com/maven2/")
        mavenCentral()
        exclusiveContent {
            forRepository {
                maven(
                    "https://github.com/rustls/rustls-platform-verifier/raw/maven-archive/android-release-support/maven/",
                )
            }
            filter { includeGroup("org.rustls") }
        }
    }
}

rootProject.name = "Reflect"

include(":android-app")

project(":android-app").projectDir = file("apps/android")
