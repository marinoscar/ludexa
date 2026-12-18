# Offline acceptance tests (Android)

Issue #11 (E01.9), epic #2; OFF-07 added by #12 (E01.10). VISION §1.1, §3.3, §9. Workflow: [`.github/workflows/android.yml`](../../.github/workflows/android.yml).

These tests prove the offline promise on every change that reaches the APK: a clean install on an emulator whose network is turned off **before** the app is installed or launched, then the app driven through its WebView. Nothing is called offline-ready without them passing.

## When it runs

The `build` job runs on a pull request to `main` or `epic/**`, a push to `main` or a top-level `epic/*` branch, and by hand (`workflow_dispatch`), when any of these change: `apps/web/**`, `apps/android/**`, `games/**`, `packages/**`, `package.json`, `package-lock.json`, `scripts/ci/**`, the workflow itself, except files that never reach the APK (`**/*.md`, `**/*.test.ts(x)`, `**/*.spec.ts`, `apps/web/e2e/**`, `games/*/e2e/**`; #132). That covers web code, games, shared packages, assets (`apps/web/public`, bundled fonts through the lockfile), lockfiles and Android config.

The emulator jobs (and the signed release pair only they use) run where a change reaches `main` or an epic integration branch: a pull request into `main`, a push to `main` or `epic/*`, and by hand (#125). A pull request into an epic branch runs `build` only: the APK still builds, its JVM tests and lint pass, and OFF-08 holds. Every device gate still blocks the merge to `main`.

## The jobs

| Job | What it does |
|---|---|
| `build` | `npm ci`; the CI scripts' own tests (`node --test scripts/ci/*.test.mjs`); the version check (`scripts/ci/check-android-version.mjs`: `versionCode` never goes down); `npm run build --workspace=web`; `./gradlew testDebugUnitTest assembleDebug assembleDebugAndroidTest lint`; **OFF-08** (`scripts/ci/check-apk-assets.mjs`); then the **signed release pair** for OFF-07: a throwaway keystore generated with `keytool` in `$RUNNER_TEMP` (deleted at the end of the step, never uploaded), the previous release (`version.properties`' code) and the newer one (code + 1) with its release test APK (`-Pludexa.testBuildType=release`), and the newer one re-signed with a second throwaway key; `scripts/ci/check-upgrade-apks.mjs` (same application id and key, higher code, signed, under 150 MiB; writes `apk-report.json`); OFF-08 again on the signed release; uploads the debug APKs (`android-apks`), the release pair (`android-release-apks`) and the reports (`android-build-reports`) |
| `offline-acceptance` (three in parallel) | KVM on; a virtual display (Xvfb) for the emulator's window; a fresh API 34 `google_apis` x86_64 AVD (`-no-snapshot`, animations off) per shard; runs `scripts/ci/android-offline-acceptance.sh` with `LUDEXA_ACCEPTANCE_PART` set to `launch` (OFF-01 and every unphased test except OFF-02), `games` (OFF-02) or `phased` (OFF-03, OFF-04, OFF-07); uploads the evidence (`offline-acceptance-evidence-<part>`) **always**, also on failure |
| `offline-gates` | `scripts/ci/check-off-gates.mjs` over the JUnit reports of all three shards together: a gate that is missing from every shard counts as skipped and fails the job |

### The emulator script, step by step

`scripts/ci/android-offline-acceptance.sh` (with `LUDEXA_ACCEPTANCE_PART=all`, the default, every step below on one device; a CI shard runs steps 1 and 2 and then only its own steps):

1. Waits for `sys.boot_completed`, then turns the network off: `cmd connectivity airplane-mode enable`, `svc wifi disable`, `svc data disable`, and checks `airplane_mode_on=1` and no active default network. The app is not on the device yet.
2. Installs `app-debug.apk` and `app-debug-androidTest.apk` fresh (uninstalls first).
3. Runs **OFF-01 alone**: it is the app's very first launch.
4. Runs every other instrumented test except the phased ones (`-e notAnnotation app.ludexa.android.Phased`).
5. **OFF-03:** `off03_seed`, then `am force-stop cr.marin.ludexa` (and checks no process is left), then `off03_verify` in a new process.
6. **OFF-04:** `off04_seed`, then `adb reboot`, waits for boot (and checks the kernel boot id changed), checks airplane mode is still on, then `off04_verify`.
7. Checks the device is still offline; pulls screenshots and logcat (before and after the reboot).
8. **OFF-07 (#12):** uninstalls the debug app and its test APK (another key), installs the **previous signed release** and the release test APK, runs `off07_seed`, force-stops, then `adb install -r` the **newer signed release** with the network still off. It checks the `versionCode` went up and `firstInstallTime` did not change (an update in place, not a reinstall), that installing the previous release again is refused with `INSTALL_FAILED_VERSION_DOWNGRADE` and the newer release signed with another key with `INSTALL_FAILED_UPDATE_INCOMPATIBLE` (and neither changed the installed version), then runs `off07_verify`. Without the four release inputs (`RELEASE_PREVIOUS_APK`, `RELEASE_APK`, `RELEASE_TEST_APK`, `RELEASE_FOREIGN_APK`) the step fails and OFF-07 counts as not run.

The tests run with `adb shell am instrument -w -r`, not Gradle's `connectedDebugAndroidTest`, so the script controls the order (first launch, seed and verify around an outside step) and Gradle never uninstalls the app between phases. `scripts/ci/instrumentation-junit.mjs` turns each run's raw output into a JUnit XML report and fails on a failed or errored test, a crashed instrumentation, a test that started and never finished, or a run with fewer tests than expected.

**A skipped offline gate fails the job:** `scripts/ci/check-off-gates.mjs` reads every JUnit report and fails when a test named `off0*` is skipped, ignored, failed or errored, or when one of the eight OFF gate tests (OFF-01 to OFF-04, and OFF-07's seed and verify) is absent (a gate that never ran counts as skipped).

## OFF id → test

| OFF id | Test | Where | What it proves |
|---|---|---|---|
| OFF-01 library opens offline after one sign-in, with no timeout | `OfflineAcceptanceTest.off01_libraryOpensOfflineAfterOneSignIn` | `apps/android/app/src/androidTest/.../OfflineAcceptanceTest.kt` | First launch offline: the sign-in screen (`data-sign-in-required="first"`) opens with no game card and nothing sent; with the player's sign-in recorded (the `SignedInPlayer` rule, epic #134) the reload opens the library. The document is the app-local origin, `#root` renders within 10 s of navigation start (`FIRST_RENDER_LIMIT_MS`: the bound for a cold WebView on the software-GPU CI emulator, where the first runs measured about 4.1 s; the whole launch within 30 s), every request the page made (navigation and resources) stayed on `https://appassets.androidplatform.net`. Game half: the library interactive at `/` within the same bound (`ludexa:library-interactive`, about 4.9 s measured on the CI emulator), no password or email field, a card per registered game |
| OFF-02 every registered game starts, plays and completes | `OfflineAcceptanceTest.off02_everyRegisteredGameStartsPlaysAndCompletes` | same | For every id in `build-info.json` `games`: `/play/<id>` is a real document load the APK answers, nothing leaves the origin. Game half: the game view renders in `main#game` and a per-game driver (`GameDrivers`) plays it to its end through its real UI, until the game is won (the shell's "Game over" footer, or the game's own results for a game that shows them, such as Solitaire); a registered game without a driver fails. Tally and Solitaire are both played to the end (see "Per-game drivers") |
| OFF-03 save, force-stop, relaunch, exact resume | `OfflineResumeTest.off03_seed_saveBeforeForceStop` → `am force-stop` → `OfflineResumeTest.off03_verify_exactResumeAfterForceStop` | `.../OfflineResumeTest.kt` + the script | A save written to IndexedDB and local storage is read back exactly by a new process. Game half: Tally, chosen by its id (`GameDrivers.TALLY`, never the library's first card), one move in the game in progress; if that move ends the game (OFF-04's seed resumes the game OFF-03 left near the target, and a finished game is not resumed after a relaunch, #54), Play again and take the new game's first number (1 to 9 of 15, never an end); the seed asserts the saved game is still in progress; leave to the library, then the game screen (`innerText` of `main#game`, read by `gameScreen()` once the game is on screen; a read that lands while the system relaunches the activity, as it can right after a reboot, is read again, #64) is identical after the relaunch, and the `ludexa` database's profiles and sessions are unchanged |
| OFF-04 reboot offline keeps profiles and saves | `OfflineResumeTest.off04_seed_profilesAndSavesBeforeReboot` → `adb reboot` → `OfflineResumeTest.off04_verify_profilesAndSavesAfterReboot` | same + the script | As OFF-03, across a device reboot with airplane mode still on |
| OFF-07 a signed upgrade, installed offline, keeps saves, statistics and settings; every game still plays | `OfflineUpgradeTest.off07_seed_savesStatsAndSettingsBeforeUpgrade` → `adb install -r` the newer signed release → `OfflineUpgradeTest.off07_verify_savesStatsAndSettingsAfterUpgrade` | `.../OfflineUpgradeTest.kt` + the script | On the previous signed release: Settings → Appearance → Dark, Tally played to its end (a result, Stats' "Games finished"), a new Tally one move in (a save). After the upgrade (same id and key, higher `versionCode`, same `firstInstallTime`): the `ludexa` database's profiles, sessions, results, achievements and settings and the schema version are identical, the theme is still Dark, Stats shows the same count, the game resumes exactly, every registered game plays to its end, nothing left the origin. The script also proves a downgrade and another key are refused. Release build type, throwaway CI key ([android-release.md](../runbooks/android-release.md)) |
| OFF-08 the APK carries the whole web app and nothing remote | `scripts/ci/check-apk-assets.mjs` (tests: `scripts/ci/check-apk-assets.test.mjs`) | `build` job | Every file of `apps/web/dist` is in the APK under `assets/web/` with the same bytes; every local path the packaged `index.html`, scripts, styles and manifest reference (script and module preload tags, static and dynamic imports, Vite's preload list, CSS `url()`, icons) is in the APK; no remote font, script or style (the web build's own scan, `apps/web/scripts/check-no-external.mjs`, run over the packaged files); the brand fonts are bundled; `build-info.json` is packaged and lists the games |

The #10 runtime tests run in the same job, in the main run, offline: `OfflineLaunchTest` (origin, the `/api` local 503, SPA fallback and 404), `NavigationSecurityTest` (remote navigation, other schemes, remote fetch, the message channel, no JavaScript interface) and `LifecycleTest` (rotation, recreation, Back).

### Generic half and game half

Each OFF test has a **generic half** that runs on any web build and a **game half** that drives the game-first shell (#6). The packaged `build-info.json` says which shell the build mounts (`shell`: `starter` or `ludexa`, from `WEB_SHELL` in `apps/web/build-config/build-info.ts`), and each test first asserts it equals what the run expects (instrumentation argument `ludexa.expectShell`, default `Acceptance.DEFAULT_EXPECT_SHELL`).

The build mounts the game-first shell (#6), so every game half runs. A build that mounted the EnterpriseAppBase starter (as before #6) would make the game halves **not applicable**: each test logs `OFF-0x game half: NOT APPLICABLE: starter shell (...)` after asserting the build says `starter`. That is a pass of the generic half, never a silent skip: if a build said `ludexa` but the run expected `starter` (or the other way round), the test fails.

### The shell markers (flipped when #6 merged)

Both say `ludexa` since the game-first shell merged into the epic branch; they change together or not at all:

1. `WEB_SHELL` in `apps/web/build-config/build-info.ts` is `'ludexa'`.
2. `Acceptance.DEFAULT_EXPECT_SHELL` in `apps/android/app/src/androidTest/kotlin/app/ludexa/android/Acceptance.kt` is `"ludexa"`.

Every game half runs and must pass. The game halves drive the shell through what it already renders (`ShellContract` in `Acceptance.kt`; the same selectors as `apps/web/e2e/shell.e2e.mjs`), so a change to any of these is a change to the tests:

| What | The shell's DOM |
|---|---|
| The library is up | the `ludexa:library-interactive` performance mark (`LibraryPage`), at `/`, within `FIRST_RENDER_LIMIT_MS` of navigation start, with no password or email field |
| A game card | `article[data-game-id="<id>"]` (`GameCard`), one per registered game |
| A running game | `/play/<id>` renders the game's view in `main#game` (`PlayPage`); started means not the `Loading <name>` spinner and not "This game couldn't start"; it resumes the profile's active session for that game |
| The end of a game | the footer `[role="region"][aria-label="Game over"]`, with `Play again` |
| Leaving a game | the link `Back to the library` (a client-side route change: the play page saves on unmount) |
| Tally (`games/test-game`) | the view's own `Take` button and its `role="status"` end line (`games/test-game/src/view.tsx`) |
| Solitaire (`games/solitaire`) | the view root `[data-solitaire]`, its 13 `[data-pile]` groups (ids `stock`, `waste`, `F0`–`F3`, `T0`–`T6`, each with a spoken `aria-label`), `[data-card]`, the `Hint` bar button (disabled once the game is won), its `role="status"` hint line (`Hint: …` or `No more useful moves.`), the hint ring `[data-ring="hint"]` (a child of the hinted pile, 5 px out from the unit's head card), tap-to-move (on by default), the `Finish` button that replaces Hint when the game can finish itself (`autoFinish` default `ask`), the results dialog `[data-results]` ("You won") and the `[data-stat="moves"]` counter (`games/solitaire/src/view/`, its README "Input and motion" and "Auto-flip, auto-finish, the win and the results"); the shell header's `New game` button and its confirmation dialog (`aria-labelledby="new-game-title"`) |
| Local data | `packages/local-storage`'s IndexedDB database `ludexa`: `profiles` (compared by id, name, default flag) and `sessions` (ids, mode, seed, status, revision and the game's own state inside the shell's save envelope); at least one (guest) profile once a game has been played |

### Per-game drivers

A new game adds a driver to `GameDrivers` (`OfflineAcceptanceTest.kt`) that plays it to its end through its real UI; OFF-02 fails for a registered game without one. No production test hook drives a game: the drivers use the buttons and taps a player uses, and the move knowledge the game itself shows.

| Game | Started | Played and completed |
|---|---|---|
| Tally (`test-game`) | the view renders | `Take` until the "Game over" footer, then Tally's own end line |
| Solitaire (`solitaire`, #22, #23) | a fresh deal: 13 piles, 28 cards on the columns, `Stock, 24 cards`, `Waste, empty`, empty foundations, `Moves 0` (a game left in progress by an earlier test is replaced with the shell's `New game`) | repeat: press the game's own `Hint`, then tap (a real UiAutomator touch) the head card of the unit the hint rings, or the stock when the hint is a draw; tap-to-move sends the card to its best legal place. When the game offers `Finish` (every card face up, stock and waste empty), press it: it wins at once. On `No more useful moves.` the driver starts a new game from the shell's header, confirms "This game will count as a loss", and plays again, up to 12 deals. Won when the game's results dialog says "You won" and every foundation is `up to King` |

**Why Solitaire is not a fixed deal.** The app deals from `randomSeed()` (`crypto.getRandomValues`) and nothing in the APK chooses a seed: the e2e's board harness (`window.__solitaire`, seed 2) is never built into the app, and a fixed deal would need a production hook or a hand-written save in IndexedDB. So OFF-02 plays the app's own random deals. Following Hint with tap-to-move wins about 46% of random draw-1 deals (463 of 1,000 random 32-bit seeds, simulated on the engine with `rankHints` and `tapAction` after #24; a won deal took at most 177 taps without Finish, a lost one at most 155; Finish only ends a deal sooner), so all 12 deals losing has a chance near 0.06%. The simulation is the driver's own loop: in headful Chromium, with the deal seeds forced to 1, 2, 3 and so on in that local probe only, the UI loop won and lost exactly the seeds the simulation wins and loses, with the same tap counts. On the CI emulator a tap takes about 0.75 s, so a won deal takes about 2 minutes and the worst case (12 deals) about 15; the first green run won on deal 8 after 662 taps. Each deal is logged (logcat tag `LudexaOFF`: `Solitaire deal <n>: <columns>`, `no more useful moves after <n> taps`, `Solitaire won on deal <n> after <n> taps`), with screenshots `off02-solitaire-hint`, `off02-solitaire-finish`, `off02-solitaire-stuck` (when deal 1 is lost) and `off02-solitaire-completed`.

## Evidence (artifacts)

| Artifact | Contents |
|---|---|
| `offline-acceptance-evidence-<part>` | `junit/*.xml` (one report per instrumentation run), `raw/*.txt` (the raw `am instrument -r` output), `screenshots/*.png` (taken by the tests with `UiAutomation.takeScreenshot()`: `off01-library`, `off02-<id>-route`, `off03-seed`, `off03-verify`, `off04-seed`, `off04-verify`, and `FAILED-<test>` for any failure), `logcat/logcat-before-reboot.txt` and `logcat-after-reboot.txt` (tag `LudexaOFF` carries the tests' own lines, such as render time, request count and the not-applicable notes), `connectivity.txt` |
| `android-build-reports` | JVM unit test results, the lint report, the packaged `build-info.json` |
| `android-apks` | `app-debug.apk` and `app-debug-androidTest.apk` the emulator job installed |
| `android-release-apks` | OFF-07's `previous.apk`, `newer.apk`, `newer-androidTest.apk`, `newer-other-key.apk` (signed with throwaway keys; no keystore) and `apk-report.json` (ids, codes, signers, sizes against 150 MiB) |

## Run it yourself

```bash
npm ci && npm run build --workspace=web
node --test scripts/ci/*.test.mjs
(cd apps/android && ./gradlew testDebugUnitTest assembleDebug assembleDebugAndroidTest lint)
node scripts/ci/check-apk-assets.mjs apps/android/app/build/outputs/apk/debug/app-debug.apk apps/web/dist
# OFF-07's release pair: a throwaway key OUTSIDE the repository, two codes, a re-signed copy
keytool -genkeypair -keystore /tmp/ci.jks -storetype PKCS12 -alias ludexa-ci -keyalg RSA -keysize 2048 -validity 3 -dname "CN=Ludexa CI throwaway" -storepass:env PASS -keypass:env PASS
export ANDROID_KEYSTORE_FILE=/tmp/ci.jks ANDROID_KEYSTORE_PASSWORD="$PASS" ANDROID_KEY_ALIAS=ludexa-ci ANDROID_KEY_PASSWORD="$PASS"
(cd apps/android && ./gradlew assembleRelease -Pludexa.testBuildType=release -Papp.versionCode=1 && cp app/build/outputs/apk/release/app-release.apk /tmp/previous.apk \
  && ./gradlew assembleRelease assembleReleaseAndroidTest -Pludexa.testBuildType=release -Papp.versionCode=2)
node scripts/ci/check-upgrade-apks.mjs /tmp/previous.apk apps/android/app/build/outputs/apk/release/app-release.apk
# with an emulator or device (API 30+) attached; it turns airplane mode on and leaves it on:
APK=apps/android/app/build/outputs/apk/debug/app-debug.apk \
TEST_APK=apps/android/app/build/outputs/apk/androidTest/debug/app-debug-androidTest.apk \
RELEASE_PREVIOUS_APK=/tmp/previous.apk RELEASE_APK=apps/android/app/build/outputs/apk/release/app-release.apk \
RELEASE_TEST_APK=apps/android/app/build/outputs/apk/androidTest/release/app-release-androidTest.apk \
RELEASE_FOREIGN_APK=<the release APK re-signed with another key: apksigner sign --ks other.jks --out …> \
OUT=android-evidence bash scripts/ci/android-offline-acceptance.sh
node scripts/ci/check-off-gates.mjs android-evidence/junit
```

The red path is shown on CI with `LUDEXA_CI_BREAK_ASSET: '1'` in the workflow's `env`: the `build` job deletes a game's view chunk (Tally's `view-*.js`, loaded lazily) from `apps/web/dist` before Gradle packages it, and OFF-08 fails on the dangling reference.

## Verification

| Run | Result |
|---|---|
| Green | [run 49952307482](https://github.com/marinoscar/ludexa/actions/runs/49952307482) (push) and [run 49952315120](https://github.com/marinoscar/ludexa/actions/runs/49952315120) (pull request), commit 9a27dbf: OFF-08 ok (164 web files, 1202 references), 17 instrumented tests passed in 6 runs, the six OFF gates passed, the device rebooted (boot id changed) and stayed offline throughout |
| Red (a removed asset) | [run 49954982974](https://github.com/marinoscar/ludexa/actions/runs/49954982974): `build` failed at OFF-08, `assets/web/assets/index-BOhf1b_E.js references /assets/view-l8EZCUCG.js, which is not in the APK`; the emulator job did not run |

### When Android kills the app for a system process (#73)

On a fresh emulator, Google Play services can stop responding just after boot. Android then kills every process bound to one of its providers, including Ludexa's process (the WebView binds the fonts provider). The instrumentation reports `Process crashed`, although the app threw nothing. The OFF-01 and main runs are repeated **once**, and only when all three hold for that run's own logcat lines:

- the run reported `Process crashed`;
- logcat holds `Killing <pid>:cr.marin.ludexa/… depends on provider … in dying proc …`;
- logcat has no `FATAL EXCEPTION` in Ludexa's process.

OFF-01 is repeated after `pm clear`, so it is again a first launch, with the network still off. The phased seed/verify runs are never repeated. An app crash still fails the job, and the first run's raw output is kept as `<name>.system-killed.txt`.
