plugins {
  alias(libs.plugins.android.application) apply false
  alias(libs.plugins.kotlin.compose) apply false
}

// FIXME: why do we need this file apps/android/build.gradle.kts ? what is it for? explain in detail as comment in this file. Is this file auto generated? Will this file be override by any tool
