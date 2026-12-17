# Runbook: build, sign, publish and roll back the Android app

> **Applies to:** `apps/android` (the bundled offline runtime, [decision record](../decisions/android-bundled-runtime.md)) and the `ludexa android` command group (`apps/cli/src/android.ts`, EAB's `@marinoscar/platform-cli/android` plus Ludexa's bundled-runtime build step). Issue #12, epic #2. VISION §8. Based on EAB's [Android release runbook](https://github.com/marinoscar/EnterpriseAppBase/blob/main/docs/runbooks/android-release.md).

A release is an APK built from `apps/android` with the web app's production build inside it, signed with Ludexa's release key, uploaded to a Ludexa server (EAB's `android-app` slice) and made current. Players download it from the server's download page and install it over the version they have: saves, statistics and settings stay, and every game keeps playing offline (gate **OFF-07**, [offline acceptance](../testing/offline-acceptance.md)).

What needs what:

| Step | Network | Server sign-in | Release key |
|---|---|---|---|
| `ludexa android build --debug` (or `./gradlew assembleDebug`) | no (after `npm ci` and the SDK) | no | no (the SDK's debug key) |
| `ludexa android build` (or `./gradlew assembleRelease`) | no | no | yes |
| `ludexa android publish`, `release`, `releases` | yes | yes (`ludexa login`, an administrator) | `release` builds, so yes |

Playing never needs any of this: the APK runs without a server, an account or a network.

## 1. Prerequisites

- The repository checkout, `npm ci` at its root (Node 24), and `npm run build --workspace=cli` (the `ludexa` binary is `apps/cli/dist/cli.js`: run `node apps/cli/dist/cli.js android …` from the checkout, or alias it as `ludexa`).
- JDK 17 or newer (Temurin 17 or 21).
- The Android SDK. `ludexa android setup` runs EAB's `android doctor --fix` (SDK command-line tools, licences, `platforms;android-36`, `build-tools;36.0.0`; never a JDK), then writes `apps/android/local.properties` (`sdk.dir`, not committed) when neither `ANDROID_HOME` nor that file names an SDK, and says what is left. The app compiles against `android-35`; with the licences accepted, Gradle installs it on first build (`setup-android` does it in CI). `--dry-run` prints the plan only.
- `ludexa android doctor` checks it all (the checkout, the wrapper, `version.properties`, the JDK, the SDK, the key, the login).

## 2. The release key (sign)

The release key is the app's identity for ever: a phone installs an update only when it carries the same application id (`cr.marin.ludexa`, from `packages/shared/identity.json`) **and** the same signing key. Lose the key and no installed copy can ever update; leak it and anyone can ship an update as Ludexa.

```bash
ludexa android keystore init            # RSA 4096, valid 100 years, ~/.ludexa/android/release.jks
ludexa android keystore import <file>   # or bring an existing one
ludexa android keystore show            # path, alias, SHA-256 fingerprint
```

`keystore init` refuses to replace a configured key. The keystore and its passwords (`~/.ludexa/android/signing.json`, mode 600) live **outside every checkout**. Back both up now, somewhere offline.

The Gradle build (`apps/android/app/build.gradle.kts`) takes the key from, first match wins:

1. the environment: `ANDROID_KEYSTORE_FILE`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD` (what `ludexa android build` passes, and what a CI job sets);
2. a properties file named by `LUDEXA_SIGNING_PROPERTIES` (or `-Pludexa.signingProperties=<file>`), with `storeFile`, `storePassword`, `keyAlias`, `keyPassword`;
3. the CLI's `~/.ludexa/android/signing.json`, so a plain `./gradlew assembleRelease` signs after `keystore init`.

Rules the build enforces:

- A keystore or a signing file **inside the repository is refused** (it is one `git add` from being published). `apps/android/.gitignore` also ignores `*.jks`, `*.keystore`, `*.p12`, `keystore.properties` and `signing/`.
- **A release is never produced unsigned:** `assembleRelease` (any task packaging a release) fails without a key, with the three ways to give one. A debug build never needs a key, and a broken signing setup never fails a debug build.
- An incomplete setup (a password without a file, a missing keystore) fails the release build naming its source.

Passwords never reach an argument vector: keytool reads them from the environment (`-storepass:env`), Gradle from the variables above.

## 3. Versions

`apps/android/version.properties` is the one source of `versionName` (x.y.z) and `versionCode` (a whole number from 1 to 2,100,000,000), for local, CLI and CI builds.

- **`versionCode` only goes up.** Android refuses to install a lower code over a higher one, and the server refuses a duplicate (`409 RELEASE_VERSION_EXISTS`) or a current release that is not newer (`409 RELEASE_VERSION_NOT_NEWER`).
- Change it only with the CLI: `ludexa android version --bump patch|minor|major` or `--set x.y.z` change `versionName` and add 1 to `versionCode`; `--code <n>` sets the code (it must increase). `ludexa android release` bumps, builds, publishes and then commits the file. (The CLI rewrites the file without its comments.)
- CI checks it: `scripts/ci/check-android-version.mjs` fails a change whose `versionCode` goes down, or whose `versionName` changes while the code stays the same, against the pull request's base (or the commit before a push).
- A one-off build can override both without editing the file: `-Papp.versionCode=<n> -Papp.versionName=<x.y.z>` (EAB's `identity.gradle.kts`). CI's OFF-07 job builds the previous release with the file's code and the newer one with code + 1 this way; nothing it builds is published.

## 4. Build

```bash
ludexa android build --debug      # debug-signed, not publishable; no key, no server, no sign-in
ludexa android build              # signed release: dist/android/ludexa-android-<version>.apk + .json metadata
```

Both first run the web build the APK packages (`npm run build --workspace=web`, the bundled-runtime step; `--skip-web-build` packages the existing `apps/web/dist`, which Gradle still refuses when missing or stale), then Gradle, then `apksigner verify` (a release must carry the configured key's certificate), then print the APK's size against the server's **150 MiB upload limit** (`APK size: 3.47 MiB of the server's 150.00 MiB upload limit (2.3%)`) and fail over it. Track that line from release to release (VISION §8): the limit is reviewed before it is reached, never solved by making games download-only.

EAB's build also prints `⚠ No server URL: this APK will not receive notifications as the app…` and `Built for no server`. They concern EAB's Trusted Web Activity shell; Ludexa's bundled runtime ignores the server URL (`-Papp.serverUrl`), so the lines are harmless here (an upstream seam request, §9).

Without the CLI:

```bash
npm run build --workspace=web
cd apps/android
./gradlew assembleDebug                      # app/build/outputs/apk/debug/app-debug.apk
./gradlew assembleRelease                    # app/build/outputs/apk/release/app-release.apk, signed (§2)
```

## 5. Publish

Needs a Ludexa server with object storage configured, and an administrator login:

```bash
ludexa login --server https://<server>
ludexa android publish dist/android/ludexa-android-<version>.apk --notes "…"   # --no-current, --force, --trust
# or all of it in one go:
ludexa android release --bump patch --notes "…"
```

The first release of a key needs `--trust` (the server trusts the `(cr.marin.ludexa, fingerprint)` pair; `409 RELEASE_UNTRUSTED_APP` otherwise when it trusts other apps). An administrator can also upload in the web app: Administration → Android app → Upload a release.

Players install it from the **download page**: signed in on the server's web app, Account settings → **Android app** (`/account/settings/android-app`; `/settings/android-app`, the address `publish` prints, opens the same page). It shows the current release (version, size, notes) and **Download**, which asks for a ten-minute signed link the phone's installer follows. Installing over the previous version keeps every save, statistic and setting (OFF-07). The page lives in the account module: the game-first shell never loads it, and **no update prompt ever appears in front of a game** (`apps/web/src/__tests__/androidRelease.test.tsx`).

## 6. Verify

```bash
ludexa android releases                        # the new release is current
curl -s https://<server>/.well-known/assetlinks.json   # lists cr.marin.ludexa and the key's fingerprint
```

On a phone with the previous version: download from the page, install over it, open it in airplane mode, check a saved game, Stats and the theme setting, and play a game to its end. CI proves the same on every change: OFF-07 installs the previous signed release, seeds a save, a finished game and a setting, installs the newer signed release with `adb install -r` offline, checks a downgrade and a differently signed copy are refused, and verifies everything survived and every game plays.

## 7. Roll back

```bash
ludexa android releases                 # find the previous release's id
ludexa android releases current <id>    # make it current again
```

or **Make current** on its row in Administration → Android app. New downloads get the older build again. Phones that already installed the newer build keep it: Android refuses a downgrade, and a phone's data is never deleted to recover. To fix those phones, publish a new, higher `versionCode` with the fix (`ludexa android release --bump patch`).

## 8. Failures and recovery

| Symptom | Cause | Fix |
|---|---|---|
| `No release signing key` from Gradle | No key in the environment, a properties file or `~/.ludexa/android/signing.json` | §2; for a test build use `--debug` |
| `… is inside the repository. Keep it outside Git` | The keystore or signing file is in the checkout | Move it out (`~/.ludexa/android/`) and point the build at it |
| `Release signing from … is incomplete` | One of the four values is missing | Set all four, or fix the file |
| `The APK is signed by …, not by the configured keystore` | Gradle signed with another key | Check the environment does not name another keystore |
| `The web build failed` / `The web build is stale` | The bundled web app did not build, or changed after building | Fix the web build; run without `--skip-web-build` |
| `… over the 150.00 MiB upload limit` / `413 RELEASE_TOO_LARGE` | The APK outgrew EAB's limit | Review assets and the limit (VISION §8) before release |
| `409 RELEASE_VERSION_EXISTS` / `RELEASE_VERSION_NOT_NEWER` | The code is already published, or lower than the current one | `ludexa android version --bump patch`, rebuild; `--force` only for a deliberate older current |
| `409 RELEASE_UNTRUSTED_APP` | The server trusts other `(package, key)` pairs | Check the fingerprint, publish with `--trust` |
| `503 STORAGE_NOT_CONFIGURED` | The server has no object storage | Administration → Storage |
| `Not logged in` | `publish`/`release`/`releases` without a login | `ludexa login` (building needs none) |
| A phone says "App not installed" over the old one | Another key, or a lower `versionCode` (`INSTALL_FAILED_UPDATE_INCOMPATIBLE` / `INSTALL_FAILED_VERSION_DOWNGRADE`) | Sign with the original key and a higher code. Never ask a player to uninstall: that deletes their saves |
| Lost keystore | — | No installed copy can update again; restore it from the backup. A new key is a new app for every phone |

## 9. What is verified where, and what is not yet

| Check | Where |
|---|---|
| Signing rules (refused unsigned release, refused in-repository key, the three key sources) | `apps/android/app/build.gradle.kts`, run locally (#12 PR) |
| The CLI group, the web build step, the size line, `setup` | `apps/cli/src/android.test.ts`; a local `build --debug` and signed `build` with no login |
| The upgrade pair is an upgrade (same id and key, higher code, signed, under 150 MiB) | `scripts/ci/check-upgrade-apks.mjs` (tests: `check-upgrade-apks.test.mjs`), `build` job |
| `versionCode` only moves forward | `scripts/ci/check-android-version.mjs`, `build` job |
| OFF-07 on an emulator, offline, with the refused downgrade and foreign key | `scripts/ci/android-offline-acceptance.sh`, `OfflineUpgradeTest`, `offline-acceptance` job; `check-off-gates.mjs` requires it |
| Upload, current release, download route, signed download of the same bytes, refusals, rollback | `apps/api/test/android-release.db.spec.ts` (real database, in-memory bucket) |
| The download page, and no update prompt during a game | `apps/web/src/__tests__/androidRelease.test.tsx` |

**Not yet verified:** a release published to a deployed Ludexa server, downloaded through its page and installed on a real phone. That needs the deployment (#16, waiting on the owner) and the owner's real key, which never enters CI. Until then the server half is proven against the real API and database with an in-memory bucket, and the phone half on an emulator with a throwaway key.

**Not built yet:** an in-app update check. Inside the bundled runtime nothing checks for updates (EAB's update banner only runs in its TWA shell, and only in the account module); players learn of a release on the download page. When one is added it stays asynchronous and optional, a dismissible note in the library or Settings, never in front of a game.

Upstream seam requests for EAB (`@marinoscar/platform-cli/android`; Ludexa works around each in `apps/cli/src/android.ts`):

1. A pre-build hook (or `bundledRuntime` option) on `androidCommand` for an app whose APK packages a web build: Ludexa adds it with commander `preAction` hooks on `build` and `release`.
2. `android doctor` and `build` pin `platforms;android-36` and `build-tools;36.0.0`; they could read the app's `compileSdk`/build-tools. Its `apksigner` parser also reads only `Signer #1 certificate …`, while build-tools 37 prints `V3.0 Signer: certificate …` (Ludexa's `check-upgrade-apks.mjs` reads both).
3. A way to say the APK has no server URL (no TWA), so `build` and `doctor` drop the notification warnings.
4. `android setup` (the toolchain plus `local.properties`) as part of the group.
5. `android version` keeps the comments of `version.properties`.
6. The CLI's download-page address (`/settings/android-app`) is not a packaged page: an app must route one (Ludexa does, §5).
