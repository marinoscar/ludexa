# Ludexa for Android (bundled offline runtime)

A thin Kotlin shell: one activity hosting a WebView that serves the web app's production build from the APK on `https://appassets.androidplatform.net`. No server, no sign-in and no network on launch. Design and security review: [docs/decisions/android-bundled-runtime.md](../../docs/decisions/android-bundled-runtime.md).

## Requirements

- Node 24 and `npm ci` at the repository root (the build reads `@marinoscar/platform-infra`'s `identity.gradle.kts` from `node_modules`, and packages `apps/web/dist`).
- JDK 17 or newer, the Android SDK with `platforms;android-35` and `build-tools;35.0.0`. Point Gradle at the SDK with `ANDROID_HOME=<sdk>` or `sdk.dir=<sdk>` in `apps/android/local.properties` (not committed).

## Build from a clean checkout

```bash
npm ci
npm run android:assemble            # web build, then ./gradlew assembleDebug
# or step by step:
npm run build --workspace=web       # writes apps/web/dist and dist/build-info.json
cd apps/android
./gradlew assembleDebug             # app/build/outputs/apk/debug/app-debug.apk
./gradlew assembleRelease           # unsigned until #12
./gradlew testDebugUnitTest lint    # JVM tests and lint
./gradlew assembleDebugAndroidTest  # instrumented tests; on a device or emulator run them with
                                    # scripts/ci/android-offline-acceptance.sh (docs/testing/offline-acceptance.md)
```

The build fails when `apps/web/dist` is missing, has no `build-info.json`, or is older than a web source: rebuild the web app first.

The application id (`cr.marin.ludexa`), name and colours come from `packages/shared/identity.json`; the version from `version.properties`.

## Install and run

```bash
adb install -r app/build/outputs/apk/debug/app-debug.apk
adb shell am start -n cr.marin.ludexa/app.ludexa.android.MainActivity
adb shell cmd connectivity airplane-mode enable    # it keeps working offline
```

Debug builds can be inspected at `chrome://inspect`; release builds cannot.

## Inspect an APK

```bash
$ANDROID_HOME/build-tools/35.0.0/aapt2 dump permissions app/build/outputs/apk/debug/app-debug.apk
# package: cr.marin.ludexa
# uses-permission: name='android.permission.INTERNET'
```

## Layout

| Path | What |
|---|---|
| `app/src/main/kotlin/app/ludexa/android/` | `MainActivity` (lifecycle), `LudexaWebView` (settings, bridge, service workers), `LudexaWebViewClient`, `AppOrigin`, `NavigationPolicy`, `BridgePolicy`, `WebAssetResponder`/`WebAssetPathHandler` |
| `app/src/test/` | JVM tests of the policies and the asset responder |
| `app/src/androidTest/` | The offline acceptance tests OFF-01 to OFF-04 (`OfflineAcceptanceTest`, `OfflineResumeTest`, helpers in `Acceptance.kt`) and the runtime tests `OfflineLaunchTest`, `NavigationSecurityTest`, `LifecycleTest`; run on an emulator by `.github/workflows/android.yml` ([docs/testing/offline-acceptance.md](../../docs/testing/offline-acceptance.md)) |
| `app/build.gradle.kts` | identity, the `copyWebBuild` gate |
