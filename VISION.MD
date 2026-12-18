# Ludexa — Product Vision and Engineering Direction

**Status:** Initial product and architecture specification; implementation not started  
**Repository:** [marinoscar/ludexa](https://github.com/marinoscar/ludexa)  
**Foundation:** [EnterpriseAppBase (EAB)](https://github.com/marinoscar/EnterpriseAppBase)  
**Tagline:** Your games. Your rules. Anywhere.

## 1. Vision

Ludexa is a personal, family-friendly library of high-quality classic games that is available anywhere, without advertisements, unnecessary interruptions or dependence on an internet connection. The owner should be able to add games continuously without installing separate apps or operating separate backends.

The first release contains Solitaire and Bingo. These intentionally exercise different game patterns: a deterministic card-based puzzle with persistent state, and a randomized game with timed events, multiple boards, audio and optional simulated opponents.

The long-term product is one application, one game library, one consistent user experience and one optional cloud service. The Android APK and web application share the same HTML5/TypeScript game implementations.

### 1.1 Non-negotiable product promises

1. **Offline by design, after one sign-in:** a device signs in once, online, to the owner's server (owner decision 2026-12-18, epic #134). From then on, the APK and the PWA launch and play every bundled game in airplane mode.
2. **No runtime server dependency:** all game rules, random number generation, AI opponents, scores, settings, achievements, assets and game saves operate on-device.
3. **No advertising:** no ads, sponsored interruptions, monetized lives, mandatory subscriptions, third-party ad SDKs or behavioral tracking.
4. **Invited players only:** playing requires an account the owner invited (the allowlist). Each player signs in with their own account. Their stats, saves and achievements belong to that account and follow it across devices. A session lasts 365 days, renewed by use. A removed player's devices lock the next time they are online, and their local data is kept. See [docs/decisions/sign-in-required.md](docs/decisions/sign-in-required.md).
5. **No interruption:** an API outage, failed sync, update availability or unreachable VPS must not block, reset or pause gameplay. A revoked session takes effect only outside a game, at the next visit to the library.
6. **One library:** adding a game must require a new module and registration, not a new APK package, backend or rewrite of existing games.
7. **Data ownership:** local data is readable and exportable; cloud copies are optional and self-hosted. Users can play without uploading anything.
8. **Durable progress:** normal app restarts, device reboots and signed in-place upgrades preserve saved games, statistics and preferences.
9. **Security and privacy:** maintain EAB's security boundaries, request only justified Android permissions, never collect unrelated device data.
10. **Same game behavior everywhere:** Android and browser use the same game engine, validation, scoring and save format.

### 1.2 Scope and non-goals

Initial scope is Android and responsive desktop/mobile browsers, including an installable PWA; offline single-player games; local profiles; shared UI, statistics and persistence; optional synchronization and self-hosted releases.

iOS, remote multiplayer, local-network multiplayer, public leaderboards, user-generated game code, dynamic downloadable game plugins and app-store distribution are later decisions. Bingo is recreational: no real-money gambling, wagering, purchasable chips, cash prizes or payment flows. An offline game may simulate opponents, but they must be clearly labeled as simulated.

## 2. Architecture and EnterpriseAppBase strategy

### 2.1 Use EAB as the application foundation

EAB is the starting point, not merely a reference project. Use its current `starter/` and published `@marinoscar/platform-*` packages. Avoid copying the full EAB source or duplicating mature platform infrastructure.

Relevant upstream references:

- [EAB README and starter workflow](https://github.com/marinoscar/EnterpriseAppBase/blob/main/README.md)
- [EAB starter](https://github.com/marinoscar/EnterpriseAppBase/tree/main/starter)
- [EAB extension guidance](https://github.com/marinoscar/EnterpriseAppBase/blob/main/docs/EXTENDING.md)
- [Native companion architecture](https://github.com/marinoscar/EnterpriseAppBase/blob/main/docs/specs/native-companion-architecture.md)
- [Android release runbook](https://github.com/marinoscar/EnterpriseAppBase/blob/main/docs/runbooks/android-release.md)
- [Android platform core](https://github.com/marinoscar/EnterpriseAppBase/tree/main/packages/platform-infra/android/platform-core)
- [Hexactra Android implementation](https://github.com/marinoscar/hexactra/tree/main/console/apps/android)

| Capability | Approach |
| --- | --- |
| Product identity and branding | Reuse EAB's shared identity configuration and rename tooling. |
| React, MUI and Vite | Reuse the frontend foundation; create a game-first shell, not an enterprise dashboard. |
| Backend | Reuse EAB NestJS/Fastify, Prisma, PostgreSQL, API contracts and migration conventions. |
| Authentication | Reuse EAB identity/OAuth and device-flow patterns only for optional cloud functionality. |
| Authorization and administration | Reuse EAB RBAC, allowlisting and administration for cloud resources, not local play. |
| CLI and deployment | Reuse EAB CLI composition, self-hosted Docker/Nginx, environment management and doctor where applicable. |
| Android | Reuse identity, Gradle, signing, version metadata, APK publishing and update components; implement a separate bundled launcher. |
| Backups and storage | Reuse server-side backup, restore and object storage where useful for APKs and cloud data. |
| Observability | Reuse opt-in/appropriate server diagnostics; no ad/behavioral telemetry or mandatory device analytics. |
| Tests and release tooling | Reuse conventions and CI, extending them for offline integration and game logic. |

Enable only the EAB slices needed for the product. AI services, workers, enterprise workflows and unused administrative features should not be shipped or initialized merely because they are available. Do not mount a globally authenticated EAB route or bootstrap sequence around the game shell. EAB's server-oriented initialization must not be a launch dependency.

Example bootstrap, from the current EAB checkout (verify upstream commands and versions before execution):

```bash
npm ci && npm run build:packages
node scripts/new-project.mjs create --dir ../ludexa-bootstrap --name "Ludexa" --repo marinoscar/ludexa --cli ludexa
```

Generate into a temporary directory, review and integrate into the existing Ludexa repository on a branch, preserving its Git history and these documents. Never blindly overwrite this repository or its origin. Pin compatible EAB versions and commit the dependency lockfile.

### 2.2 Introduce an explicitly separate Android runtime

EAB's current Android companion runs a Trusted Web Activity (TWA) against a configured HTTPS server. The current [TwaLauncher](https://github.com/marinoscar/EnterpriseAppBase/blob/main/packages/platform-infra/android/platform-core/src/main/kotlin/io/github/marinoscar/platform/android/core/twa/TwaLauncher.kt) routes an unconfigured device to a setup screen. Its [NoEmbeddedBrowserTest](https://github.com/marinoscar/EnterpriseAppBase/blob/main/apps/android/app/src/test/kotlin/com/enterpriseapp/android/NoEmbeddedBrowserTest.kt) explicitly prohibits WebView and JavaScript bridge APIs in the reference app.

This design is appropriate for connected products such as Hexactra. It is not appropriate for Ludexa's guaranteed first-launch offline requirement.

**Decision:** create a distinct bundled-runtime variant using AndroidX WebViewAssetLoader (or an equally secure packaged HTML runtime if engineering validation demonstrates a compelling reason). Keep the existing TWA variant and its security regression tests unchanged. Do not weaken the prohibition on embedded browsers or unrestricted bridges for connected EAB applications.

Proposed EAB runtime modes:

| Mode | Startup | UI source | Existing products |
| --- | --- | --- | --- |
| TWA / connected | Configured server | Remote HTTPS web app | Preserve current behavior |
| Bundled / local-first | Native launcher, no server setup | APK-local compiled assets | Ludexa and future offline products |

Reusable bundled runtime capabilities should eventually live upstream in EAB. First prove the smallest viable vertical slice in Ludexa or an EAB feature branch, then upstream generic functionality with its own tests, release it as a pinned dependency, and integrate it. Do not delay the first game release by trying to construct a universal offline platform before validating actual use cases. Any upstream changes require a separate EAB PR; this repository's work must not silently modify other products.

### 2.3 Runtime topology

```mermaid
flowchart TB
    subgraph Client["Local execution: no network required"]
        Shell["Ludexa shell and profiles"]
        Registry["Build-time game registry"]
        Solitaire["Solitaire"]
        Bingo["Bingo"]
        Future["Future games"]
        SDK["Game SDK: lifecycle, saves, score, audio, achievements"]
        Store["Transactional local store"]
        Outbox["Durable sync outbox"]
        Shell --> Registry
        Registry --> Solitaire
        Registry --> Bingo
        Registry --> Future
        Solitaire --> SDK
        Bingo --> SDK
        Future --> SDK
        Shell --> SDK
        SDK --> Store
        Store --> Outbox
    end
    Outbox -. "Optional authenticated HTTPS" .-> Sync["EAB-based sync API"]
    Sync --> Postgres["PostgreSQL"]
```

The server is not part of the gameplay execution path. The game registry, local store and SDK must function without constructing an authenticated API client. A sync failure is isolated from local transactions and UI rendering.

### 2.4 Technology baseline

- HTML5, CSS, TypeScript in strict mode, React, Vite and npm workspaces. Use the Node version supported by the pinned EAB release (the reviewed EAB uses Node 24).
- MUI/EAB components for navigation, dialogs, settings and accessible controls; game-specific DOM/CSS or Canvas rendering as appropriate. Avoid a mandatory heavyweight game engine; evaluate Phaser only for games that genuinely need it.
- Kotlin and Gradle for a thin Android shell. Maintain one web build shared with the PWA; platform-specific adapters, base URLs and packaging are allowed, duplicate game engines are not.
- SQLite for durable Android data and IndexedDB (e.g., Dexie) for browser data, behind a common asynchronous repository interface. A short first milestone may use IndexedDB in Android to validate the shell, but durable SQLite and migration/bridge tests are the target before production release.
- NestJS/Fastify and Prisma/PostgreSQL for optional cloud APIs. Pin dependencies and document any departure from EAB standards.

## 3. Offline runtime: implementation requirements

### 3.1 Android

- Build the complete Vite production output before Gradle assembles an APK. Package `index.html`, all lazy-loaded chunks, CSS, fonts, SVGs, cards, images, sounds, translations, game definitions and workers as APK assets. No runtime CDN, analytics, external fonts, remote JS imports, download-on-first-play or streaming audio.
- Open a stable app-local HTTPS origin (for example, `https://appassets.androidplatform.net/assets/web/index.html`) using WebViewAssetLoader. Keep the origin stable across application upgrades so any origin-scoped data survives.
- Use routing that supports local assets and deep links (hash routing or a controlled local SPA fallback). Validate cold starts, refresh, back button and process recreation.
- No required server URL configuration. Optional cloud settings and pairing are accessible from Settings after local startup.
- Only approved API origins may be used for optional network operations. Block remote top-level navigation in the game WebView; open legitimate external links or OAuth in the system browser, not a privileged game context.
- Disable unnecessary file/content access, mixed content and cleartext traffic. Apply restrictive CSP and navigation rules. Do not enable WebView debugging in release builds.
- A SQLite/native bridge, if used, must be narrow, typed, origin-restricted, schema-validated and limited to explicitly permitted operations. Prefer origin-scoped AndroidX messaging with a trusted local origin; no general-purpose JavaScript execution, arbitrary filesystem access, arbitrary native calls or permissive `addJavascriptInterface`. If a secure bridge cannot be established, use a safer persistence alternative and document the trade-off.
- Handle Android lifecycle, backgrounding, orientation/fold changes, audio focus, display insets and restoration after OS process death. Save meaningful moves immediately, not only on exit.
- Keep update checks asynchronous and optional. Install updates under the same application ID/signing key with increasing version codes. No forced upgrade screen in front of gameplay.

### 3.2 Browser / PWA

- Serve the same application over HTTPS; provide manifest, icons, installability and service-worker caching.
- Precache the complete versioned asset manifest, including lazy chunks for every released game, fonts, audio and offline shell. Avoid relying on an initial visit to each individual game to cache it.
- Report "Offline ready" only after required assets are successfully cached and local storage is usable.
- Activate a new cached version atomically; do not mix incompatible chunks across releases or interrupt an active game. Retain an old cache until the replacement is complete.
- Persist data in IndexedDB with migrations and transactional writes; request persistent storage when appropriate, but handle denied persistence/quota errors gracefully.
- Browser first use must download the application; offline availability depends on retained caches and browser storage. Private browsing, browser data clearing, quota eviction and OS policies can remove content. Do not advertise browser offline availability as unconditional.
- Android uses packaged assets as its runtime source; service worker caching must not become a prerequisite for Android startup.

### 3.3 Definition of completely offline

After installation of a valid Android APK, any included game can be started, played, completed, saved and resumed without ever reaching the network. A user can keep playing for months or years with no account, no active session, no clock-based server entitlement and no backend.

The promise excludes installation itself, obtaining new releases, cloud sign-in, transferring data to other devices, and remote multiplayer. Uninstalling, clearing app data or device loss can remove unsynchronized data; offer local export/import and optional cloud backup. Local-network multiplayer, if later implemented, may require LAN connectivity but not internet access.

## 4. Product UX and design direction

### 4.1 Experience principles

Ludexa must feel like a polished, consumer gaming application rather than an EAB administration portal. Use shared platform primitives without inheriting dashboard-heavy visual patterns. Favor instant access, large interactive surfaces, visual clarity, responsive motion and minimal navigation.

- Default launch opens the game library immediately. First-run onboarding is optional and dismissible; no account wall.
- Recent game and resumable progress receive priority. Starting a new game with an unfinished save requires clear confirmation or a non-destructive separate session.
- Keep active gameplay immersive: minimal top chrome, full usable board, quick access to undo/hint/pause/settings, no modal interruptions for updates or connectivity.
- No loud "offline" errors. A subtle status in library/settings may show offline-ready, pending sync or last successful sync. In-game network status is hidden unless relevant to a user-initiated online operation.
- Support dark and light modes, an optional system theme, high-contrast game surfaces, configurable card backs/table designs and consistent typography.
- Use polished locally bundled art and audio; document licenses and provenance for all third-party assets. Do not copy copyrighted commercial game branding or assets.
- Animations should be purposeful and interruptible. Respect reduced motion, allow sound/haptics to be disabled and never block game logic on animation completion.
- Support keyboard, mouse, touch, accessible screen-reader labels, visible focus, color-independent cues and at least 48dp-equivalent touch targets where practical.
- Target fast local cold start (initial goal: interactive library within 2 seconds on a representative modern Android device, measured in release builds), fluid interaction and no unnecessary network waits.

### 4.2 Navigation and screens

| Surface | Requirements |
| --- | --- |
| Game library / home | Responsive game cards, Play/Resume, recent games, favorites, game search/filter as library grows, clear local availability. |
| Game details | Rules, modes, personal best, resume/new game, accessibility and difficulty options. |
| Game screen | Full-screen game board with adaptable controls, score/timer where relevant, pause and safe navigation. |
| Results | Win/loss/result, score breakdown, personal best, earned achievements, replay/new game, return to library. |
| Statistics | Per-game and all-game histories, wins/losses, streaks, play time, filters by local profile; meaningful statistics differ per game. |
| Achievements | Local unlocks, progress and earned dates; no network gating or manipulative engagement prompts. |
| Profiles | Create/select local profiles offline; optional account linking with explicit data ownership choices. |
| Settings | Themes, sound, haptics, accessibility, storage/export/import, optional cloud account, sync and updates. |
| Cloud admin | EAB-powered server administration, releases and backups; separate from the consumer game shell. |

### 4.3 Responsive layout

Design for compact Android phones, landscape phones, tablets, foldables (including narrow outer and larger unfolded displays) and desktop browsers. Adapt the game board using container queries or equivalent responsive techniques; do not stretch or crop cards and numbers. Preserve game state across orientation, resizing, folding and unfolding. Support both touch gestures and mouse/keyboard, with a tap-based alternative to drag interactions.

Design visual regression baselines for representative compact, unfolded/tablet and desktop sizes. Test readable card ranks/suits and Bingo numbers in dark/light themes and accessibility modes. Allow game-specific portrait/landscape preferences without locking all games to one orientation.

## 5. Extensible game platform

### 5.1 Repository and dependency structure

```text
apps/web          # Consumer game shell, routing, PWA and platform composition
apps/android      # Bundled runtime, native lifecycle, persistence adapter, signing
apps/api          # EAB-based account and sync services
apps/cli          # EAB CLI and Ludexa-specific developer tooling
games/solitaire   # Rules, view, assets, manifest and tests
games/bingo
packages/shared   # Product identity, versioned wire contracts and validation
packages/game-sdk # Game lifecycle, platform services and module contracts
packages/game-registry
packages/game-ui
packages/local-storage
packages/cloud-sync
infra/
tests/
.github/workflows/
```

Game packages may depend on the SDK, approved shared UI and bundled dependencies. The SDK must not depend on concrete games, API clients or Android-specific details. Games must not import one another. The registry composes modules; the shell consumes registry metadata and the game UI contract. The API may reuse shared contracts, but is not imported by game engines.

### 5.2 Game SDK contract

Start with a small, strongly typed contract. The following illustrates required concepts, not a final implemented API:

```typescript
interface GameManifest {
  id: string;               // Stable, never reused
  name: string;
  version: string;
  saveSchemaVersion: number;
  category: string;
  modes: readonly string[];
  offline: true;
}

interface GameEngine<State, Action, Options, Result> {
  create(options: Options, seed: string): State;
  reduce(state: State, action: Action): State;
  validate(state: State): boolean;
  serialize(state: State): unknown;
  deserialize(payload: unknown, schemaVersion: number): State;
  getResult(state: State): Result | null;
}
```

A separate typed game UI contract receives state, dispatch and platform capabilities. The SDK provides save/resume, deterministic RNG, clock/pause integration, lifecycle events, audio, settings, score recording, achievement evaluation and accessibility primitives. A game defines its own valid moves, scoring, terminal states and game-specific settings. The SDK must not impose Solitaire's rules on Bingo or require all games to use the same renderer.

Require stable game IDs, semantic versions and save migrations. Game modules should have pure, testable engines; use seeded RNG for reproducible tests and challenge modes. Keep game logic separate from animation, React lifecycle, wall clock, storage and cloud network calls. Validate decoded or imported state before use.

### 5.3 Registration and adding games

Use build-time manifests and an explicit or generated Vite-compatible registry. Lazy loading is allowed for startup performance only when every released module is included in the APK and PWA asset precache. No remotely executed or unsigned game code.

A game contribution includes:

- Manifest, icon/thumbnail, description, rules, supported modes and layout requirements.
- Typed engine, game view, locally bundled assets, scoring and result definitions.
- Versioned save codec, migration fixtures and resume behavior.
- Unit tests for legal/illegal actions, edge cases and deterministic replay.
- Integration tests for offline launch, completion, persistence, profile isolation and responsive UI.
- Asset licenses and accessibility review.

New games require only their module, registration/build metadata and relevant tests. A future CLI scaffold command such as `ludexa game create sudoku` can generate the standard structure; it is not a requirement for the first release.

## 6. Initial game specifications

### 6.1 Solitaire — Klondike

**MVP:** one-deck Klondike with seven tableau columns, stock, waste and four foundations. Draw-one and draw-three modes; correct descending alternating-color tableau sequences, ascending same-suit foundations and king-only empty tableau placement. Define stock recycle rules, scoring variants and undo behavior explicitly in game rules and tests.

- Tap-to-move and drag-and-drop, valid destination feedback, multi-card stack moves, keyboard interaction, undo and hints.
- Standard scoring with a documented formula; optionally add Vegas scoring as a separate non-monetary mode. Track moves, elapsed active time, result, personal best and win streaks.
- Seeded shuffle; random deals initially, with optional verified solvable deals later. Never misrepresent a randomly generated deal as guaranteed winnable.
- Hints are computed locally; no AI API. Undo must restore prior state, score and relevant move history consistently.
- Auto-flip eligible cards and optional auto-finish when the result is provably valid; preserve correct game state if animation is skipped.
- Save every accepted move and restore deck order, face-up/down cards, waste, foundations, tableau, undo state, timer and scoring mode.
- Test all rule invariants: exactly one copy of each of 52 cards, no lost/duplicated cards, valid foundations, legal moves, shuffle/replay, win detection and invalid save recovery.
- Polished cards, smooth movement, clear rank/suit visibility, optional sound and haptics, and a layout that adapts to foldables and desktop.

### 6.2 Bingo — Classic 75-ball

**MVP:** offline 75-ball recreational Bingo with valid 5×5 cards (standard B/I/N/G/O ranges and free center), unique ball draws, configurable calling speed, manual/automatic daubing options, one or more cards and configurable winning patterns.

- Pattern validation for lines, corners and blackout/full card; show active pattern and clearly distinguish marked/called numbers.
- Generate valid cards and random draws locally; never call the same ball twice in a session.
- Automated caller with locally bundled number announcements and sound effects, text/visual feedback and independent audio controls. Do not rely on online TTS; bundled audio or verified fully offline synthesis.
- Optional simulated opponents, clearly labeled, using local logic and no deception about live players. No wagers, purchases or prizes.
- Pause/resume preserves cards, draw sequence, marks, current pattern, opponents, score and caller state. Backgrounding stops the caller or restores its timing consistently; no surprise calls after returning.
- Track games played, wins, patterns, cards used and best results without inventing a cross-game score scale.
- Test card generation, duplicate prevention, pattern detection, premature Bingo claims, simultaneous winners, timing and resume.
- Future modes: 90-ball Bingo with a separate correct card/rule model; family caller mode, local-network multiplayer, additional patterns and visual themes.

## 7. Local data, cloud synchronization and accounts

### 7.1 Local-first persistence

Use one stable local profile ID and device ID per installation/profile as appropriate. Provide multiple profiles and keep their saves, statistics and achievements isolated. Use stable UUIDs for sessions, events and sync operations, explicit schema versions, transactional writes and migration tests.

Suggested records:

| Record | Key information |
| --- | --- |
| Profile | Stable local ID, optional linked account ID, name, preferences |
| Game session | Session ID, profile ID, game ID, game/save schema version, mode, seed, state, revision, status |
| Game result | Immutable result ID, session ID, game ID, score, outcome, duration, completion metadata |
| Achievement | Profile ID, game/achievement ID, rule version, unlock event |
| Settings | Scoped global/profile/game preferences |
| Sync outbox | Operation ID, entity/version, payload, attempts, retry state |
| Sync metadata | Per-account/device checkpoint, acknowledged operations, conflict state |

Commit game state and the corresponding sync-outbox entry atomically where applicable. A game completion must not be recorded twice following a crash, retry or replay. Derived statistics should be reconstructable from immutable result records rather than merged by adding device totals. Bound history and storage growth without losing unacknowledged records. Handle quota/disk-full and corrupt-save errors visibly and non-destructively. Export/import must use a versioned, validated format with clear merge/replace semantics.

### 7.2 Optional account linking

Local guest profiles are permanent and first-class. Cloud account creation or sign-in is an explicit user action under Settings. Reuse EAB OAuth/device authorization where appropriate; use the system browser for native sign-in and securely hand off the result. Do not embed Google login in a privileged WebView or store long-lived credentials in JavaScript-accessible local storage.

Linking a local profile to an account must clearly explain whether existing local records will be uploaded and merge them without duplication. Logging out, token expiry and device revocation stop cloud sync, not local play. Ensure a second account cannot inherit or upload another account's data accidentally; provide explicit profile/account switching and unlink behavior.

### 7.3 Synchronization protocol

The local store is authoritative for gameplay on the current device. The cloud is an optional replica/coordination service, not a runtime dependency.

- Durable outbox with globally unique operation IDs, transactional enqueue, retries with capped exponential backoff and jitter, and no duplicate effects on the server.
- Authenticate and authorize every cloud operation. Use account-scoped idempotency keys, server-assigned revisions/cursors and validation of schema versions. Do not trust device clocks for conflict ordering.
- Sync on app foreground, successful reconnection or user request; use OS-supported background opportunities only as an enhancement. Do not promise continuous background execution on Android or browsers.
- Pull remote changes incrementally, acknowledge only committed server writes, resume interrupted batches and support full reconciliation when needed.
- Results are immutable and deduplicated by stable IDs. Achievement unlocks merge as a set. Settings use explicit per-field policies. Concurrent edits to an in-progress game preserve both branches or ask the user to choose; never silently discard progress. Use tombstones for deletions where appropriate.
- Show last successful sync, pending changes and conflicts in settings, with retry and local export. An outage or unauthorized response must never block the game engine.
- Version API and payload schemas; support older installed clients or defer unsupported sync gracefully without blocking their local games.
- Treat locally generated scores as self-reported; if public competitive leaderboards are added later, design separate verification and anti-cheat rules. Do not compromise offline play in the name of score integrity.

### 7.4 Privacy and security

Default to no cloud account and no uploaded game data. Use HTTPS for synchronization, minimal scopes, secure native credential storage, server authorization and standard EAB security controls. Do not ship secrets in the APK or public JS. No unnecessary Android permissions (SMS, contacts, location, microphone or camera). Keep local export and deletion understandable; explain that unsynchronized data is not recoverable after device loss or data clearing. Cloud backup/restore uses EAB's supported mechanisms, with account isolation and deletion handling.

## 8. Build, release and deployment

### 8.1 Single build pipeline

```mermaid
flowchart LR
    Source["TypeScript + game modules"] --> Build["Vite production build"]
    Build --> Assets["Complete asset manifest"]
    Assets --> PWA["Web/PWA deploy"]
    Assets --> APK["Gradle bundles web assets"]
    APK --> Tests["Offline Android acceptance tests"]
    Tests --> Sign["Signed APK"]
    Sign --> Publish["EAB release publishing"]
```

Gradle must depend on the web build and copy the correct versioned output into assets; never silently reuse stale files. CI must trigger Android builds on web code, shared packages, games, asset changes, lockfiles, Android configuration and relevant workflows. Inspect the built APK for the complete asset manifest, application ID, version and expected permissions. Fail release if a required game asset is missing or an external runtime resource is required.

Reuse EAB release commands, keystore management and publishing where compatible, adding a bundled-runtime build step. The planned CLI is `ludexa` with equivalent Android setup/doctor/build/version/release commands. A local signed or debug APK build should not require server authentication; publishing and cloud deployment naturally do.

EAB's existing release runbook documents an APK upload limit of 150 MiB. Track APK size as the game library grows and review that limit or release architecture before exceeding it. Do not solve asset size by making core games download-only or network-dependent.

Keep application ID and signing key stable, version codes increasing, and signing credentials outside Git. Verify in-place upgrades with prior-version saves and offline launch. Never force an update to continue playing.

Proposed deployment: `https://ludexa.marin.cr`, Android ID `cr.marin.ludexa`, CLI `ludexa`. Use EAB Docker/Nginx deployment and existing PostgreSQL infrastructure with a distinct database/schema and credentials. These identifiers and hosting arrangements are proposed, not provisioned.

## 9. Testing and release gates

The most important test is a freshly installed APK on a clean emulator/device, disconnected **before first launch**. Merely opening a cached web page while offline is not sufficient.

| ID | Acceptance criterion |
| --- | --- |
| OFF-01 | Clean install; airplane mode before first launch; game library opens without setup, login or network timeout. |
| OFF-02 | Every registered game starts, plays and completes locally; no required remote fetches. |
| OFF-03 | Start, save, force-stop, relaunch and resume each game with exact valid state and statistics. |
| OFF-04 | Reboot device offline and restore local profiles, preferences, games and achievements. |
| OFF-05 | Simulate DNS failure, unavailable backend and expired/revoked credentials; gameplay remains functional. |
| OFF-06 | Disconnect during play, save and reconnect; game state is unaffected and sync retries safely. |
| OFF-07 | Install signed upgrade over prior version offline; saves and settings migrate; all included games remain playable. |
| OFF-08 | Verify every game asset exists in APK; no CDN, remote fonts, required audio or game code. |
| OFF-09 | Browser PWA finishes precache, then cold reloads offline and plays every game, including one never previously opened. |
| OFF-10 | Browser storage errors/eviction and Android disk errors are handled without false offline-ready claims or silent data loss. |
| SYNC-01 | Repeat uploads and interrupt requests; no duplicate results, scores or achievement unlocks. |
| SYNC-02 | Concurrent edits preserve both game states or explicitly resolve conflict; account switching remains isolated. |
| UX-01 | Touch/keyboard controls, fold/unfold, rotation, compact/desktop layouts, themes and accessibility function without losing state. |
| SEC-01 | Remote navigation and unauthorized native messages are rejected; TWA security regression tests remain unchanged upstream. |

Use Vitest for game engines and shared contracts, React Testing Library for components, Playwright for web/PWA including offline browser contexts, Android emulator instrumentation/UI automation for real APK behavior, and EAB API integration/real PostgreSQL tests for sync. Add property/invariant tests for card and Bingo state, migration fixtures, visual baselines and release artifact inspection.

A release cannot be called offline-ready unless the corresponding clean-install Android and web precache tests pass. If automation cannot cover a specific device behavior, record physical-device test evidence before production release. No skipped offline gates without explicit owner decision; never silently label an unverified build as fully offline.

## 10. Implementation roadmap

### Epic 1 — Foundation and offline proof
- Scaffold from EAB starter, pin packages, establish monorepo and identity.
- Audit EAB startup assumptions, preserve only needed slices.
- Implement secure bundled launcher, asset pipeline, local-first shell and prototype local persistence.
- Demonstrate a clean APK working offline, with one simple interactive test module and persisted state.
- Establish CI and security tests, identify reusable upstream changes and propose separate EAB PRs.

**Exit:** working offline APK/PWA shell, no mandatory login, proven clean-install offline test. Do not wait for backend services.

### Epic 2 — Shared game SDK and consumer UX
- Implement registry, lifecycle, state codecs, typed platform adapters, profiles, saves and result history.
- Build responsive game library, settings, game controls, stats, achievements and themes.
- Establish Android SQLite/browser IndexedDB contract, migrations and local export/import.
- Test game module isolation and upgrade persistence.

**Exit:** independent game modules can use common services without a server.

### Epic 3 — Solitaire
- Implement Klondike draw-one/draw-three rules, interactions, undo/hints, scoring, save/resume, polished assets and tests.

**Exit:** fully playable Solitaire offline on Android and browser, including exact resume and score history.

### Epic 4 — Bingo
- Implement 75-ball cards/draws, patterns, multi-card play, pause/resume, caller, local audio and simulated opponents.
- Validate the SDK against a game with timed events and different statistics.

**Exit:** both games ship in one APK and web app and independently pass offline gates.

### Epic 5 — Optional cloud
- Compose EAB identity, sync API, PostgreSQL models, durable outbox, reconciliation, local profile linking and backups.
- Implement cross-device saves, score history, achievements and private family features as appropriate.

**Exit:** connecting improves the experience; disconnecting does not reduce core gameplay.

### Epic 6 — Production readiness and distribution
- Signed APK release, versioning and self-hosted download/update flows.
- Deploy web/PWA and optional API, verify offline behavior on clean devices, validate upgrades, security and responsive UX.
- Document install, local development, testing, backup, troubleshooting and how to contribute a game.

**Exit:** one production-quality application containing Solitaire and Bingo; every offline acceptance criterion passes.

### Epic 7+ — Expand the library
Each future game is an independent epic: Spider Solitaire, FreeCell, Sudoku, Minesweeper, Chess, Checkers, Mahjong, Dominoes, number/block puzzles and more. Prioritize by owner preference, not arbitrary release numbering.

## 11. Engineering working agreement

- Build vertical slices with executable acceptance criteria. Do not build an elaborate universal framework before two real games prove the abstractions.
- Keep existing EAB products backwards compatible. Generic upstream changes belong in EAB via separately reviewed PRs; gaming code stays in Ludexa.
- Use clear domain boundaries, strict TypeScript, automated lint/type checks and reproducible builds. Document material design decisions and dependency exceptions.
- Keep changes small and reviewable. For each epic, maintain an epic integration branch, isolated issue branches/PRs targeting it, and a final PR to main after all issues and gates pass. Never merge incomplete issue work directly to main.
- Update documentation and tests in the same PR as behavior changes. Do not claim functionality exists merely because it is specified here.
- AI coding agents must treat offline-first, no ads, local play without login, security and data preservation as hard constraints. Reject approaches that turn the API, an OAuth session, CDN or remote configuration into a gameplay prerequisite.
- Separate implementation tasks and acceptance criteria from aspirational future features. Keep the first release focused on a genuinely usable Solitaire and Bingo experience.

## 12. Decisions and open items

| Item | Direction / status |
| --- | --- |
| Product name, repository and initial games | Ludexa; `marinoscar/ludexa`; Solitaire and Bingo (confirmed). |
| Offline and no advertising | Hard requirements (confirmed). |
| EAB as foundation | Confirmed; use current starter/published packages. |
| Bundled WebView | Recommended architectural decision; validate with proof of concept and security review. |
| Persistence | SQLite Android / IndexedDB browser proposed target; verify bridge and migration approach. |
| Reusable offline packages | Upstream only after validating concrete requirements; names and package boundaries not yet fixed. |
| Deployment, package ID, CLI | Proposed identifiers; confirm before first public release. |
| UI design and game artwork | Detailed direction above; produce visual designs and choose properly licensed assets during implementation. |
| Bingo variants | 75-ball initial scope; 90-ball and multiplayer deferred. |
| License and distribution | Owner decision pending; repository is public but no license is chosen by this document. |

## 13. Final definition of success

A person installs Ludexa on an Android phone, turns off Wi-Fi and mobile data, opens the app for the first time, selects Solitaire or Bingo, plays, saves, closes the app and resumes later — all without creating an account or reaching a server. When a connection is available, that person may opt into syncing progress to a web browser. If the cloud disappears forever, their installed games remain fully playable.

That is the standard every architectural decision and every future game must preserve.
