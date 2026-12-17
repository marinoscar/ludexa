// Plugin versions for the whole build (AGP and Kotlin as EAB's platform-core pins them).
plugins {
    alias(libs.plugins.android.application) apply false
    alias(libs.plugins.kotlin.android) apply false
}
