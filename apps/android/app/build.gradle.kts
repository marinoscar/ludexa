// Ludexa's bundled offline runtime (#10): one activity hosting a WebView that serves the web
// app's production build from APK assets on https://appassets.androidplatform.net.
// Design and security review: docs/decisions/android-bundled-runtime.md.

import groovy.json.JsonSlurper
import java.time.Instant
import java.util.Properties

plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.android)
}

// Product identity and version, derived exactly as every EAB Android build derives them:
// @marinoscar/platform-infra's identity.gradle.kts reads packages/shared/identity.json (its
// `android.applicationId` is cr.marin.ludexa) and apps/android/version.properties. Applied by
// reference from the installed package, never copied or edited (AGENTS.md).
val platformIdentityScript: File = rootProject.file(
    "../../node_modules/@marinoscar/platform-infra/android/platform-core/identity.gradle.kts",
)
if (!platformIdentityScript.isFile) {
    throw GradleException(
        "${platformIdentityScript.path} not found: run `npm ci` at the repository root first " +
            "(the Android build reuses @marinoscar/platform-infra's identity.gradle.kts).",
    )
}
apply(from = platformIdentityScript)

@Suppress("UNCHECKED_CAST")
val identity = project.extensions.extraProperties.get("platformIdentity") as Map<String, String>

/**
 * The one API origin optional backup may reach (#14, docs/accounts.md, "Android"):
 * `-Pludexa.apiOrigin=https://...` or `LUDEXA_API_ORIGIN`. Empty (the default) builds an APK with
 * no backup: Settings → Account says so and the app never makes a request. Anything but a bare
 * `https://host[:port]` fails the build (the app checks it again at run time, `ApiOrigin`).
 */
val apiOrigin: String = (findProperty("ludexa.apiOrigin") as String? ?: System.getenv("LUDEXA_API_ORIGIN") ?: "").trim()
if (apiOrigin.isNotEmpty() && !Regex("^https://[a-z0-9.-]+(:[0-9]{1,5})?$").matches(apiOrigin)) {
    throw GradleException("ludexa.apiOrigin must be https://host[:port] with nothing after it, not \"$apiOrigin\".")
}

/** Kotlin package of the sources; identity-neutral on purpose (never renamed with the product). */
val codeNamespace = "app.ludexa.android"

// ---------------------------------------------------------------------------------------------
// Release signing (#12; docs/runbooks/android-release.md). The key never lives in Git.
// ---------------------------------------------------------------------------------------------

/**
 * Where the release key comes from, first match wins:
 *  1. the environment: ANDROID_KEYSTORE_FILE, ANDROID_KEYSTORE_PASSWORD, ANDROID_KEY_ALIAS,
 *     ANDROID_KEY_PASSWORD (the names EAB's CLI (`ludexa android build`) and CI pass);
 *  2. a properties file named by LUDEXA_SIGNING_PROPERTIES or -Pludexa.signingProperties
 *     (keys storeFile, storePassword, keyAlias, keyPassword);
 *  3. the CLI's own signing config, ~/.ludexa/android/signing.json, written by
 *     `ludexa android keystore init|import` (keystorePath, storePassword, keyAlias, keyPassword).
 * A keystore or a signing file inside the repository is refused: it would be one `git add` away
 * from being published. Without a key, a release build fails (a debug build never needs one).
 */
data class ReleaseSigning(val storeFile: File, val storePassword: String, val keyAlias: String, val keyPassword: String, val source: String)

val repositoryRoot: File = rootProject.file("../..").canonicalFile

fun insideRepository(file: File): Boolean = file.canonicalFile.toPath().startsWith(repositoryRoot.toPath())

fun signingFromValues(
    storeFile: String?,
    storePassword: String?,
    keyAlias: String?,
    keyPassword: String?,
    source: String,
): ReleaseSigning? {
    val values = listOf(storeFile, storePassword, keyAlias, keyPassword)
    if (values.all { it.isNullOrBlank() }) return null
    if (values.any { it.isNullOrBlank() }) {
        throw GradleException("Release signing from $source is incomplete: it needs the keystore file, both passwords and the key alias.")
    }
    val store = File(storeFile!!.trim())
    if (!store.isFile) throw GradleException("Release signing from $source: the keystore ${store.path} does not exist.")
    if (insideRepository(store)) {
        throw GradleException("Release signing from $source: the keystore ${store.path} is inside the repository. Keep it outside Git (docs/runbooks/android-release.md).")
    }
    return ReleaseSigning(store, storePassword!!, keyAlias!!.trim(), keyPassword!!, source)
}

fun releaseSigning(): ReleaseSigning? {
    signingFromValues(
        System.getenv("ANDROID_KEYSTORE_FILE"),
        System.getenv("ANDROID_KEYSTORE_PASSWORD"),
        System.getenv("ANDROID_KEY_ALIAS"),
        System.getenv("ANDROID_KEY_PASSWORD"),
        "the ANDROID_KEYSTORE_FILE/ANDROID_KEYSTORE_PASSWORD/ANDROID_KEY_ALIAS/ANDROID_KEY_PASSWORD environment",
    )?.let { return it }

    val propertiesPath = (findProperty("ludexa.signingProperties") as String?)?.trim()?.takeIf { it.isNotEmpty() }
        ?: System.getenv("LUDEXA_SIGNING_PROPERTIES")?.trim()?.takeIf { it.isNotEmpty() }
    if (propertiesPath != null) {
        val file = File(propertiesPath)
        if (!file.isFile) throw GradleException("Release signing: the properties file $propertiesPath does not exist.")
        if (insideRepository(file)) throw GradleException("Release signing: $propertiesPath is inside the repository. Keep it outside Git.")
        val props = Properties().apply { file.inputStream().use { load(it) } }
        return signingFromValues(
            props.getProperty("storeFile"),
            props.getProperty("storePassword"),
            props.getProperty("keyAlias"),
            props.getProperty("keyPassword"),
            file.path,
        )
    }

    val cliConfig = File(System.getProperty("user.home"), ".ludexa/android/signing.json")
    if (cliConfig.isFile) {
        @Suppress("UNCHECKED_CAST")
        val json = JsonSlurper().parse(cliConfig) as Map<String, Any?>
        return signingFromValues(
            json["keystorePath"] as String?,
            json["storePassword"] as String?,
            json["keyAlias"] as String?,
            json["keyPassword"] as String?,
            cliConfig.path,
        )
    }
    return null
}

// Read once; a broken signing setup only fails a build that packages a release, never a debug build.
val signingLookup: Result<ReleaseSigning?> = runCatching { releaseSigning() }
val signing: ReleaseSigning? = signingLookup.getOrNull()

/**
 * Which build type the instrumented tests run against: `debug` (the default, every run of #11)
 * or `release` (-Pludexa.testBuildType=release), for OFF-07, the signed upgrade test.
 */
val instrumentedBuildType: String = (findProperty("ludexa.testBuildType") as String?)?.trim()?.takeIf { it.isNotEmpty() } ?: "debug"
check(instrumentedBuildType == "debug" || instrumentedBuildType == "release") {
    "-Pludexa.testBuildType must be debug or release (got $instrumentedBuildType)."
}

android {
    namespace = codeNamespace
    compileSdk = 35

    defaultConfig {
        applicationId = identity.getValue("applicationId")
        minSdk = 26
        targetSdk = 35
        versionCode = identity.getValue("versionCode").toInt()
        versionName = identity.getValue("versionName")

        resValue("string", "app_name", identity.getValue("productName"))
        resValue("color", "brand_primary", identity.getValue("themeColor"))
        resValue("color", "brand_background", identity.getValue("backgroundColor"))
        resValue("color", "ic_launcher_background", identity.getValue("themeColor"))
        buildConfigField("String", "LUDEXA_API_ORIGIN", "\"$apiOrigin\"")

        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
    }

    signingConfigs {
        signing?.let { key ->
            create("release") {
                storeFile = key.storeFile
                storePassword = key.storePassword
                keyAlias = key.keyAlias
                keyPassword = key.keyPassword
                enableV1Signing = true
                enableV2Signing = true
                enableV3Signing = true
            }
        }
    }

    testBuildType = instrumentedBuildType

    buildTypes {
        release {
            // Shrinking stays off: the app is a few Kotlin classes around the web build, and an
            // unshrunk release keeps the instrumented tests (OFF-07) able to drive it. The
            // release build differs from debug by BuildConfig.DEBUG (no WebView debugging) and
            // by its signing key.
            isMinifyEnabled = false
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
            signingConfig = signing?.let { signingConfigs.getByName("release") }
        }
    }

    buildFeatures {
        buildConfig = true
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    testOptions {
        unitTests.isReturnDefaultValues = true
    }

    // The fake API (#14) serves both the JVM tests and the instrumented tests.
    sourceSets {
        getByName("test").java.srcDir("src/sharedTest/kotlin")
        getByName("androidTest").java.srcDir("src/sharedTest/kotlin")
        // The cleared fixture pack the server-pack test downloads (#165; scripts/ci/build-fixture-pack.mjs).
        getByName("androidTest").assets.srcDir(layout.buildDirectory.dir("generated/fixture-pack"))
    }

    lint {
        abortOnError = true
        warningsAsErrors = false
        checkDependencies = false
    }
}

kotlin {
    compilerOptions {
        jvmTarget.set(org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17)
    }
}

// A release APK is only ever produced signed with the release key: without one, any task that
// packages a release fails before it runs (an unsigned release could never be installed or
// updated). Debug builds are signed with the SDK's debug key and need nothing.
gradle.taskGraph.whenReady {
    val packagingRelease = allTasks.any { it.project == project && Regex("^package(Release|ReleaseAndroidTest)$").matches(it.name) }
    signingLookup.exceptionOrNull()?.let { if (packagingRelease) throw it }
    if (packagingRelease && signing == null) {
        throw GradleException(
            "No release signing key. Set ANDROID_KEYSTORE_FILE, ANDROID_KEYSTORE_PASSWORD, ANDROID_KEY_ALIAS and " +
                "ANDROID_KEY_PASSWORD, or LUDEXA_SIGNING_PROPERTIES=<file outside the repository>, or run " +
                "`ludexa android keystore init` (docs/runbooks/android-release.md). A debug build needs none: ./gradlew assembleDebug.",
        )
    }
    if (packagingRelease) {
        logger.lifecycle("Release signing: key \"${signing?.keyAlias}\" from ${signing?.source}.")
    }
}

// ---------------------------------------------------------------------------------------------
// The web build: apps/web/dist, packaged as assets/web/ (served by WebAssetResponder).
// ---------------------------------------------------------------------------------------------

/**
 * Copies `apps/web/dist` into the generated assets directory `web/`, after checking that the
 * build is complete and current: `index.html` and `build-info.json` (written by the web build,
 * apps/web/build-config/build-info.ts) must exist, and no web source may be newer than the
 * stamp's `builtAt`. A missing or stale build fails the Android build; it is never packaged.
 */
abstract class CopyWebBuildTask : DefaultTask() {
    /** apps/web/dist. Internal: a missing directory must reach the action's clear message. */
    @get:Internal
    abstract val webDist: DirectoryProperty

    /** The packaged files, as the task's inputs (up-to-date checks). */
    @get:InputFiles
    @get:PathSensitive(PathSensitivity.RELATIVE)
    abstract val webDistFiles: ConfigurableFileCollection

    /** Every web source a build depends on; a file newer than the stamp makes the build stale. */
    @get:InputFiles
    @get:PathSensitive(PathSensitivity.RELATIVE)
    abstract val webSources: ConfigurableFileCollection

    @get:OutputDirectory
    abstract val outputDir: DirectoryProperty

    @get:Inject
    abstract val fs: FileSystemOperations

    @TaskAction
    fun copy() {
        val dist = webDist.get().asFile
        val rebuild = "Run `npm run build --workspace=web` at the repository root (or `npm run android:assemble`)."
        if (!dist.resolve("index.html").isFile) {
            throw GradleException("The web build is missing: ${dist.path}/index.html does not exist. $rebuild")
        }
        val infoFile = dist.resolve("build-info.json")
        if (!infoFile.isFile) {
            throw GradleException("The web build has no stamp: ${infoFile.path} does not exist (an old or partial build). $rebuild")
        }
        @Suppress("UNCHECKED_CAST")
        val info = JsonSlurper().parse(infoFile) as Map<String, Any?>
        val builtAt = (info["builtAt"] as? String)?.let { runCatching { Instant.parse(it) }.getOrNull() }
            ?: throw GradleException("${infoFile.path}: \"builtAt\" is missing or not an ISO-8601 time. $rebuild")
        val newest = webSources.files.filter { it.isFile }.maxByOrNull { it.lastModified() }
        if (newest != null && newest.lastModified() > builtAt.toEpochMilli()) {
            throw GradleException(
                "The web build is stale: ${newest.path} changed after the build stamp ($builtAt). $rebuild",
            )
        }
        fs.sync {
            from(dist)
            into(outputDir.dir("web"))
        }
        logger.lifecycle("Packaged the web build ${info["version"]} (${info["gitSha"] ?: "no commit"}, built $builtAt).")
    }
}

val repoRoot: File = rootProject.file("../..")
val webDir: File = repoRoot.resolve("apps/web")

val copyWebBuild = tasks.register<CopyWebBuildTask>("copyWebBuild") {
    group = "build"
    description = "Copies the web app's production build (apps/web/dist) into the APK assets, failing when it is missing or stale."
    webDist.set(webDir.resolve("dist"))
    webDistFiles.from(fileTree(webDir.resolve("dist")))
    val testsExcluded: PatternFilterable.() -> Unit = {
        exclude("**/__tests__/**", "**/*.test.ts", "**/*.test.tsx", "**/node_modules/**", "**/dist/**")
    }
    webSources.from(
        fileTree(webDir.resolve("src"), testsExcluded),
        fileTree(webDir.resolve("public")),
        fileTree(webDir.resolve("build-config")),
        webDir.resolve("index.html"),
        webDir.resolve("vite.config.ts"),
        webDir.resolve("package.json"),
        fileTree(repoRoot.resolve("packages")) {
            include("*/src/**", "shared/*.json", "shared/*.js")
            testsExcluded()
        },
        fileTree(repoRoot.resolve("games")) {
            include("*/src/**")
            testsExcluded()
        },
    )
    outputDir.set(layout.buildDirectory.dir("generated/webAssets"))
}

androidComponents {
    onVariants { variant ->
        // A generated asset source: every variant's asset merge (and lint) depends on copyWebBuild.
        variant.sources.assets?.addGeneratedSourceDirectory(copyWebBuild, CopyWebBuildTask::outputDir)
    }
}

dependencies {
    implementation(libs.androidx.core.ktx)
    implementation(libs.androidx.activity)
    implementation(libs.androidx.webkit)
    implementation(libs.androidx.security.crypto)
    implementation(libs.kotlinx.serialization.json)

    testImplementation(libs.junit)

    androidTestImplementation(libs.androidx.test.core)
    androidTestImplementation(libs.androidx.test.runner)
    androidTestImplementation(libs.androidx.test.rules)
    androidTestImplementation(libs.androidx.test.junit)
    androidTestImplementation(libs.espresso.core)
    androidTestImplementation(libs.espresso.intents)
    androidTestImplementation(libs.uiautomator)
}
