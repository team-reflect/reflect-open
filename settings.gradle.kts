pluginManagement {
    repositories {
        google {
            content {
                includeGroupByRegex("androidx.*")
                includeGroupByRegex("com\\.android.*")
                includeGroupByRegex("com\\.google.*")
            }
        }
        mavenCentral()
        gradlePluginPortal()
    }
}

plugins {
    // Must match `agp` in gradle/libs.versions.toml.
    id("com.android.settings") version "9.5.3"
}

android {
    compileSdk { version = release(37) { minorApiLevel = 2 } }
    minSdk { version = release(26) }
    targetSdk { version = release(37) }
}

dependencyResolutionManagement {
    repositoriesMode = RepositoriesMode.FAIL_ON_PROJECT_REPOS
    repositories {
        google()
        mavenCentral()
    }
}

rootProject.name = "Reflect"

include(":android-app")

project(":android-app").projectDir = file("apps/android")
