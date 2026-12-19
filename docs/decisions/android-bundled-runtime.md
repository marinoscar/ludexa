# Android: bundled offline runtime

Status: accepted. Issue #10 (E01.8), epic #2. VISION §2.2, §2.4, §3.1, §3.3.

This record fixes how the Android app runs Ludexa with no network from its first launch: the shell, the origin, how the web build gets into the APK, the security settings and why each is set, the permissions, the lifecycle, what reuses EnterpriseAppBase (EAB) and what could go upstream. Code: [`apps/android`](../../apps/android) ([README](../../apps/android/README.md)).

## 1. Why a bundled runtime, not EAB's TWA

EAB's Android shell is a Trusted Web Activity (`TwaLauncher` in `@marinoscar/platform-infra/android/platform-core`) that opens a configured HTTPS server in the user's browser and sends an unconfigured phone to a setup screen. A TWA needs the server reachable to start, which breaks Ludexa's first promise (VISION §1.1, §3.3): install, open, play, with no network ever.

Ludexa therefore runs a **separate, bundled variant**: a thin Kotlin activity hosting an Android `WebView` that serves the web app's production build from the APK's own assets. EAB's TWA shell, `TwaLauncher` and its `NoEmbeddedBrowserTest` (which forbids WebViews and JavaScript bridges in connected apps) are untouched; this app does not include `:platform-core` at all.

## 2. The origin (permanent)

The web app runs on **`https://appassets.androidplatform.net`**, the default domain of AndroidX `WebViewAssetLoader`, reserved for app-local content and answered by the app, never by the network. The library is `https://appassets.androidplatform.net/` (`AppOrigin.START_URL`).

**This origin never changes.** The WebView scopes the player's IndexedDB and local storage by origin: a different scheme, host, port, path layout that moves the app off `/`, or a call to `WebView.setDataDirectorySuffix` would make every save invisible after an upgrade. `NavigationPolicyTest.theOriginIsPermanent` pins it. The asset path inside the APK (`assets/web/`) may change; the URL may not.

## 3. Serving the build: `WebViewAssetLoader` and `WebAssetResponder`

`WebViewAssetLoader` (domain `appassets.androidplatform.net`, http not allowed) has one path handler for `/`, `WebAssetPathHandler`, which adapts the pure-Kotlin `WebAssetResponder` (JVM-tested) to `WebResourceResponse`:

| Request | Answer |
|---|---|
| `/`, `/index.html`, any extension-less path (`/play/solitaire`) | `assets/web/index.html`, 200, with the CSP below: the controlled SPA fallback, so cold starts, reloads, deep links and restored history entries work with the web app's browser routing |
| a path with an extension | that file from `assets/web/`, with its MIME type (`.js`/`.mjs` `text/javascript`, `.css`, `.json`, `.webmanifest`, `.svg`, `.png`, `.woff2`, audio, ...), else a 404; `..`, `.`, `\` and NUL are refused |
| `/api` and `/api/...` | an immediate local **503** JSON (`{"statusCode":503,"code":"OFFLINE_RUNTIME",...}`), no asset read, no network: the EAB starter shell the web app mounts today calls `/api` and must fail fast, never hang |
| any other origin (sub-resources, `fetch`) | a local 403 from `shouldInterceptRequest`: nothing leaves the device |

Every response carries `X-Content-Type-Options: nosniff` and `Referrer-Policy: no-referrer`. A service worker the web app registers (the PWA's `/sw.js`) is routed through the same rules with `ServiceWorkerControllerCompat`, so it cannot reach the network either; Android never needs it to start (VISION §3.2).

### The build gate

`app/build.gradle.kts` registers `copyWebBuild`, a generated assets source of every variant (so asset merging and lint depend on it). It copies `apps/web/dist` into `build/generated/webAssets/web/` and **fails the Android build** when:

- `apps/web/dist/index.html` is missing;
- `apps/web/dist/build-info.json` is missing (an old or partial build). The web build writes it (`apps/web/build-config/build-info.ts`: `{schema, version, builtAt, gitSha}`, `builtAt` taken at build start);
- any web source (`apps/web/{src,public,build-config,index.html,vite.config.ts,package.json}`, `packages/*/src`, `packages/shared/*.json|js`, `games/*/src`; tests excluded) was modified after `builtAt`.

`npm run android:assemble` runs the web build, then `./gradlew assembleDebug`.

## 4. Security review (SEC-01)

| Setting | Value | Why |
|---|---|---|
| `javaScriptEnabled` | true | the app is JavaScript; it only ever runs code from the APK (CSP `script-src 'self'`, every other origin 403) |
| `domStorageEnabled` | true | local storage; IndexedDB (the save store) is always on |
| `allowFileAccess`, `allowContentAccess` | false | no `file://` or `content://` reach from the page |
| `allowFileAccessFromFileURLs`, `allowUniversalAccessFromFileURLs` | false | defence in depth (nothing is loaded from `file://`) |
| `mixedContentMode` | `MIXED_CONTENT_NEVER_ALLOW` | no http sub-resource in an https page |
| `setGeolocationEnabled` | false; `LudexaChromeClient` denies geolocation and every `PermissionRequest` | games need no location, camera, microphone or MIDI |
| `setSupportMultipleWindows` false, `javaScriptCanOpenWindowsAutomatically` false | | `window.open` becomes a navigation of this WebView, which `NavigationPolicy` judges |
| `mediaPlaybackRequiresUserGesture` | true (default) | no audio before the player acts |
| zoom controls | off | games lay themselves out |
| algorithmic darkening | off (where supported) | the web app draws its own light and dark themes |
| Safe Browsing | platform default (on) | |
| `WebView.setWebContentsDebuggingEnabled` | `BuildConfig.DEBUG` | inspectable in debug builds only, never in release |
| `onReceivedSslError` | `cancel()` | the app-local origin has no certificate; any TLS error is a remote page |
| `addJavascriptInterface` | never used | a reflective bridge turns XSS into native calls (VISION §3.1); `NavigationSecurityTest.thereIsNoJavascriptInterface` checks the page sees only `ludexaNative` |
| Sign-in (#14) | the system browser, never the WebView | the device flow's approval page opens with `ACTION_VIEW` + `CATEGORY_BROWSABLE`, only when it is on the build's API origin; the game WebView never shows a provider's page |
| WebView metrics | opted out (`android.webkit.WebView.MetricsOptOut`) | no tracking of any kind |
| `usesCleartextTraffic` | false, plus `network_security_config.xml`: no cleartext anywhere, system CAs only | |

**Navigation** (`NavigationPolicy`, pure Kotlin, `NavigationPolicyTest`): the app-local origin loads in the WebView. A remote `https`/`http` page in the main frame is never loaded in the game context: it is handed to the system browser with an `ACTION_VIEW` + `CATEGORY_BROWSABLE` intent (external links, a later OAuth sign-in). A remote sub-frame is refused without opening anything. Every other scheme (`file:`, `content:`, `javascript:`, `intent:`, `data:`, `mailto:`, `tel:`, `about:`), the app host on another scheme or port, look-alike hosts and URLs with user info are refused or treated as remote.

**Message channel** (`BridgePolicy`, `BridgePolicyTest`): `ludexaNative`, installed with `WebViewCompat.addWebMessageListener` whose allowed origin rules are exactly `https://appassets.androidplatform.net`. The policy checks the origin again, drops sub-frame and foreign-origin messages without an answer, refuses non-text, oversize (16 KiB), malformed JSON, unknown fields, bad ids and unknown types with an `{"type":"error","code":...}` reply. Besides `{"type":"ping","id"?}` → `{"type":"pong","id"?}`, #14 added the optional sign-in's typed operations (`session.state`, `session.signIn`, `session.cancelSignIn`, `session.signOut`, `sync.push`, `sync.pull`), each with exactly its fields and a required `id`; the message limit is 512 KiB (a push batch of 50 records). They run on a background thread (`BridgeDispatcher`, `NativeBackup`); there is no general native call, no file access and no operation that returns the token ([accounts.md](../accounts.md), "Android"). On a WebView too old for the feature the channel is absent; play never depends on it, and backup is then unavailable.

**Content Security Policy** (response header on `index.html`):

```
default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:;
font-src 'self'; media-src 'self' blob:; connect-src 'self'; worker-src 'self'; manifest-src 'self';
frame-src 'self'; frame-ancestors 'self'; object-src 'none'; base-uri 'self'; form-action 'self'
```

`style-src 'unsafe-inline'` is required by MUI's emotion, which injects `<style>` elements; scripts stay `'self'` only, with no inline or eval; `'wasm-unsafe-eval'` (#172) only lets the page compile WebAssembly the APK carries (DOS Games' DOSBox, the DOOM engine). `frame-src 'self'` and `frame-ancestors 'self'` (#170) let a game run its engine in a frame of the APK's own origin (Classic Shooter's player page, `engines/doom/<version>/player.html`), so closing the game removes the frame and ends the engine; no other origin can be framed or frame the app, and `NavigationPolicy` still refuses a remote sub-frame. Optional sync (VISION §7, #14) does **not** widen it: the page never reaches the API. Sign-in and sync calls are made natively (`HttpURLConnection`) to the one API origin the build names (`-Pludexa.apiOrigin`, `ApiOrigin`, https only), the token never entering the WebView.

## 5. Permissions and data

The merged manifest requests **`android.permission.INTERNET` only**, kept for optional backup sync; the launch path makes no network call. androidx.core's app-private `DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION` is removed in the manifest (the app registers no receiver). No SMS, contacts, location, microphone, camera or notifications. The only components besides `MainActivity` come from androidx (the profile installer's receiver, guarded by the system `DUMP` permission).

**Backup: on.** The player's progress lives only on the phone, so `allowBackup="true"` with `data_extraction_rules.xml` (Android 12+) and `backup_rules.xml` (older) back up the app data, including the WebView's IndexedDB and local storage under `app_webview/`, to cloud backup and device transfer, excluding the WebView's caches (`Cache`, `Code Cache`, `GPUCache`, service-worker `CacheStorage`), which the APK rebuilds. `hasFragileUserData="true"` lets the player keep data on uninstall. The one secret, the optional sign-in's token (#14), lives in `EncryptedSharedPreferences` (`shared_prefs/ludexa_session.xml`, a Keystore key) and is excluded from both rule files: the key never leaves the phone, and a restored phone asks to sign in again while keeping every save.

## 6. Lifecycle

| Event | Behaviour |
|---|---|
| Rotation, fold, resize, keyboard, theme | `configChanges` (`orientation|screenSize|smallestScreenSize|screenLayout|keyboardHidden|keyboard|navigation|density|uiMode`): the activity and WebView are not recreated; the page receives a resize and keeps its in-memory state |
| Back | an `OnBackPressedCallback` enabled while the WebView can go back (updated in `doUpdateVisitedHistory`): Back walks the web app's history, then the system default leaves the app |
| Display insets | edge to edge (`enableEdgeToEdge`); system bars, display cutout and the keyboard pad the WebView's container, so the page never draws under them and needs no CSS insets |
| Background | `onPause` pauses the WebView and its JavaScript timers (a game clock stops); `onResume` resumes |
| Process death | `saveState`/`restoreState` restore the WebView's history (the current route); the web app reloads its state from IndexedDB, where every meaningful move is saved immediately (VISION §3.1). Data never depends on the process surviving |
| Renderer crash or kill | `onRenderProcessGone` detaches the WebView and recreates the activity, which starts a fresh WebView on the same origin and data |
| Audio focus | not handled yet: no game plays audio. When audio arrives (game SDK, VISION §5.2) the web app pauses on `visibilitychange`, and the shell requests transient audio focus only if a game needs to duck other apps |

## 7. Reuse of EAB, and what could go upstream

Reused by reference: `@marinoscar/platform-infra/android/platform-core/identity.gradle.kts`, applied from `node_modules` (never copied or edited). It derives `applicationId` (`cr.marin.ludexa` from `packages/shared/identity.json`'s `android` block), the product name and colours, and `versionName`/`versionCode` from `apps/android/version.properties`, exactly as every EAB Android build does. The Gradle layout, AGP 8.13.2, Kotlin 2.2.21, Gradle 8.14.3, minSdk 26 and the `.gitignore` follow EAB's reference shell.

Not reused: `:platform-core` itself. Including it would merge `ACCESS_NETWORK_STATE`, `POST_NOTIFICATIONS`, a Custom Tabs `<queries>` entry and androidbrowserhelper, OkHttp and coroutines into an app that uses none of them. Signing and APK publishing reuse EAB's environment variables, its `android` CLI group and its runbook (#12, [android-release.md](../runbooks/android-release.md)): the keystore stays outside Git, the release key and `cr.marin.ludexa` never change, `versionCode` only goes up, and OFF-07 proves an upgrade keeps the player's data.

Candidates for an upstream EAB "bundled runtime" variant of platform-core (a separate EAB PR once a second product needs it, VISION §2.2): `AppOrigin`, `WebAssetResponder` and `WebAssetPathHandler` (the SPA fallback, MIME table and `/api` 503), the `copyWebBuild` gate with the web build stamp, `NavigationPolicy`, the `BridgePolicy` envelope (origin rule, size limit, typed messages), the WebView security configuration and its tests; and from #14, the native device sign-in (`NativeSession`, `EncryptedSessionStore`, `ApiOrigin`) with a renewal seam in the identity slice's device flow (today `apps/api/src/device-session/`). Each would ship with its own tests and keep the TWA variant unchanged.

## 8. What is verified where

| Check | Where | State (#10) |
|---|---|---|
| JVM unit tests: `NavigationPolicyTest` (10), `BridgePolicyTest` (8), `WebAssetResponderTest` (8) | `./gradlew testDebugUnitTest`, locally and CI | pass locally |
| Debug, release (unsigned) and androidTest APKs build; lint (0 errors) | `./gradlew assembleDebug assembleRelease assembleDebugAndroidTest lint` | pass locally |
| Merged manifest: `cr.marin.ludexa`, `INTERNET` only | `aapt2 dump permissions` on both APKs | checked locally |
| Missing or stale web build fails the build | `copyWebBuild` | checked locally (all three failure messages) |
| The bundle runs under the CSP, SPA fallback renders, no off-origin request | headful Chromium against a server mimicking the responder | checked locally |
| `NativeSessionTest`, `ApiOriginTest`, `BridgeDispatcherTest`, the new `BridgePolicyTest` cases (#14) | `./gradlew testDebugUnitTest` | pass locally |
| `NativeSignInTest` (instrumented, #14): system browser, token only in the encrypted store, SEC-01, play after expiry, OFF-05, sign-out | emulator in CI | run on every change |
| `OfflineLaunchTest`, `NavigationSecurityTest`, `LifecycleTest` (instrumented) | emulator with KVM in CI (#11, `.github/workflows/android.yml`) | run on every change; see [docs/testing/offline-acceptance.md](../testing/offline-acceptance.md) |
| A test game plays, saves and resumes after force-stop and reboot | emulator, CI (#11): OFF-01 to OFF-04 | run on every change ([offline acceptance](../testing/offline-acceptance.md)) |
| A signed upgrade installed offline keeps saves, statistics and settings; every game plays | emulator, CI (#12): OFF-07, release build type, throwaway key | run on every change ([android-release.md](../runbooks/android-release.md)) |
