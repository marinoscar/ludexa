# web: the Ludexa app

The web app and the code the Android APK bundles: React 19 + MUI + Vite. Playing requires a sign-in with an invited account (#137, docs/decisions/sign-in-required.md): a device that never signed in sees only the sign-in screen. After one sign-in it opens straight into the game library from local data and plays every game offline, with no request on the launch path (VISION §1.1, §4). Sign-in and administration are a separate module that loads only on its own paths.

```bash
npm run dev --workspace=web            # Vite on :5173 (/api proxied to :3000; the games need neither)
npm run test:run --workspace=web       # vitest + jsdom + fake-indexeddb
npm run typecheck --workspace=web
npm run build --workspace=web          # dist/
npm run check:offline-assets --workspace=web   # dist/ loads nothing from another host
npm run e2e:shell --workspace=web      # headful Chromium under xvfb-run (see "End-to-end" below)
npm run e2e:solitaire-board --workspace=web   # the Solitaire board: sizes, rotation, longest column, visual baselines
npm run e2e:solitaire-settings --workspace=web   # the Solitaire settings sheet at 360 px, by keyboard; per profile, across a relaunch
npm run e2e:solitaire-stats --workspace=web   # Solitaire statistics, bests, achievements and reset at 360 px, by keyboard
npm run e2e:pwa --workspace=web        # the offline precache: OFF-09, OFF-10, update, installability
```

## Routes

Path routes (`createBrowserRouter`, `src/routes.tsx`). The same build runs on the web (nginx answers any extensionless path with `index.html`) and in the APK (its local server does the same), so deep links and reloads work in both.

| Path | Page | Module |
|---|---|---|
| `/` | Library: "Pick up where you left off" (Resume), then every game as a card in its own theme | consumer |
| `/games/:gameId` | Game details: description, the game's settings sheet (when it has one), modes, Play or Resume per mode | consumer |
| `/play/:gameId?mode=<mode>` | The game, full-bleed, minimal chrome (back, new game). Without a known mode, the player's preferred one (`GameModule.defaultMode` over their settings, else the first) is written into the address, so a reload returns to the same game | consumer |
| `/stats`, `/achievements` | The active profile's results and unlocks on this device; each game with statistics links to its page, and `/achievements` lists each game's achievements with progress | consumer |
| `/stats/:gameId?profile=<id>&mode=<group>` | A game's statistics (`GameModule.statistics`): filters by profile and mode, the figures, the achievements with progress and earned date, and Reset statistics (asks first; writes only the game setting `stats.resetAt` of that profile). Linked from the game's page | consumer |
| `/profiles` | List, add, rename and switch local profiles | consumer |
| `/settings` | Theme, profile, Account, about/version | consumer |
| `/account` | Settings → Account: sign-in (with `?next=/` from the sign-in screen, it returns to the library afterwards); signed in: backup status, "Sync now", which profiles are backed up, sign out; after the session ended: "Sign in again" (docs/accounts.md) | account (lazy) |
| `/account/settings/...`, `/account/notes` | The EAB per-user settings hub and its pages (tokens, connected apps, notifications, profile, danger zone, ...) | account (lazy) |
| `/admin`, `/admin/settings/...` | Administration: signed in **and** holding an administrator permission (`src/account/adminPermissions.ts`); each page also checks its own | account (lazy) |
| `/login`, `/auth/callback`, `/activate`, `/oauth/*` | Sign-in, device activation, OAuth consent and error | account (lazy) |

Any other path goes to the library.

## Two modules: consumer and account

- **Consumer** (`src/routes.tsx`, `src/shell/`, `src/pages/consumer/`, `src/services/`): the launch path. It imports no API client, mounts no `AuthProvider` and makes no network request. `src/__tests__/consumerNoApi.test.tsx` renders `/`, `/settings`, `/play/test-game`, `/stats` and `/profiles` with `fetch` and `XMLHttpRequest` spied, and proves neither `src/account/AccountApp.tsx` nor `src/api.ts` is even imported until the player opens Settings → Account (on a device that never signed in).
- **Backup sync** (`src/sync/`, `src/services/backup.ts`): on a device where the player signed in, `SyncBoot` imports the sync runtime (and with it `src/api.ts`) in the background, 1.5 s after the first render and when the browser is idle; nothing waits for it and a failure only changes the status Settings shows. See [docs/accounts.md](../../docs/accounts.md).
- **Android** (`src/native/`, `src/sync/nativeTransport.ts`, `src/account/NativeAccountApp.tsx`, #14): when the APK's `ludexaNative` bridge is present, Settings → Account is `NativeAccountPage` (sign-in through the system browser, the token held natively) and backup syncs through the bridge; the EAB account module is never loaded there. See [docs/accounts.md](../../docs/accounts.md), "Android".
- **Account** (`src/account/AccountApp.tsx`, loaded with `React.lazy` by `src/account/AccountGate.tsx`, the router's catch-all): the EAB starter app, unchanged in substance: `AuthProvider`, the identity pages, the platform shell, the two settings hubs (`src/config/`), the admin pages and the optional slices (`src/slices/`, set up when the module loads). Only it and the backup sync runtime import `src/api.ts`. The packaged per-user cards point at `/settings/...`; `src/config/accountPaths.ts` (`underAccount`) moves them under `/account/settings/...`.

## The consumer shell

`src/shell/ConsumerShell.tsx`: the Ludexa lockup, the five destinations (`src/shell/navigation.ts`) in the top bar from 600 px and in a bottom bar below it (both are in the page; CSS shows one, so nothing flashes), a skip link, a visible focus ring (`focusStyles`), 48 px targets and the quiet status chip (`src/shell/StatusChip.tsx`). The play page has its own minimal chrome in the game's colours.

## Services (`src/services/`)

| Module | What |
|---|---|
| `appStore.ts` | `openAppStore(): Promise<{ store, health, defaultProfile }>`: the one `LocalStore` (Dexie), opened lazily; `ensureDefaultProfile()` silently; `requestPersistentStorage()` in the background. If IndexedDB can't be used, a memory store with `health: 'unavailable'` (games still play). `setLocalStoreFactory(f \| null)` for tests. |
| `profiles.tsx` | `<ProfilesProvider>` and `useProfiles()`: `{ store, health, profiles, activeProfile, dataVersion, switchProfile, createProfile, renameProfile, touch }`. The active profile id is the global setting `ludexa.activeProfileId`. `useActiveProfile()`. |
| `saveStore.ts` | `createSaveStore(store): SaveStorePort`, the SDK's save port over local storage (below). |
| `envelope.ts` | The session state envelope: `{ envelope: 1, game, meta: { gameVersion, activeMs, startedAt } }`. |
| `resilientSaveStore.ts` | `createResilientSaveStore(primary, onDegraded)`: the first storage failure (not a revision conflict) moves the session to memory and calls `onDegraded` once; play continues. |
| `settingsPort.ts` | `loadSettingsPort(store, profileId, gameId, onError?)`: the SDK's synchronous `SettingsPort`, preloaded. `game.<gameId>.<key>` is stored in the game scope as `<key>`; other keys (`ludexa.*`) in the profile scope. |
| `playSession.ts` | `openPlaySession({ game, store, profileId, mode, onStorageFailure?, onSnapshot? })`: settings, save store, controller, `start()` (starts are queued, so two quick mounts resume one save instead of dealing two). |
| `gameViews.ts` | `loadGameView(game)` (cached) and `preloadGameViews()`: the library warms every game's view and the Latin font faces when idle. |
| `sessions.ts` | `useActiveSessions(gameId?)`: the active profile's active sessions, newest first; unreadable saves are quarantined (kept, never deleted) and reported in `setAside`. `playPath(gameId, mode?)`. |
| `statistics.ts` | `loadStatistics(store, profileId, game)` (results, reset time and stored unlocks → `{ statistics, achievements, resetAt, results }`; a stored unlock counts as earned at the earlier of its date and the derived one), `recordAchievements(store, profileId, gameId, achievements)` (stores each earned one once, dated by its result), `syncAchievements(store, profileId, game)` (the play page calls it when a game is finished; never throws), `resetStatistics(store, profileId, gameId, now?)`, `loadResultsSummary(store, profileId, game)` (the library card's line, `GameModule.resultsSummary`). |
| `status.ts` | `useOfflineStatus()`, `setPrecacheSource(source)`, `usePendingSync()`, `setPendingSyncSource(source)`, `createStatusSource(initial)` (below). |

### How a save maps to local storage

| SDK `StoredSave` | `@ludexa/local-storage` `GameSession` |
|---|---|
| `id`, `profileId`, `gameId`, `mode`, `seed`, `saveSchemaVersion`, `revision` | the same fields |
| `state` | `state.game` |
| `gameVersion`, `activeMs`, `startedAt` | `state.meta` (the session record has no field for them) |
| `status` | `status` (`corrupt` reads as `abandoned`) |
| `updatedAt` | `updatedAt` (ISO → epoch ms) |

- `loadActive(profileId, gameId, mode)`: the newest active session of that mode.
- `save(save, expectedRevision)`: `0` (or none, and absent) creates the session; otherwise `saveSession` with `expectedRevision`. Local storage's `ConflictError` becomes the SDK's `RevisionConflictError`.
- `finish(sessionId, status)`: closes an active session; a no-op when `recordResult` already closed it.
- `recordResult(result)`: outcome from `result.result.outcome` (`won`, `lost`, `abandoned`; a result without one is `won`), `score` and `moves` when the result has them, `activeTimeMs` from the SDK's `activeMs`, `data: { gameVersion, result }`. The local result id is a UUID chosen by local storage; one result per session makes a retry record nothing.

### Status hooks (for #9 and #22)

- `useOfflineStatus()` → `{ kind, label, description }`: `Offline ready` only when storage is usable **and** the precache source reports `true`; `Saved on this device` when storage is usable; `Not saving` when it is not. Never an error colour or dialog. The PWA (#9) calls `setPrecacheSource({ get, subscribe })` with its precache state (`true`, `false` or `null` for unknown).
- `usePendingSync()` → the pending count, or `null` (shown only when not `null`). `src/services/backup.ts` plugs it in while this device backs up with an account, and removes it on sign-out.
- `useBackupView()` → `{ account, status }`: the device's account (id and name, never a token) and the sync status; `backupSummary(view)` is the Account row's one line in Settings ("Sign in again to keep playing" after the session ended).

## How a game is mounted

The registry (`@ludexa/game-registry`) lists every bundled game. `/play/:gameId` finds the module, loads its view (`module.loadView()`, cached) and opens a session (`openPlaySession`): it loads the profile's settings, picks the mode and a new deal's options with the SDK's `newGameSetup` (the game's `defaultMode` and `defaultOptions(mode, settings)`), and `controller.start()` resumes the active save of the profile, game and mode, or deals a new game with those options. The page renders `<View state dispatch services theme manifest activeMs onNewGame />` with the snapshot's state, `dispatch` going to `controller.dispatch`, `services` from `createGameServices` and the manifest's own theme. `visibilitychange` calls `background()`/`foreground()` (saves and pauses the active-time clock); `pagehide` saves and flushes; leaving the page saves. "New game" abandons the current session and deals another, with the settings as they are then; a view's `onNewGame({ mode })` (a settings sheet's "Play Draw 3 now") opens that mode instead and keeps this mode's game saved. The game's page opens the game's settings sheet (`loadSettingsView`) in a modal over the profile's settings (`loadSettingsPort` and `createGameSettings`); it changes no game in progress. When the game would count a played attempt as not won (`module.abandonResult(state)` is not null), "New game" asks first, `controller.abandon({ result })` records that result once, and a brief, neutral line says "Last game ended without a win: Draw 1 · 24 moves · 3:05." (#24). The view also gets `onRestart({ seed, options })` (a new session dealing the same seed with the game's own options: Restart this deal), `onExit` (back to the library) and `pastResults()` (the profile's results of this game recorded before this session, read from local storage and mapped by `toResultRecord` in `services/saveStore.ts`). A module with `showsResults` (Solitaire) shows its own results screen, so the page shows no "Game over" bar for it. A storage failure shows "Progress can't be saved on this device right now" and play continues in memory.

## End-to-end (`e2e/shell.e2e.mjs`)

Headful Chromium (never headless), Playwright from the require path (`NODE_PATH`), against `vite preview` on port 5310 (or `BASE_URL`). Every request to `/api` is aborted and counted (must be 0). Each browser context is signed in first (`e2e/signed-in.mjs`, `signInDevice`: the device's account record, no server). At 360, 390, 768, 1024, 1440 px and 640x360 / 844x390 landscape it plays Tally, leaves, resumes once and finishes; checks no horizontal overflow, no clipped navigation or status text, 48 px targets, and that the result was recorded once. Then, offline after the first load, it navigates the SPA and plays a whole game; checks that a device that never signed in sees only the sign-in screen, whose Sign in opens `/account?next=%2F` asking for sign-in with the API unreachable, and `/admin` without a session leaves administration; and measures the cold start (navigation start to the `ludexa:library-interactive` mark, CPU throttled 4x, median of `COLD_RUNS`, first visit and repeat launch). Screenshots and `results.json` go to `SHOTS_DIR` (default `e2e/results/`, git-ignored).

```bash
npm run build --workspace=web
NODE_PATH=/path/to/node_modules npm run e2e:shell --workspace=web
```

A cold reload with the network off is the PWA e2e's job (below).

## The PWA: offline precache and "Offline ready" (#9)

The installed web app plays every game with no connection after its first load (VISION §3.2). One service worker, `/sw.js`, built from `src/sw.ts`, does it, beside the Web Push handlers of the notifications slice (same worker, same scope; the platform's handlers are registered on it unchanged).

| File | Role |
|---|---|
| `build-config/precache.ts` | `createPrecacheManifest(dist)`: every file of the build (the shell, every lazy chunk of every registered game, every font subset, icons, the web app manifest) except `sw.js`, `build-info.json` and maps; `version` is a hash of every path and its contents. `vite.config.ts` writes `/sw.js` after the rest of `dist/`, with the manifest prepended (`self.__LUDEXA_PRECACHE__ = {...}`). |
| `src/pwa/precacheWorker.ts` | The worker's half. **Install** fetches every URL (bypassing the HTTP cache) into `ludexa-precache-<version>`; one failure fails the install, so the previous version keeps serving and the browser retries later; a complete cache gets a completion marker. **Activate** follows only a complete install (atomic switch), keeps the previous complete cache (a page still open on the old version, a game in progress, keeps loading its own chunks) and deletes older and incomplete ones. **Fetch**: navigations get the cached `index.html`, precached files come from the cache, everything falls back to the network; never `/api`, `/.well-known/`, `/sw.js`, another origin or a non-GET. |
| `src/pwa/precacheStatus.ts` | The page's half, started by `main.tsx` (production builds only; nothing in the launch path waits for it). It registers `/sw.js`, asks the active worker for its manifest and checks **in Cache Storage itself** that every URL is there, then calls `setPrecacheSource` with the result. It checks again when a worker activates, when the page becomes visible and when the device comes back online; an evicted cache is reported at once and refilled by the worker when online; Cache Storage denied is `false`. |

"Offline ready" therefore means: the active version's cache was verified complete **and** local storage is usable (`services/status.ts`). Storage denied shows "Not saving"; an incomplete or evicted cache shows "Saved on this device". Nothing is ever deleted from local storage by the precache.

**Updates.** A new build is a new version: the browser sees a new `/sw.js`, the new worker downloads the whole new version beside the old one and activates only when it is complete. An open page is not reloaded and keeps playing (its chunks are still cached); the next launch runs the new version. No update prompt.

**Android.** The APK serves its bundled `dist/` itself (`apps/android`, E01.8) and never needs the worker: on the app-local origin (`appassets.androidplatform.net`) the page registers nothing for the precache and reports it complete (every file is in the APK), and a worker registered there anyway (the notifications slice) caches and intercepts nothing, so an APK upgrade is never served stale files.

**CSP.** The page's meta CSP (`font-src`, `img-src`) is unchanged; the platform's header allows the worker (`worker-src 'self'`) and its same-origin fetches (`connect-src 'self'`). The e2e serves the build with that header.

**Dev server.** Its `/sw.js` has no manifest: it caches and intercepts nothing, and the page does not start the precache in dev.

## PWA end-to-end (`e2e/pwa.e2e.mjs`)

Headful Chromium, Playwright from `NODE_PATH`, against `dist/` served by the script's own server (SPA fallback, the platform's production CSP header from `infra/nginx/csp.conf`, `/sw.js` not cached), which it can take down (every connection destroyed) and switch to a second build. "Offline" is the browser context offline **and** the server down. Every `/api` request is refused and counted.

1. First load with one file delayed 2.5 s: the status is not "Offline ready" while it downloads, and when "Offline ready" appears every URL of `dist/sw.js`'s manifest is in Cache Storage. Timing in `results.json`.
2. OFF-09: offline, HTTP cache cleared, a cold launch opens the library, opens every registered game (never opened before), plays Tally to the end and opens a deep link; nothing reaches the server.
3. Installability: Chrome's own check (`Page.getInstallabilityErrors`, as Lighthouse) on a regular profile reports no error.
4. OFF-10 eviction: caches deleted while offline: the status leaves "Offline ready" at once and the saved game is still there; back online, the cache is refilled and "Offline ready" returns; the game resumes.
5. OFF-10 storage denied (IndexedDB refused): a sign-in could not be remembered (#137), so the app shows "Ludexa can't store anything in this browser" with how to fix it; never "Offline ready", no game.
6. Failed precache (one chunk answers 500): never "Offline ready"; once fixed and online, the install is retried and "Offline ready" appears.
7. Update across two builds (B: build A with a changed `index.html` and so a new version): with a game in progress, B is precached and activates; the open game is not reloaded and keeps playing; both caches exist; the next launch, offline, runs B and resumes the game.

```bash
npm run build --workspace=web
NODE_PATH=/path/to/node_modules npm run e2e:pwa --workspace=web
```

**Against a deployment** (#16): `BASE_URL=https://<address>` runs steps 1 to 3 against that origin as it is served (its nginx and CSP, its `/sw.js` and precache manifest), from a clean browser profile, and skips 4 to 7, which must break or swap the server. "Offline" is then the browser context offline (the deployment stays up), and "nothing reached the network" counts every request the service worker did not answer. No `dist/` is needed. The deploy runbook ([docs/runbooks/deploy.md](../../docs/runbooks/deploy.md)) runs it after every deploy.

```bash
BASE_URL=https://<address> NODE_PATH=/path/to/node_modules npm run e2e:pwa --workspace=web
```

## End-to-end: the Android account page (`e2e/native-account.e2e.mjs`)

Headful Chromium against `vite preview` (port 5314) with a fake `ludexaNative` port whose state lives in the script (`exposeBinding`); every `/api` request is aborted and counted (must be 0). Sign in shows the code and asks the native side to open the browser; after approval Player 1 is backed up through the bridge; with the session expired, no network and the backend down, Tally plays to the end with no dialog and Settings says so in one line; Sign in again recovers; Sign out keeps every game. Screenshots and `results.json` go to `e2e/results/native-account/`.

```bash
npm run build --workspace=web
NODE_PATH=/path/to/node_modules npm run e2e:native-account --workspace=web
```

## Solitaire board end-to-end (`e2e/solitaire-board.e2e.mjs`)

Headful Chromium (never headless) against the Vite dev server on port 5311 (or `BASE_URL`), which also serves the board harness `e2e/solitaire/harness.html` (the real view on a fixed position; never part of the build). The page's random seed is pinned (`crypto.getRandomValues` on a one-element `Uint32Array`), so the deal is the same every run; every `/api` request is aborted and counted (must be 0). At 360 × 640, 640 × 360, 390 × 844, 844 × 390, 768 × 1024, 1024 × 768, 1024 × 1366, 1366 × 1024, 1440 × 900, 900 × 1440 and a foldable's 673 × 841 and 280 × 653, in the light and the dark shell: the library offers Solitaire (at 360), the play route draws 13 piles, nothing scrolls, every card is inside the screen with height `round(width × 1.4)`, bar buttons are at least 48 px, and at 360 px the rank is at least 16 px and the suit 14 px within the card's top 24 px. Then it resizes one game through landscape, fold and desktop sizes (same cards in the same piles) and reloads (the same deal resumes), and checks the longest column (six face-down cards under a 13-card run) fits 360 × 640 under the shell's header with strips of at least 24 and 4 px. Visual baselines: `e2e/baselines/solitaire/{360x640,768x1024,1440x900}-{light,dark}.png`; a screenshot with more than 0.5 % of its pixels off by more than 24 in a channel, after a 3 × 3 blur (text is hinted differently on another machine) and a 1 px anti-aliasing tolerance, fails. `UPDATE_BASELINES=1` rewrites them (after a deliberate visual change). Screenshots and `results.json` go to `SHOTS_DIR` (default `e2e/results/solitaire/`).

```bash
NODE_PATH=/path/to/node_modules npm run e2e:solitaire-board --workspace=web

## Solitaire play end-to-end (`e2e/solitaire-play.e2e.mjs`)

Headful Chromium (never headless) against the Vite dev server on port 5313 (or `BASE_URL`) and the board harness (`?tapToMove=0`, `reducedMotion=1`, `letterShortcuts=0` set the game's interaction settings; `window.__solitaire` holds the game, `dispatch`, `playHint()` and the view's `tapAction`/`unitAt`). Every request that leaves the dev server, or goes to `/api`, is refused and counted (must be 0). On a phone (390 × 844, touch) and a desktop (1440 × 900, mouse): tap-to-move by 4.2 and its announcement, a tap on the stock, an illegal tap (no move, a shake, "No move for …"), Undo (button and Z), Hint (the ring, `hintsUsed` + 1 per hint, Esc), a legal drag with outlined targets and an illegal drop that returns home, long-press or right-click then a tap to place, double-tap or double-click to the foundation (tap-to-move off) and the ignored second tap (tap-to-move on), 40 fast taps during animations (52 different cards, every column drawn), and the focused pile's label. Reduced motion, by the OS setting and by the game's switch: no animation moves a card (fades and outline flashes only) and a moved card is in place at once; without it, the card travels. Then the scripted winning deal (`games/solitaire/test/fixtures/winning-game.json`) is won three times: by touch taps only (long-press for a move tap-to-move would not choose), by mouse drags only (the stock clicked) and by the keyboard only (Tab, arrows, Enter, D). Last, auto-finish and the results screen (#24), from the harness's `?position=finish&past=1` (the scripted win up to where Finish is offered, with two earlier wins): at 360 × 640 and 390 × 844 (touch) and 1440 × 900 (mouse), Finish wins at once (one action per card, all 52 on the foundations before anything moves), the cards travel up one by one, the win is announced in the assertive region, a tap skips the celebration, and the results dialog fits the width (no horizontal scroll, three 48 px actions, no text under 13 px, focus on its heading) with time, moves, best and streak; Restart this deal, Back to library and New game reach the host (`window.__solitaire.restarts`, `exits`, `newGames`). Skipping the playback gives the same final game and score as watching it; `autoFinish=always` finishes by itself; with reduced motion the cards fade, none travels and there is no celebration. Screenshots and `results.json` go to `SHOTS_DIR` (default `e2e/results/solitaire-play/`).

```bash
NODE_PATH=/path/to/node_modules npm run e2e:solitaire-play --workspace=web
```

## Solitaire settings end-to-end (`e2e/solitaire-settings.e2e.mjs`)

Headful Chromium (never headless) against the Vite dev server on port 5315 (or `BASE_URL`), the whole app on a 360 × 740 touch phone. Every request that leaves the dev server, or goes to `/api`, is refused and counted (must be 0). On the game's page, the **Solitaire settings** button opens the game's settings sheet (`GameModule.loadSettingsView`) in a modal: no horizontal overflow at 360 px, every control inside the screen and at least 48 px tall, focus starts on Close, and the keyboard alone changes Draw 3 and Vegas (arrows in a radio group), the timer and hints (Space), the Ocean table (arrows) and the left-handed layout (Space), with a visible focus ring; Esc closes it and focus returns to the button. The library's Play then opens Draw 3, Vegas (−52 points), with no timer, no Hint button, the Ocean table and the stock on the right; a reload resumes the same game with the same settings. In the game's menu, choosing Draw 1 says it applies to the next game and leaves the table, the moves and (after a reload) the Draw 3 game alone, until **Play Draw 1 now** opens a Draw 1 deal. A second profile, added on the Profiles page (Add makes it the active profile in one update, so the test waits for that state rather than for a Switch button; #56), plays with the defaults, and the first keeps its own. Screenshots and `results.json` go to `SHOTS_DIR` (default `e2e/results/solitaire-settings/`).

```bash
NODE_PATH=/path/to/node_modules npm run e2e:solitaire-settings --workspace=web
```

## Solitaire statistics end-to-end (`e2e/solitaire-stats.e2e.mjs`)

Headful Chromium (never headless) against the Vite dev server on port 5316 (`PORT`, or `BASE_URL`), the whole app on a 360 × 740 touch phone. Every request that leaves the dev server, or goes to `/api`, is refused and counted (must be 0). After the first launch it seeds the app's own IndexedDB through the app's modules (four invented Draw 1 results, W L W W, a saved endgame, and Player B with one win). The library card shows "Draw 1 · Standard: best 650 · streak 2". Finishing the endgame shows the results screen with the faster win and the fewer moves flagged, a 3-game streak and the achievement this game earned (Hat trick); every earned achievement is stored once, dated by its result. From the game's page, by the keyboard, the statistics page fits 360 px (no horizontal overflow, every control inside the screen and at least 48 px tall, no text under 12 px) and shows the numbers; the mode and profile filters change by the keyboard; Reset statistics opens on Cancel, Esc cancels, Reset counts from zero, and no result, save, achievement or other profile's data is touched; a relaunch keeps it all. Screenshots and `results.json` go to `SHOTS_DIR` (default `e2e/results/solitaire-stats/`).

```bash
NODE_PATH=/path/to/node_modules npm run e2e:solitaire-stats --workspace=web
```

## End-to-end: backup with a revoked session (`e2e/backup.e2e.mjs`)

Headful Chromium against `vite preview` (port 5312), with a fake API served by Playwright's request routing (no server, no OAuth provider, no real account). Signed in, Settings → Account links Player 1 after explaining what is uploaded and backs up its finished game; then every refresh and sync answers 401 (revoked). After a reload, Tally starts, plays to the end and saves; no dialog appears and nothing navigates to a sign-in page; the next library visit asks to "Sign in again to keep playing" and Account offers "Sign in again"; both games are kept. Screenshots and `results.json` go to `e2e/results/backup/`.

```bash
npm run build --workspace=web
NODE_PATH=/path/to/node_modules npm run e2e:backup --workspace=web
```

## End-to-end: invited players, against the real API (`e2e/players.e2e.mjs`)

The whole "invited players only" path (epic #134), with the real API on a migrated PostgreSQL and a headful Chromium against `vite preview` (port 5314, `/api` proxied to the API on 3000, which the script starts).
- The owner invites Player A.
- Device 1: the sign-in screen; Player A signs in through the API's test sign-in, which sets the refresh cookie as Google's callback does; the library opens. A game is played and backed up, another is played offline and backed up once online.
- The owner deactivates Player A: the game in progress keeps playing, the next library visit asks to sign in again, and every result stays on the device.
- The owner reactivates Player A; device 2 signs in and has Player A's games.

Screenshots and `results.json` go to `e2e/results/players/`. CI runs it in the database tier.

```bash
npm run build --workspace=api && npm run build --workspace=web
# with the API's environment (the CI env: block) and a migrated, seeded database:
NODE_PATH=/path/to/node_modules npm run e2e:players --workspace=web
```
