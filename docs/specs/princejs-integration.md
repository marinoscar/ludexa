# PrinceJS in Ludexa — Retro Adventure Integration Specification

**Status:** Proposed, implementation-ready design; no game code or assets imported by this document.  
**Product:** Ludexa — one offline-first Android APK and web/PWA.  
**Scope:** The classic 1989 MS-DOS-style Prince of Persia experience, as demonstrated at [princejs.com](https://princejs.com), with excellent mobile, desktop and physical controller support.  
**Prerequisite:** Merge and validate the existing [Playable Ludexa epic #2](https://github.com/marinoscar/ludexa/issues/2) before starting the implementation epic.  
**Tracking:** [Design issue #71](https://github.com/marinoscar/ludexa/issues/71).

## 1. Product intent

Bring the authentic cinematic platformer experience into Ludexa, not a superficial remake or a web link. Retain the deliberate movement, momentum, jumping, ledge grabs, room transitions, sword duels, traps, potions, cutscenes, original pacing and recognizable retro presentation of the source the owner selected. Make it feel like a premium handheld game on Android and a faithful keyboard-controlled game on desktop.

The key outcome is a player launching Ludexa, selecting the adventure from the same library as Solitaire, starting a campaign, playing with physical or virtual controls, pausing, closing and resuming offline. The experience should not look or behave like an external website embedded in the application.

### Non-negotiable constraints

- All enabled game code and assets are available locally. No remote page, CDN, remote script, external font, online audio, multiplayer server, OAuth or remote configuration is required for play.
- A clean install of an APK that includes the campaign can play it on the first launch in airplane mode. PWA offline readiness includes every bundled game asset after the initial download.
- Existing games, offline guarantees, profile isolation, security, EAB foundation, and release tooling must not regress.
- Preserve the original feel. Mobile accessibility and convenience enhancements must be optional or clearly distinguishable from the classic rules.
- Never require an account, display ads, add monetized mechanics or interrupt gameplay with networking, updates or prompts.
- No public distribution of copyrighted assets, code or marks without verified permission. See section 3; this is a release gate, not a footnote.
- Follow repository AGENTS.md and VISION.MD. No second Android app, additional production server, or rewrite of EAB.
- Build the feature in a dedicated epic with a PR per issue into its integration branch and a final reviewed PR to main. Do not implement directly on the currently active Solitaire epic.

## 2. Evidence and current architecture

### 2.1 Upstream source

Use [oklemenz/PrinceJS](https://github.com/oklemenz/PrinceJS), the enhanced browser implementation, as the preferred technical baseline. The reviewed commit is [ea1a97a763ac78fee5b35129e2841ef31531328e](https://github.com/oklemenz/PrinceJS/tree/ea1a97a763ac78fee5b35129e2841ef31531328e). Reconfirm the intended pin, provenance, security and compatibility before importing anything. Never build a release from an unpinned branch or a live website.

| Source | Verified implementation detail |
| --- | --- |
| [README](https://github.com/oklemenz/PrinceJS/blob/ea1a97a763ac78fee5b35129e2841ef31531328e/README.md) | Keyboard arrows, Shift, Space, Enter; touchscreen gesture regions, gamepad, configurable guard strength and level/time/health URL options. |
| [index.html](https://github.com/oklemenz/PrinceJS/blob/ea1a97a763ac78fee5b35129e2841ef31531328e/index.html) | Ordered classic scripts, a global PrinceJS namespace, Phaser.Game(640, 400), Boot/Preloader/Game/Title/EndTitle/Credits/Cutscene states, window.onload. |
| [Boot.js](https://github.com/oklemenz/PrinceJS/blob/ea1a97a763ac78fee5b35129e2841ef31531328e/src/Boot.js) | 320×200 logical dimensions with scale factor 2; global campaign settings and gamepad mappings. |
| [Preloader.js](https://github.com/oklemenz/PrinceJS/blob/ea1a97a763ac78fee5b35129e2841ef31531328e/src/Preloader.js) | Local-path image atlases, bitmap fonts, animations, MP3 music and sound effects; audio unlock and pointer setup. |
| [Kid.js](https://github.com/oklemenz/PrinceJS/blob/ea1a97a763ac78fee5b35129e2841ef31531328e/src/Kid.js) | keyL/keyR/keyU/keyD/keyS combine Phaser keyboard, screen-region pointer and controller state. These are natural seams for replacing input with a normalized adapter. |
| [Utils.js](https://github.com/oklemenz/PrinceJS/blob/ea1a97a763ac78fee5b35129e2841ef31531328e/src/Utils.js) | URL query read/write, wall-clock countdown, global canvas/document assumptions and gamepad/pointer helpers. Replace these for hosted lifecycle and persistence. |
| [Game.js](https://github.com/oklemenz/PrinceJS/blob/ea1a97a763ac78fee5b35129e2841ef31531328e/src/Game.js) | World updates on an 80ms scheduled loop, next/previous/restart actions, level signals and query-based progress. Preserve simulation cadence; remove accidental skip/reset behavior from normal controls. |
| [lib/phaser.min.js](https://github.com/oklemenz/PrinceJS/blob/ea1a97a763ac78fee5b35129e2841ef31531328e/lib/phaser.min.js) | Bundled Phaser **2.6.2**, not Phaser 3. Modern Phaser is not a drop-in replacement. |

The selected upstream is a legacy JavaScript application, not a modern npm-importable TypeScript game. Its original URL parameters are a coarse progress representation, not an exact room snapshot. Do not confuse a functioning browser demo with verified Ludexa integration, complete campaign fidelity, asset rights, or safe offline support.

### 2.2 Ludexa baseline

At design time the playable epic was on `epic/2-playable-ludexa` at commit [cf5689e77b072e844f82634ca8e2b48f6e9db5a6](https://github.com/marinoscar/ludexa/tree/cf5689e77b072e844f82634ca8e2b48f6e9db5a6), rather than merged to main. Use the actual merged baseline at implementation time, re-read its AGENTS.md, platform docs and tests, and reconcile any drift. Do not overwrite the in-progress epic.

- [Game SDK contract](https://github.com/marinoscar/ludexa/blob/cf5689e77b072e844f82634ca8e2b48f6e9db5a6/packages/game-sdk/README.md) — GameManifest, pure GameEngine, GameModule, GameViewProps, createGameController, SaveStorePort, activeMs, services, statistics, result and settings conventions.
- [Registry README](https://github.com/marinoscar/ludexa/blob/cf5689e77b072e844f82634ca8e2b48f6e9db5a6/packages/game-registry/README.md) — static registry, lazy bundled views, architecture checks and game onboarding.
- [Registry source](https://github.com/marinoscar/ludexa/blob/cf5689e77b072e844f82634ca8e2b48f6e9db5a6/packages/game-registry/src/games.ts) — currently registers Solitaire and the SDK test game.
- [Solitaire module](https://github.com/marinoscar/ludexa/blob/cf5689e77b072e844f82634ca8e2b48f6e9db5a6/games/solitaire/src/index.ts) — useful pattern for manifest, lazy view/settings, summary, results and statistics.
- [AGENTS.md](https://github.com/marinoscar/ludexa/blob/cf5689e77b072e844f82634ca8e2b48f6e9db5a6/AGENTS.md) — mandatory headful browser tests, issue-driven workflow, EAB dependency rules and offline invariants.

Current working agent documentation uses IndexedDB for local persistence; do not introduce an unrelated SQLite/native migration just for this game. Use the actual existing persistence and backup ports. If the platform evolves, the game remains independent of that implementation.

## 3. Rights, provenance and release profiles

The enhanced [PrinceJS LICENSE](https://github.com/oklemenz/PrinceJS/blob/ea1a97a763ac78fee5b35129e2841ef31531328e/LICENSE) is the Unlicense for software rights held by contributors. It is not evidence that they own or can sublicense every bundled resource. Jordan Mechner's [original source release](https://github.com/jmechner/Prince-of-Persia-Apple-II) expressly distinguishes the released historical source from rights in the continuing Ubisoft game franchise.

Before importing, create a provenance inventory for upstream JavaScript, Phaser and its dependencies, fonts, graphics, animation metadata, levels (including community levels), title art, logos, music, sound effects and names. Record origin, author/rightsholder where known, license, attribution, hash, permitted uses, and evidence for each asset class. Unknown is not permitted for public redistribution. Do not assume that freeware, abandonware, publicly hosted files, ownership of a game copy, or the Unlicense automatically grants those rights.

Support these explicit paths:

| Profile | Purpose | Behavior |
| --- | --- | --- |
| Authorized bundled campaign | Preferred for the owner's exact desired experience if rights are confirmed | Include only authorized content at build time; the full campaign is present in the APK and PWA. |
| Personal local asset pack | Alternative if lawful private use of assets is established but redistribution rights are not | Import a user-supplied, locally available pack through a validated offline file flow; never commit or upload its contents to the public repository, CI artifacts, public web server or sync API. A private prepackaged build may be used only if permitted. |
| Public compatible/original campaign | Distributable fallback | Include only cleared engine code and original or appropriately licensed assets/levels, with distinct branding; retain the gameplay mechanics. |

No remote asset retrieval in the game. Do not implement unauthorized downloading/extraction from third-party sites or DRM bypass. Validate imported packs as data only: allowlisted extensions and schema, expected asset names, size and archive limits, safe paths, no scripts/HTML, no zip traversal, no decompression bombs, image/audio decode limits and content hashes. Store packs locally; importing is optional and can happen completely offline from an existing file. Verify persistence across upgrades, quota behavior and export rights. Never include copyrighted pack bytes in cloud backups. Public builds may show a clearly labeled optional import entry but must not mark an unavailable campaign as offline-ready. A build advertised as containing the original campaign must pass the full fresh-install offline test with that campaign already present; a personal-import profile is ready only after local import. The generic Ludexa library and bundled authorized games must always launch offline.

Do not silently substitute an original campaign for the owner's selected game. If permissions for the exact experience cannot be confirmed, report the blocker and obtain the owner's decision on authorized personal use or original assets. Do not ship a public build with uncleared original content. Verify naming/trademark presentation separately; use a neutral working ID until branding clearance. Include upstream and library attribution and license notices as appropriate, and check them in CI. This spec does not claim legal clearance.

## 4. Architectural decision: isolate legacy runtime, adapt to Ludexa

### 4.1 Preferred approach

Keep the pinned, permitted upstream engine and its movement/combat fidelity. Wrap it with TypeScript adapters. Avoid a full rewrite to Phaser 3 or React, and avoid an iframe pointing to princejs.com. A local canvas hosted directly in a React view is preferred after a compatibility spike. If legacy globals cannot be scoped safely, a bundled same-origin sandboxed local document may be considered only after security review, explicit typed messaging and equivalent offline/lifecycle tests. Never relax CSP or Android navigation policy simply to make an old script work.

```mermaid
flowchart TD
  Shell["Ludexa library and game session controller"] --> Module["Retro adventure GameModule"]
  Module --> View["React game view, menus, responsive layout"]
  Module --> Engine["Pure campaign/checkpoint engine"]
  View --> Bridge["Typed legacy runtime adapter"]
  Bridge --> Legacy["Pinned PrinceJS / Phaser 2 runtime"]
  Input["Keyboard / touch / gamepad"] --> Router["Unified input state"]
  Router --> Bridge
  Legacy --> Events["Checkpoint / level / result events"]
  Events --> Module
  Engine --> Store["Existing local save and result ports"]
  Store -. optional backup .-> Cloud["EAB cloud service"]
  Legacy --> Assets["Authorized bundled/local assets"]
```

The runtime owns high-frequency transient simulation and rendering. The SDK owns durable campaign state, revisions, active-time accounting, results and lifecycle. The view connects them; no game code talks to the API, Android bridge, EAB identity or storage directly.

### 4.2 Suggested workspace layout

```text
games/retro-adventure/
  package.json
  tsconfig.json
  README.md
  THIRD_PARTY.md
  src/
    index.ts
    manifest.ts
    campaign/
      engine.ts
      state.ts
      codec.ts
      statistics.ts
    runtime/
      adapter.ts
      runtime-events.ts
      assets.ts
      clock.ts
      legacy/             # permitted pinned upstream code, isolated
    input/
      bindings.ts
      touch-controller.tsx
    view/
      GameView.tsx
      PauseMenu.tsx
      SettingsView.tsx
      Tutorial.tsx
      viewport.ts
    tests/
  assets/                 # authorized content only
packages/
  game-sdk/               # minimal generic additions if proven necessary
  game-registry/          # existing build-time registry
  game-input/             # proposed reusable framework-free input core
  game-ui/                # shared virtual controls only if useful to other games
docs/
  decisions/              # runtime, saves and asset provenance decisions
```

Use a stable kebab-case game ID such as `retro-adventure` and workspace `@ludexa/game-retro-adventure`; confirm before shipping saves. The display title is subject to section 3. Keep game-specific logic out of generic packages. Existing registry architecture permits SDK/UI dependencies and bundled libraries; if a new `@ludexa/game-input` package is introduced, explicitly allow only that approved generic dependency, retain all other architecture checks, and add fixtures proving no cross-game/app/API imports. Alternatively start the input adapter in the game, then extract once tested. Do not add a generalized platformer engine prematurely.

### 4.3 Legacy integration spike (mandatory before full implementation)

- Reproduce an authorized baseline using the pinned upstream, inventory all runtime files and identify actual source/load order. Capture authorized reference behavior or use original test assets for comparison, never commit restricted screenshots.
- Confirm Phaser 2.6.2 works with current Chromium, Android System WebView, CSP and Web Audio. Audit known vulnerabilities, deprecated APIs and transitive code. Pin the library and retain notices. Choose narrow fixes or a compatible maintained alternative if required; no unsupported migration disguised as an integration.
- Replace window.onload with explicit factory/mount/unmount. Scope PrinceJS globals to one instance or isolated runtime context. Resolve document-wide canvas queries to the owned container; remove URL/history mutation, global screen resizing, global keyboard grabs and standalone page metadata.
- Use a build-time local asset resolver with explicit keys and allowlist; do not rely on relative URLs accidentally resolving through the Ludexa SPA router.
- Ensure local loading through approved same-origin asset APIs; the game boundary must not contain arbitrary fetch/XHR calls to network endpoints. Preserve registry network tests; if asset loading needs an exception, scope it to static verified local assets with negative remote-URL tests.
- Produce a vertical slice: enter a room, run, jump, grab, fight or interact, pause, exit and re-enter; prove renderer and input disposal and no stale globals. Use an authorized test fixture if the classic asset decision is pending.
- Document patches in a reproducible vendor import manifest with commit, file hashes, source license and patch series. Keep upstream originals and Ludexa changes traceable. Do not vendor EAB.
- Establish performance and visual fidelity baseline before changing physics or controls. Confirm Android WebView and desktop behavior with actual test runs.

### 4.4 Runtime bridge contract (illustrative)

```ts
type AdventureAction = 'left' | 'right' | 'up' | 'down' | 'action'
  | 'info' | 'continue' | 'pause';

interface InputFrame {
  held: ReadonlySet<AdventureAction>;
  pressed: ReadonlySet<AdventureAction>;
  released: ReadonlySet<AdventureAction>;
}

interface AdventureRuntime {
  mount(container: HTMLElement, config: RuntimeConfig): Promise<void>;
  start(checkpoint: CampaignCheckpoint): Promise<void>;
  setInput(frame: InputFrame): void;
  setViewport(viewport: RuntimeViewport): void;
  setAudio(settings: AudioSettings): void;
  pause(): void;
  resume(): void;
  snapshot(): CampaignCheckpoint;
  subscribe(listener: (event: RuntimeEvent) => void): () => void;
  destroy(): void;
}
```

Adapt to actual SDK types; this is not a new SDK imposed over the existing one. Runtime events should be typed (ready, checkpoint, levelStarted, levelCompleted, died, campaignCompleted, timerExpired, recoverableError, fatalError) and scoped to session/generation. Ignore stale events after exit or restart. Idempotent destruction removes Phaser instance, canvas, timers, audio, gamepad poll, resize observers, keyboard/pointer listeners and callbacks. Handle React StrictMode mount/unmount cycles and repeated opening of different games.

## 5. Input experience — first-class, not an afterthought

### 5.1 One action model

All controls converge on the original five held gameplay signals: left, right, up, down, action (Shift). Auxiliary info, continue and pause are edge-triggered. Read normalized state at each simulation tick. Do not fire synthetic DOM key events, use browser key-repeat as game movement, or independently move the character from an overlay. The legacy Kid keyL/R/U/D/S seam should read this state rather than combining conflicting independent sources.

Each physical input source maintains its own held action set. Union across active sources; releasing a touch must not cancel the same action still held on a keyboard/controller. Define deterministic opposite-direction behavior (neutral or most-recent; choose and test; default neutral). Distinguish pressed/released edges from held actions, preserve short taps until the simulation consumes them, and clear transient state on pause, focus loss, disconnect, pointer cancellation, pagehide, exit and orientation changes. Do not replay stale input after resume.

### 5.2 Default mappings

| Intent | Desktop keyboard (classic) | Touch | Standard gamepad |
| --- | --- | --- | --- |
| Move/advance/retreat | Left/Right arrows | D-pad Left/Right | D-pad or left stick |
| Jump/climb/block | Up arrow | D-pad Up or **Jump** | South/A/Cross |
| Crouch/crawl/climb down/sheathe | Down arrow | D-pad Down | D-pad Down or stick down |
| Context action: grab ledge, drink, strike, careful walk | Shift (either side) | **Action** hold/tap | East/B/Circle; optional shoulder alias |
| Running jump | Direction + Up | D-pad direction + Jump | Direction + South |
| Careful step / grab | Direction + Shift or hold Shift when required | Direction + Action / hold Action | Direction + East |
| Show time | Space | Time button | West/X/Square |
| Continue | Enter | Continue button | South (contextual) |
| Pause / resume | Esc (or configurable) | Pause/menu button | Start/Options |

The source's X double-use and Plus/Minus level skips must not accidentally restart or skip campaign levels. Move restart/level selection behind a confirmed Ludexa menu. Keep developer cheat/skip keys out of scored classic play; practice unlocks are separate. Optional alternate WASD bindings must not conflict with upstream restart shortcuts or browser shortcuts. Preserve original control mapping by default; remapping can choose alternate keys.

### 5.3 Mobile virtual controller

Use visible, real multi-touch controls as the default on touch devices. Preserve original gesture regions as an optional `Classic gestures` control style, not the only phone control option. Never let both the visible controls and legacy gesture handling act on the same touch.

Default layout: landscape game area centered and aspect-correct, directional pad on the left, separate Jump and Action buttons on the right, compact Pause and Time controls at the top. Put controls outside the game canvas where space permits; otherwise use transparent overlays that do not cover health/time or crucial gameplay. On compact portrait screens place the game above the controls rather than shrinking it to an unreadable size. Do not require physical rotation to proceed.

```text
Landscape / foldable
┌─────────────────────────────────────────────────────────┐
│ Back       Campaign / Level                Time   Pause │
│            ┌──────────────────────────┐                │
│    ▲       │                          │       JUMP     │
│ ◀  ●  ▶    │  8:5 game viewport       │                │
│    ▼       │  preserved pixel art     │      ACTION    │
│            └──────────────────────────┘                │
└─────────────────────────────────────────────────────────┘
```

- Use Pointer Events, pointerId ownership, pointer capture and pointerup/pointercancel/lostpointercapture. Support at least three simultaneous contacts, drag across D-pad zones, jump while running and action while moving. Releasing one contact must not release another.
- Default D-pad is digital and precise; allow optional floating joystick with configurable dead zone. No analog movement changes to original physics. Up/Down remain available during sword fighting.
- Large touch targets (at least 48 CSS px/dp-equivalent, preferably 56–72 for gameplay), separated buttons, no accidental adjacent activations; account for gesture-nav areas and notches with safe-area insets.
- Use scoped touch-action:none, prevent text selection/context menu only on game/control surfaces, disable browser scrolling during gameplay without disabling accessibility zoom globally.
- Offer small/medium/large button presets, opacity, spacing, position, left-handed mirror layout, reset defaults, and a safe drag-to-position editor in Settings. Save normalized positions per layout/orientation/device class, clamp to safe areas, and prevent overlap with required controls.
- Context labels can read Jump/Climb/Block and Action/Grab/Strike, but the underlying action remains identical. Display held-state highlight, subtle optional haptics, and feedback on remapping. Do not add artificial input latency or vibrate continuously while held.
- For devices with a physical keyboard/controller attached, automatically offer to hide virtual controls, with an explicit override. Touch must still work for menu controls.
- Provide a controller calibration/test page: show every action, simultaneous presses, and active input device. A player can learn controls without starting or risking a campaign.

### 5.4 Desktop keyboard

Keyboard is a first-class control option, not mobile emulation. Focus the game surface explicitly when starting; capture only relevant keys while playing; do not intercept browser shortcuts, text fields, settings forms, or other Ludexa games. Escape opens pause and returns focus to the menu. Tab navigation remains accessible. Allow remapping, conflict warnings, reset classic defaults, and keyboard-only navigation through library, game details, menu, settings and resume. Use physical KeyboardEvent.code where appropriate, with displayed labels matching the user's keyboard; test ShiftLeft/ShiftRight and held chords. Window blur pauses and releases all actions.

### 5.5 Physical gamepads

Support standard Gamepad API mappings when available, including common Xbox/PlayStation-style Bluetooth or USB controllers. Validate support inside the actual Android WebView as well as Chrome; API availability alone is not a compatibility claim. Prefer one selected connected controller, detect hot-plug/disconnect, use configurable axis dead zones/hysteresis, and poll once per animation frame while game is active. Provide remapping, visible controller name/status and calibration. If the API is unavailable, continue with touch/keyboard; native Android key/motion translation is a follow-up only if necessary, using a narrowly scoped existing shell extension, not a general privileged bridge. Do not promise every model works. Disconnect pauses safely and clears inputs. Add menu navigation and a dedicated pause binding. Test at least one physical Bluetooth controller before claiming support.

## 6. Premium UX and presentation

### 6.1 Game discovery and navigation

In the existing Ludexa library add a game card (authorized original art or original neutral artwork), category Adventure/Retro, local availability indicator, short description, and Continue/New game. Integrate with existing profile, theme, statistics, achievements, per-game settings and offline readiness conventions. Avoid duplicating library or standalone browser chrome.

Game details page offers Continue with level, mode, remaining time and last save; New campaign; How to play; Settings; Level practice (only unlocked levels); and a compact personal record. A new campaign never destroys a previous active one without explicit confirmation. Follow actual one-active-save-per-profile/game/mode semantics unless separately extending the SDK.

### 6.2 In-game presentation

- Preserve original room composition, proportions, pixels, animation timing, health UI and cutscenes in classic mode. Original logical aspect ratio is 320:200 (8:5), not automatically 16:9. Validate reference presentation, optionally offer a clearly labeled CRT/4:3 aspect-correction preset, and never stretch physics coordinates.
- Use nearest-neighbor/pixelated scaling and integer scale where practical, with crisp fractional fitting for smaller screens. Preserve letterboxing; do not crop traps, ledges, health or important HUD. Use CSS/container measurement, ResizeObserver and safe-area constraints; do not reset the game on resize.
- Landscape is recommended for phones; support portrait fallback. Foldables: preserve a central canvas, adjust controls to compact cover screen and unfolded tablet screen, handle rotation/folding without losing state. Test actual compact phone and large unfolded profiles, not only desktop emulation.
- Offer immersive fullscreen on Android through the existing approved shell capability when available, and browser Fullscreen API when supported/user initiated. Escape and Android Back should leave fullscreen/pause before navigating out. Fullscreen or orientation locking failure is nonfatal. Avoid device-wide always-awake behavior; optional screen wake lock while actively playing only, release on pause/exit.
- Keep HUD compact; optional always-visible timer, health, current level and control hints. Classic mode preserves source HUD by default, with accessibility alternatives.
- Pause overlay: Resume, Controls, Sound/Display, Restart level (confirmation), Save & exit, New campaign (confirmation). No update/sync/account interruption inside game.
- Smooth menu transitions and feedback, but no gratuitous animations; respect reduced motion. Never interpolate physics in a way that changes collision outcomes.
- Handle graphics context loss with pause and last valid checkpoint recovery; support a tested Canvas fallback if WebGL fails. No black screen or irreversible save loss.
- Audio: music/effects independent volume, mute inherited Ludexa settings, user gesture unlock, no autoplay reliance. Pause on audio focus loss/background; no overlapping tracks after level transitions, no audio after exit. Verify effects and all music play with no network.
- Provide accessible menus, labeled controls, focus management, contrast, large tap targets, optional text cues for critical sound events and configurable visual effects. Preserve original pixel art; provide accessible surrounding controls and honest limitations of a visual real-time platformer.

### 6.3 Tutorial and quality-of-life

Build a skippable interactive training room using cleared assets/level design, separate from the scored campaign. Teach left/right, careful walking, running jump, hold-to-grab, climb, crouch, sword strike/block and timing. Show control diagrams dynamically based on keyboard/touch/gamepad and remappings. Let the player practice a combination until successful without a timer or penalty. Add an in-game Help option, pause on help, and remember completion per profile.

Optional enhancements: left-handed controls, adjustable difficulty, reduced flashing, practice mode, quick restart of current level, level selection for unlocked levels, on-demand hints (no network), and clear failure/retry screens. Hints may be static or algorithmic; do not alter original physics or silently auto-solve. No ads, lives purchases, forced video or online walkthrough dependencies.

## 7. Campaign rules, timer and difficulty

### 7.1 Modes

| Mode | Default behavior | Result policy |
| --- | --- | --- |
| Classic | Original 60-minute challenge, authentic movement, combat and traps, default guard strength 100%, original campaign content only when authorized. The player may add 15 minutes at a time from the pause menu (#205). | Classic records; no level skips, rewinds or assisted rules. A run with added time is a finished campaign but never a "Time to spare" record. |
| Relaxed | No campaign countdown failure; same movement/combat; adjustable guard strength | Separate records, clearly labeled. |
| Practice | Unlocked level/training room, restart and learn freely, optional assist features | No classic campaign completion credit. |

Offer optional difficulty presets (for example original 100%, easier 50%) mapped to verified upstream strength behavior; record rule configuration in the save/result, not only settings. Do not label 0% or arbitrary health as classic. Settings that affect campaign rules apply to the next campaign or an explicitly marked assisted branch; display/audio/control changes apply immediately. Do not claim all upstream campaign levels or cutscenes are correct until tested end-to-end. Source options mention levels 1–14; inspect actual level transitions and ending rather than assume a count.

### 7.2 Time semantics

The upstream uses Date and URL-minute rounding. Replace this with one monotonic active campaign clock aligned with the SDK; store precise elapsed or remaining milliseconds, never reconstruct from wall-clock timestamps or URL parameters. Define whether intro/cutscene time counts based on verified original behavior and record that decision. Active play counts only during foreground play; pause/background, app killed, menus, loading, offline time and device clock changes must not consume time. Classic challenge remains 60 minutes of relevant play, not 60 wall-clock minutes after install. Freeze simulation and timer together. Ensure pause/resume and a session restart cannot refill a classic campaign timer.

Preserve source simulation cadence (world update observed at 80ms); use a monotonic accumulator where necessary, bounded catch-up, no giant delta after background, no frame-rate-dependent physics. Rendering can run at display refresh rate. Keep classic countdown/health behavior tested against reference and clearly document intentional Ludexa pause differences.

### 7.3 Progress and completion

Map authentic death/retry, health and level transitions from upstream behavior. Death normally restarts the level per source rules, not the entire session unless timer expires or the player confirms a new campaign. Save unlocked levels and practice availability locally. Complete campaign only on verified final-game event, not on a query change, arbitrary level jump or closing a cutscene. Record failure or abandonment consistently with existing game SDK semantics, and do not manufacture points in a game traditionally measured by survival/time.

## 8. Persistence — integrate, do not invent a second store

### 8.1 Two-tier state

The current SDK expects a pure deterministic GameEngine, validates state, saves every accepted action, coalesces revisions and records a result once. A legacy real-time Phaser engine is not a pure reducer. Do not pretend it is one, serialize a Phaser object graph or dispatch every animation frame into React and IndexedDB.

Use a pure campaign reducer for durable state and explicit runtime checkpoint events. Keep transient per-frame state and physics in the runtime. Define serializable checkpoint schema, validate, migrate and commit via existing SDK controller. Use bounded checkpoint intervals and meaningful events, not each input tick. A generic optional real-time lifecycle/checkpoint seam is acceptable only if the current SDK cannot support this cleanly; preserve existing pure turn-based behavior, tests and API compatibility.

Illustrative state:

```ts
interface CampaignCheckpoint {
  schemaVersion: number;
  contentPackId: string;
  contentVersion: string;
  engineVersion: string;
  mode: 'classic' | 'relaxed' | 'practice';
  levelId: number;
  checkpointKind: 'level-start' | 'room-safe' | 'exact';
  elapsedActiveMs: number;
  maxHealth: number;
  currentHealth: number;
  guardStrength: number;
  unlockedLevels: number[];
  deaths: number;
  completedLevels: number[];
  rngState?: number;
  roomState?: ValidatedRoomState;
}
```

The final schema must include any state necessary for promised fidelity (inventory, sword state, actor position/animation phase, enemies, potions, gates, loose tiles, triggers, camera/room, pending events, campaign flags, RNG, precise timer) or explicitly choose a checkpoint that resets those elements. Never label a coarse level restart as exact resume. Do not store credentials, runtime functions, DOM objects or asset binaries.

### 8.2 Save strategy and release scope

- P0: durable level-start checkpoints with exact campaign time, health, mode, difficulty, unlocked progress and appropriate initial level state. Resume must clearly say "Resume from start of level" when that is the actual granularity.
- Target for production-quality mobile experience: safe room checkpoints or exact snapshot if feasibility spike proves deterministic restoration. Prefer a stable room boundary/safe moment rather than half-simulated combat; show what will be restored. Test enemies/traps/potions/room flags. If exact resume is not achieved, explicitly report it and secure owner acceptance before marketing it as exact. Do not use misleading Continue copy.
- Save on level transition, safe room/checkpoint, death/retry, pause, visibility/background and Save & exit; periodic bounded dirty checkpoints during long sessions (e.g. 5–10 seconds if safe). On lifecycle changes persist the last consistent state immediately; await flush when possible, never rely on async unload.
- Save operations serialize/coalesce through SDK revisions; no unbounded action queue. Maintain one authoritative timer and reject stale runtime events.
- Validate all imported/decoded data: finite bounded values, supported IDs, content version/hash, known flags and actor state; handle invalid newer versions safely. Preserve older save data or mark set-aside according to SDK recovery; do not silently erase data or start a new session that overwrites the only valid save.
- On app kill, device reboot, upgrade and profile switch, restore the last committed checkpoint. Distinguish committed, pending and failed saves; show actionable local persistence errors on pause/settings instead of claiming success. No network dependency.
- Use versioned migration fixtures. If a pack or level revision becomes incompatible, retain the save and explain the missing matching content; no forced restart.
- Reuse existing backup sync where supported, verify what data it currently backs up, and do not promise cross-device active saves unless implemented. Sync permitted structured state/results/settings only, never pack assets. On concurrent active-save conflicts use existing conflict policy or preserve both; no silent overwrite.

### 8.3 Results and achievements

Integrate with GameModule statistics, resultsSummary, summarizeSave, settings and abandonResult if appropriate. Use the existing resultIdFor(sessionId) idempotence. Record a campaign completion/failure once, not a result on every room or death. Per-level milestones belong to campaign history/checkpoint events unless a separate result schema is justified.

Suggested statistics: campaigns started/finished, classic completions, best classic completion time, levels reached/completed, deaths, play time, relaxed/practice records separately. Achievements: first level, first successful ledge grab (if persisted as a milestone), first duel, reach a milestone, finish campaign, finish classic with time remaining. Use deterministic results-based rules wherever possible and durable milestone records for mid-campaign unlocks if the SDK supports them. No fabricated score or global leaderboard; offline results are self-reported. Clearly distinguish practice/assisted runs.

## 9. Offline assets, Android and PWA release engineering

- Use the existing Vite, Android bundled runtime and EAB release pipeline. The shared game is a lazy-loaded local module, not an externally hosted microfrontend.
- Generate a deterministic asset manifest from the authorized pack and runtime, including maps, JSON atlases, animations, bitmap font metadata and textures, music/SFX, all JS chunks, any workers and fallback assets. Validate filenames/case and hashes. Do not assume Vite/Workbox includes dynamically referenced public assets automatically.
- Verify the complete manifest in the built web output, Android APK and PWA precache configuration, including binary audio and non-imported JSON. Exercise every level's asset references, not only the first room. If asset size requires cache configuration changes, preserve storage limits and truthful offline readiness. Existing installed games stay ready across updates.
- Runtime asset URL resolver rejects remote origins, arbitrary user URL, traversal and missing files. No network fallback. Local reads use the app's approved origin and asset loader. No remote telemetry, external credits requests or auto-update while playing; external attribution links are optional user clicks outside privileged game context.
- License/provenance gate runs before packaging. Public artifacts and source contain no restricted pack bytes. Personal imports are not copied to cloud or shared caches/artifacts.
- Lazy load renderer on game entry and dispose on exit. Keep shell startup unaffected. Profile APK growth and PWA cache size; monitor the EAB release size limit before shipping. Compress permitted assets without visibly degrading classic art/audio; avoid packaging unused community levels or duplicate runtime libraries.
- Validate web service worker activation between sessions, not mid-game. An older cached version and its save codec should remain coherent until update is complete.
- Use current Android offline acceptance workflow; extend it to drive real gameplay, not just detect a canvas. Test clean install with airplane mode before first launch, no backend/account, reboot, force-stop and upgrades.
- No new Android permissions unless a concrete need is reviewed. Preserve WebView navigation/CSP/asset-origin protections and do not enable remote scripts or broad JS interfaces.

## 10. Performance and reliability targets

These are proposed measurable release targets, not current benchmark results. Measure on a representative modern Android phone/foldable and a midrange Android device, plus desktop Chrome. Document actual device, OS/WebView/browser, build type, resolution and measurement procedure.

| Metric | Target / gate |
| --- | --- |
| Library launch | No material regression relative to pre-integration baseline; no eager Phaser init. |
| First game ready | Aim for <3 seconds from Play on modern local device, <5 seconds on representative midrange; show local loading indicator. |
| Rendering | Target display-smooth 60 FPS where available, stable simulation cadence independent of render FPS; no sustained jank during ordinary rooms. |
| Input | Target visible control feedback within one display frame and gameplay response by next eligible simulation tick; measure end-to-end p95, initial target <=120ms on modern device; preserve intentional animation timing. |
| Persistence | No synchronous blocking disk writes on hot path; bounded coalesced checkpoints; forced-stop recovers committed checkpoint. |
| Memory | Repeated mount/play/exit cycles do not leak active canvases, timers, listeners, audio or monotonically increasing retained runtime instances. Profile heap after 20 cycles. |
| Battery/thermal | Pause rendering/audio/polling when backgrounded or exited; no uncontrolled catch-up. Record a 30-minute play session and investigate excessive drain/thermal throttling. |
| Assets | 100% of required enabled-pack assets available locally; no essential runtime network requests. |

Use performance marks and local developer instrumentation, not external tracking. Compare input and simulation behavior across 60/120Hz devices. Report regressions, trade-offs and measured evidence rather than claiming optimization from code inspection alone.

## 11. Verification matrix

Follow AGENTS.md: real headful Chromium/Chrome under Xvfb when needed, no headless browser binaries or flags. Use Vitest for pure modules, headful Playwright for UI/PWA, Android emulator/instrumentation for APK and real-device evidence for touch/foldable/physical controller and audio behavior. Use invented profiles/fixtures and cleared test assets. Record commands and actual outputs in issues. All required P0 tests must pass before release; never silently skip.

| ID | Acceptance test |
| --- | --- |
| RIGHTS-01 | Provenance manifest, code/dependency licenses, permitted asset profile and notices verified; public build excludes restricted assets. |
| INT-01 | Game appears in existing registry/library, loads lazily, uses same local profiles, settings, stats and lifecycle; Solitaire and existing tests pass. |
| INT-02 | 20 mount/exit cycles, profile switch, new campaign and another game: no stale canvas/input/audio/events; no global URL/history mutation. |
| FID-01 | Reference movement, running jump, careful walk, ledge grab, climb, crouch, sword attack/block, potions, gates/traps and health compared to authorized baseline. |
| FID-02 | Authorized campaign traverses each level and cutscene, ending and timer/death/restart paths; verify no missing asset or broken special event. |
| IN-01 | Desktop arrows + Shift, running jump and Shift-held grab; both Shift keys, rapid taps, remap, pause, focus loss and unrelated browser input. |
| IN-02 | Android simultaneous touches: hold direction + Jump, add/hold Action, release in different orders; drag/cancel/lost pointer capture; no stuck inputs. |
| IN-03 | Touch controls can be sized, repositioned, mirrored, made transparent and reset; settings persist offline; no obscured essential HUD or overlaps. |
| IN-04 | Keyboard + touch + gamepad coexist; release one source while another remains held; deterministic opposing direction handling. |
| IN-05 | Actual Bluetooth gamepad connection, movement, buttons, remap, disconnect/reconnect, pause; fallback when API unavailable. |
| UX-01 | Compact portrait/landscape, cover/folded and unfolded layouts, tablet, desktop, safe-area insets, resizing/rotation without reset; no clipping. |
| UX-02 | Tutorial, keyboard-only menus, visible focus, contrast, reduced motion, audio/haptics controls, fullscreen failure and Android Back behavior. |
| TIME-01 | Classic precise active clock, relaxed mode, pause/background/reboot/device-clock changes, no timer reset or double-count. |
| SAVE-01 | Level/room/exact granularity as promised; save and resume after force-stop, reboot and signed in-place upgrade; no duplicate records. |
| SAVE-02 | Corrupt/older/newer save, missing pack, concurrent writes, profile switch and storage failures handled without silent deletion or false success. |
| SAVE-03 | No per-frame persistent writes, checkpoint coalescing and flush verified under rapid events; optional backup obeys existing scope and rights. |
| OFF-01 | Clean APK install, airplane mode before first launch, no sign-in or server; all included authorized levels play with audio and saves. |
| OFF-02 | PWA precached fully; close/reopen offline and start the game even if never opened previously; missing/partial cache is not marked ready. |
| OFF-03 | Intercept non-local traffic, backend/DNS failure and token expiry; gameplay and other games unaffected. No external resource loads. |
| OFF-04 | Personal pack flow, if enabled: local import in airplane mode, rejection of invalid/malicious archives, persistence and honest readiness label. |
| SEC-01 | No broadened WebView permissions/CSP, remote navigation, arbitrary JS execution, network API imports or cross-game dependencies. |
| PERF-01 | Measure render/input/startup, 20-cycle disposal and background pause targets on named devices; document deviations and corrections. |

A test that loads an upstream website, uses a warmed browser cache instead of the APK, or simply finds the canvas is not evidence of offline gameplay. Where physical device evidence is unavailable, mark it unverified and do not claim tested compatibility.

## 12. Implementation epic — work packages for Claude Code

Create a new epic and child issues after checking existing issues. Use the repository's issue template, prerequisites and epic branch strategy. These are proposed work packages, not existing issue numbers. Parallelize only independent items. Every issue must include acceptance tests, verification commands and documentation updates. Do not modify the existing epic #2 integration branch. Do not use unresolved rights as a reason to stop all engineering: proceed with cleared fixtures while the asset decision is pending.

| WP | Work | Depends on | Exit evidence |
| --- | --- | --- | --- |
| A | Baseline reconciliation, provenance/rights audit, asset profile decision, upstream pin, ADR | Existing playable epic merged | Inventory, reviewed decision and safe fixture path. |
| B | Isolated Phaser compatibility spike, local asset resolver, security and mount/dispose | A (cleared fixture sufficient) | Real headful/Android local interactive room; documented patches. |
| C | GameModule manifest, campaign engine, runtime lifecycle/SDK adapter, registry | B | Library -> game -> exit, independent SDK tests, no regression. |
| D | Unified input core, keyboard bindings, edge/held handling and deterministic tests | B | Unit and desktop chord/focus tests. |
| E | Mobile D-pad, Jump/Action, multi-touch, customization, responsive layouts | C, D | Real touch chord and responsive evidence. |
| F | Gamepad adapter, mapping and calibration, disconnect safety | D | Browser and actual Android controller evidence; fallback. |
| G | Campaign clock/modes, checkpoint schema, persistence, save migration and recovery | C | Timer/death/resume/profile tests and exact granularity decision. |
| H | Game details, pause, training, menus, audio/display settings, fullscreen and accessibility | C, D; integrate E/G | Polished consumer UX, screenshots and user flows. |
| I | Campaign fidelity, authorized level progression, results/stats/achievements | A, B, G | End-to-end campaign and deduplicated results; rights gate. |
| J | Asset manifest, APK/PWA inclusion, local import profile if required, packaging gates | B, C; rights path selected | Fresh-install offline and cache tests, artifact manifest evidence. |
| K | Performance, security, physical devices, cross-game regressions, release documentation | E–J | Required test matrix green, limitations documented, final PR. |

### Definition of done for implementation

1. The owner can launch the authorized classic experience they selected (or an explicitly agreed fallback), as a game within Ludexa, not an external page.
2. One APK and web app use the same game code; no backend/login/connection is needed to play the bundled game.
3. Visible, customizable, reliable multi-touch controls allow running jumps, grabbing ledges and combat; desktop keyboard retains the classic controls; tested supported physical controller works.
4. Layout is excellent on compact phones, landscape, foldable unfolded displays and desktop, with readable pixel art, controls and safe lifecycle.
5. Campaign progression, timer, sound, settings, save/resume and results work through Ludexa's existing services. Resume precision and content rights are explicit and truthful.
6. Offline, rights, security, game fidelity and existing-game regression gates pass. No ad/tracking SDK, forced network, insecure legacy bridge or remotely loaded engine.
7. Documentation includes actual supported devices/controllers, controls guide, asset profile, known limitations, build instructions and verification evidence. Reviewed PR reaches main only after checks.

## 13. Decisions requiring evidence or owner approval

- Rights to distribute the exact original art, levels, music and branding are not established by the source license. Confirm authorized profile, lawful local-import option or original-content fallback before public release.
- Exact save restoration is an engineering question; do not promise it until the runtime snapshot/restore spike succeeds. Level-start is the minimum, room-safe/exact the target.
- Phaser 2.6.2 is the reviewed upstream version; compatibility/security and any upgrade path must be proven, not assumed.
- Proposed game ID, modes, input customization, timer semantics and performance targets are initial design choices; record deviations in ADRs and obtain approval if they materially change the classic experience.
- The existing SDK is intentionally pure. Introduce only the smallest generic real-time seam justified by the integration, preserving turn-based games and EAB boundaries.
- This document is a design deliverable. No game integration, legal clearance, device testing, build or release has been performed.

**Ultimate success:** the original-feeling adventure is as natural to play with two thumbs on a phone as with arrows and Shift on a desktop. Close Ludexa halfway through a campaign, reopen it without a connection, and continue from the promised checkpoint. The experience is polished, faithful, locally owned, and part of the same growing game library — not a browser shortcut.
