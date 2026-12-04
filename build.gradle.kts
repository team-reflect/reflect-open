buildscript { configurations.classpath { resolutionStrategy.activateDependencyLocking() } }

plugins {
    alias(libs.plugins.android.application) apply false
    alias(libs.plugins.kotlin.compose) apply false
    alias(libs.plugins.detekt) apply false
    alias(libs.plugins.ktfmt)
}

ktfmt {
    kotlinLangStyle()
}

dependencyLocking {
    lockAllConfigurations()
    lockMode = LockMode.STRICT
}
