// Ludexa's Android app: a bundled offline runtime (#10, docs/decisions/android-bundled-runtime.md).
// A WebView shell around the web app's production build, packaged in the APK and served from
// the app-local origin https://appassets.androidplatform.net. It is NOT EAB's TWA shell: it
// does not include `:platform-core` (TwaLauncher, pairing, the server client); it reuses the
// platform's identity and version derivation (identity.gradle.kts) by reference.
pluginManagement {
    repositories {
        google {
            content {
                includeGroupByRegex("com\\.android.*")
                includeGroupByRegex("com\\.google.*")
                includeGroupByRegex("androidx.*")
            }
        }
        mavenCentral()
        gradlePluginPortal()
    }
}

dependencyResolutionManagement {
    repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
    repositories {
        google()
        mavenCentral()
    }
}

rootProject.name = "ludexa-android"
include(":app")
