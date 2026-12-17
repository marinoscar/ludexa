# Ludexa for Android (bundled offline runtime)

A thin Kotlin shell: one activity hosting a WebView that serves the web app's production build from the APK on `https://appassets.androidplatform.net`. No server, no sign-in and no network on launch. Optional backup (#14) signs in through the system browser and keeps its token natively ([docs/accounts.md](../../docs/accounts.md), "Android"). Design and security review: [docs/decisions/android-bundled-runtime.md](../../docs/decisions/android-bundled-runtime.md).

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
./gradlew assembleRelease           # signed with the release key; fails without one (docs/runbooks/android-release.md)
./gradlew testDebugUnitTest lint    # JVM tests and lint
./gradlew assembleDebugAndroidTest  # instrumented tests; on a device or emulator run them with
                                    # scripts/ci/android-offline-acceptance.sh (docs/testing/offline-acceptance.md)
```

**Backup's API origin.** `./gradlew assembleRelease -Pludexa.apiOrigin=https://api.example.test` (or `LUDEXA_API_ORIGIN`) names the one origin sign-in and sync may reach; it must be `https://host[:port]` and nothing else, or the build fails. Without it (the default) the APK has no backup: Settings → Account says so and the app never makes a request.

The build fails when `apps/web/dist` is missing, has no `build-info.json`, or is older than a web source: rebuild the web app first.

The application id (`cr.marin.ludexa`), name and colours come from `packages/shared/identity.json`; the version from `version.properties` (`versionCode` only goes up: `ludexa android version --bump patch`).

## Sign, publish, update (#12)

Release builds are signed with Ludexa's release key, which never lives in Git: from `ANDROID_KEYSTORE_FILE`/`ANDROID_KEYSTORE_PASSWORD`/`ANDROID_KEY_ALIAS`/`ANDROID_KEY_PASSWORD`, a properties file named by `LUDEXA_SIGNING_PROPERTIES`, or `~/.ludexa/android/signing.json` (`ludexa android keystore init`). A key inside the repository is refused; a release without a key fails; a debug build needs none. The `ludexa android` commands (setup, doctor, keystore, version, build, publish, release, releases) build the web app first and track the APK size against the server's 150 MiB limit. Runbook: [docs/runbooks/android-release.md](../../docs/runbooks/android-release.md).

```bash
node apps/cli/dist/cli.js android build --debug   # from the repository root; no key, no server, no sign-in
```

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
| `app/src/main/kotlin/app/ludexa/android/` (#14) | `NativeSession` (device flow, renewal, sync calls), `EncryptedSessionStore`, `ApiOrigin`, `HttpTransport`, `BridgeDispatcher`, `NativeBackup` |
| `app/src/test/` | JVM tests of the policies, the asset responder, the sign-in session (`NativeSessionTest`), the API origin and the dispatcher |
| `app/src/sharedTest/` | `FakeApi`, the fake device flow and sync API both test source sets use |
| `app/src/androidTest/` | The offline acceptance tests OFF-01 to OFF-04 and OFF-07 (`OfflineAcceptanceTest`, `OfflineResumeTest`, `OfflineUpgradeTest`, helpers in `Acceptance.kt`; `-Pludexa.testBuildType=release` builds them against the signed release) and the runtime tests `OfflineLaunchTest`, `NavigationSecurityTest`, `LifecycleTest`, `NativeSignInTest` (#14); run on an emulator by `.github/workflows/android.yml` ([docs/testing/offline-acceptance.md](../../docs/testing/offline-acceptance.md)) |
| `app/build.gradle.kts` | identity, release signing, the `copyWebBuild` gate |
