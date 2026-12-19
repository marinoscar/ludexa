# Retro Adventure (PrinceJS integration): runtime decision record

Status: accepted. Issue #76 (E02.1), epic #75. Spec: [docs/specs/princejs-integration.md](../specs/princejs-integration.md) (the spec). Design issue #71.

This record fixes how the PrinceJS runtime runs inside Ludexa. Later E02 issues cite it, and each one updates the section it decides. A change to a decision is a change to this file in its own PR.

## 1. Baseline reconciliation

The spec was written against `epic/2-playable-ludexa` at `cf5689e`. E02 starts from `main` at `4e0f29f`, which is epic #2 merged (PR #31).

| Spec assumption (§2.2) | Merged baseline | Resolution |
|---|---|---|
| `GameManifest`, pure `GameEngine`, `GameModule`, `GameViewProps`, `createGameController`, `SaveStorePort`, `activeMs`, statistics, results | Present, with the same names (`packages/game-sdk/README.md`). Also `abandonResult`, `showsResults`, `summarizeSave`, `loadSettingsView`, `statistics`, `resultsSummary`, `newGameSetup`. | Use them as they are. Spec §4.4 is illustrative; the adapter follows the real SDK. |
| Static registry with lazy views | `packages/game-registry/src/games.ts`, validated by `defineRegistry`. Every module is in the bundle, the APK and the precache. | Register `@ludexa/game-retro-adventure` there (#82). |
| Architecture test forbids network APIs in games | `test/architecture/check-imports.ts` rejects `fetch(`, `XMLHttpRequest`, `WebSocket`, `EventSource` and `sendBeacon` in `games/<id>/src`. | Ludexa's own game code stays clean. The pinned third-party engine stays out of `src` (§4), and a runtime test proves no request leaves the page (#81). |
| IndexedDB persistence | `packages/local-storage`, behind `SaveStorePort` and `SettingsPort`. | Campaign saves go through the SDK controller. A personal pack's bytes have no SDK port today, so #96 adds the smallest generic seam (§7). |
| Mandatory headful browser tests | `AGENTS.md`: Playwright `headless: false` under `xvfb-run -a`. | Applies to every E02 browser test. |
| Bundled Android runtime | `docs/decisions/android-bundled-runtime.md`. `WebViewAssetLoader` serves the app origin with CSP `script-src 'self'` (no eval, no inline script), `media-src 'self' blob:` and `connect-src 'self'`. | The runtime must work under this CSP, which never changes for this game (§5). |
| Page CSP on the web | `PAGE_CSP` meta (`font-src 'self'; img-src 'self' data: blob:`) on top of nginx's header. | Same rule. |
| PWA precache | `apps/web/build-config/precache.ts` precaches every file in `dist/`. | Engine and fixture files emitted into `dist/` are precached with no extra configuration (#97 proves it). |

There is no other drift. The spec's prerequisite (epic #2 merged) is met.

## 2. Upstream pin

| Item | Pin | Evidence |
|---|---|---|
| PrinceJS (game code, `src/**/*.js`, 31 files) | `oklemenz/PrinceJS@ea1a97a763ac78fee5b35129e2841ef31531328e` | The Unlicense (`LICENSE` at that commit). #80 records the file list and hashes in `vendor-manifest.json`. |
| Phaser | npm `phaser@2.6.2`, exact version | MIT. `sha512-BqXkeptSDPYI7lr4XP3O8sA+FSbZpr3v8OoCZsE4C2y+PKf+f2fi6kExg8toDDcVUVjcXmMNYm08kUJpWrXpig==`. Upstream's `lib/phaser.js` and `lib/phaser.min.js` are byte-identical to the npm package's `build/phaser.js` and `build/phaser.min.js` (sha256 `fccdbcbc…8988` and `68f5e6a9…1b978`). So Ludexa takes Phaser from the npm lockfile instead of vendoring the upstream copy. |
| Load order | `index.html` at the pin: Phaser, then `Boot`, `Preloader`, `Game`, `Utils`, `Title`, `EndTitle`, `Credits`, `Cutscene`, `Scene`, `Level`, `LevelBuilder`, `Actor`, `Fighter`, `Enemy`, `Kid`, `Mouse`, `Interface`, then `tiles/*` (Base first). | The vendoring script concatenates in exactly this order (#80). |

The build never references a branch, a CDN or princejs.com. The upstream repository's `assets/`, `converter/` and `lib/` are **not** imported (§3).

## 3. Content profile: personal local asset pack

The owner chose spec §3 profile 2 (2026-12-17).

- Every file under upstream `assets/` (atlases and their PNGs, animation tables `anims/*.json`, levels `maps/**`, cutscenes, the bitmap font, music, sound effects, title art, web icons) is **restricted**. None of it may be committed, uploaded, attached to CI artifacts, served by Ludexa's web server or synced. #77 lists the provenance per asset class and adds the CI gate.
- The animation tables count as restricted content, not engine code. They encode the original game's movement data, and their provenance is not established.
- Engineering and CI use an **original fixture pack** (#78). It has the same file layout, generated art, original small levels and an original, reduced animation table. It proves integration, lifecycle, input, saves and offline packaging. It does **not** prove fidelity to the original game. Fidelity (FID-01, FID-02) is checked only on the owner's own imported pack, locally (#98).
- The owner imports a pack from a local file, offline (#96). The game shows *Ready offline* for a pack only after a complete validated import. The bundled fixture pack is labelled as a practice pack, never as the original campaign.
- The display name is the neutral **Retro Adventure**, and the game id is `retro-adventure`. No original title, logo or mark appears in Ludexa's own UI. The id is permanent once saves exist.

## 4. Runtime architecture

- **No iframe and no remote page.** The runtime renders into a canvas inside the game's React view.
- **Phaser is a library global, PrinceJS is not.** Phaser 2.6.2 and its bundled PIXI and p2 are written to attach to `window`. Ludexa loads them once per page as one classic script and never mutates them, which is what a library global means here. The PrinceJS namespace is **not** global. The vendoring script wraps the 31 upstream files in one factory, `LudexaRetroLegacy.create(Phaser, host)` (the page's only new global besides the library's), that returns a fresh namespace per instance. A `host` object of Ludexa callbacks replaces `window`, `location`, `history`, `Date` and the document lookups.
- **One same-origin classic script.** The factory and Phaser are emitted as one hashed `.js` file in `dist/assets/` (no eval, no inline script, so `script-src 'self'` holds). The adapter adds it with a `<script src>` element on first entry to the game, so the shell's start-up is unaffected. The file sits in the build output, so the precache and the APK carry it.
- **The third-party code lives outside `src`.** It is in `games/retro-adventure/vendor/`, which holds the unchanged upstream sources, the ordered `patches/`, `vendor-manifest.json` and the generated bundle. Ludexa's game code in `src/` stays under the architecture test unchanged. Phaser's built-in loader still contains `XMLHttpRequest`, but Ludexa never calls it: the patched Preloader fills Phaser's cache directly from the pack (`cache.addTextureAtlas`, `addJSON`, `addBitmapFont`, `addSound`). A headful test with every non-local request intercepted proves that nothing is requested (#81).
- **Removed from normal play** (patch series, #80):
  - URL query read/write (`Utils.applyQuery`, `clearQuery`, `history.replaceState`);
  - `window.onload`;
  - document-wide canvas and fullscreen handling;
  - the Plus/Minus level skip and the `R`, `A`, `L` restart, level-restart and next-level keys;
  - the `X` double-use;
  - wall-clock `Date` timing.

  Level selection and restart move to Ludexa's confirmed menus.
- **Spec §4.4 bridge**, with this module split:
  - `src/runtime/adapter.ts`: the typed `AdventureRuntime` (`mount`, `start`, `setInput`, `setViewport`, `setAudio`, `pause`, `resume`, `snapshot`, `subscribe`, `destroy`);
  - `src/runtime/runtime-events.ts`: events tagged with session and generation;
  - `src/runtime/assets.ts`: the pack resolver;
  - `src/runtime/clock.ts`: the active clock.

## 5. Security posture

- The CSP is never relaxed for this game, on the web or on Android. No `unsafe-eval` and no `unsafe-inline` script. #79 records every violation found and its fix.
- No new Android permission and no new JavaScript interface.
- A pack is data only. Its JSON is parsed, its images and audio are decoded with limits, and no script or HTML file is accepted (#96).

## 6. Owner decisions carried by this epic

| Topic | Decision |
|---|---|
| Resume granularity | Level-start is the minimum, and Continue says *Resume from start of level*. Room-safe or exact only if #92 proves it. |
| Modes | `classic`: 60 minutes of active play, guard strength 100 %, no skips. `relaxed`: no countdown failure, adjustable guard strength. `practice`: unlocked levels, free restart, no completion credit. |
| Opposite directions | Resolve to neutral. |
| Time | One monotonic active clock. Background, pause, menus, loading, cutscenes and device clock changes consume no campaign time (#90, §10). |

## 7. Smallest generic SDK seam (#84 decided; #96 proposed)

The SDK stays pure and turn-based. The adventure's durable state is a pure reducer over runtime checkpoint events, so it fits `GameEngine` without a new seam (#84).

**Decided in #84: no seam.**
- The actions are the runtime's events: `levelStarted`, `levelCompleted`, `died`, `timerExpired` and `campaignCompleted`. They go through the existing `createGameController` and `SaveStorePort`.
- One event is one committed revision, and events that arrive faster than the store writes coalesce into sequential saves (`games/retro-adventure/test/campaign-controller.test.ts`).
- The state (`src/campaign/state.ts`) holds nine numeric and string fields. The validator refuses any other field, any non-plain object and any function, so no Phaser object can reach a save.
- The one SDK addition so far is #82's optional `GameModule.availability`, which only affects the library card. The personal pack's bytes need device storage that a game may not touch directly. #96 adds one optional, generic port to the services a view gets: `content`, the game's own locally imported content packs. It lists, reads and removes packs, has a separate IndexedDB database, and is never synced or exported. It is optional, so Solitaire and the test game are unchanged.

## 8. Open questions and the issue that closes each

| Question | Closed by |
|---|---|
| Does Phaser 2.6.2 run under Ludexa's CSP on current Chromium and Android WebView, and with WebGL or Canvas? | #79 |
| Do cutscenes count toward Classic time? Verified against upstream behaviour. | #90: **no**. See §10. |
| Is room-safe or exact resume deterministic? | #92 |
| Is the Gamepad API available in the Android System WebView, on a physical controller? | #89 built the source and the fallback (the settings say "Controllers can't be used here" where `navigator.getGamepads` is missing, and touch and keys go on). Tested on a fake Gamepad API only: a physical controller on desktop Chrome and in the WebView is **unverified** until #99's device run. |

## 9. Phaser 2.6.2 compatibility and security audit (#79)

The spike ran the pinned upstream, unchanged, from a local static server that sends Android's bundled-runtime CSP verbatim (`WebAssetResponder.CONTENT_SECURITY_POLICY`). It used the owner-supplied original assets, kept locally and never committed. Browser: headful Chromium 158 (Playwright, `xvfb-run -a`, SwiftShader GL).

| Check | Result | Decision |
|---|---|---|
| WebGL renderer (`Phaser.AUTO`) | `renderType` 2 (WebGL). Boot, Preloader, Title and Game reached; the first room renders and the HUD reads 60 minutes. | Keep `Phaser.AUTO`. |
| Canvas renderer (`Phaser.CANVAS`) | `renderType` 1. Same states reached. | The tested fallback after a WebGL failure or context loss (#94). |
| CSP `script-src 'self'` | One violation: the inline `oncontextmenu` attribute on upstream's `index.html` `<body>`. The engine itself needs no inline script, `eval` or `new Function` (none in `phaser.js`: `grep -c` = 0). | Not imported: Ludexa has no upstream HTML. The context menu is suppressed on the game surface by the view (#87). |
| `connect-src 'self'`, `media-src 'self' blob:` | Upstream loads JSON and MP3 over XHR from the same origin. | Never used: the patched Preloader fills Phaser's cache from the pack (§4), so nothing is requested. |
| Network | No request left the origin. | #81 makes this a test with interception. |
| Known vulnerabilities | `npm audit` on `phaser@2.6.2` alone: **found 0 vulnerabilities** (2026-12-17). | Pin exactly. Renovate must not upgrade it without a new audit; Phaser 3 is not a drop-in replacement. |
| Deprecated APIs | Vendor-prefixed fallbacks (`webkitAudioContext`, `mozRequestAnimationFrame`) are unused on current engines. Canvas2D warns `willReadFrequently` on `getImageData` (a performance hint only). | Accept. |
| Global side effects | Phaser registers window `resize`, `blur`/`focus`, `visibilitychange`, keyboard listeners on `window` and a RAF loop, and installs `window.Phaser` and `window.PIXI`. | #80 stops Phaser's own keyboard at boot and #86 scopes Ludexa's keyboard capture to the focused game screen and proves `game.destroy()` plus Ludexa's own teardown leave no listener, timer or canvas behind (20-cycle test). |
| Web Audio | The context starts suspended until a user gesture; upstream resumes it on the first input. | Keep: the Play button is the gesture (#93/#94). |
| Android System WebView | **Unverified here**: this container has no KVM, so no emulator runs locally. | The Android CI workflow's emulator run covers it once the engine is in the APK (#97). Until then the claim is not made. |

No relaxation of CSP or of the Android navigation policy is needed.

### 9.1 Two library-wide references to a destroyed game (#83)

The heap check that #83 added found that every destroyed session kept its `Phaser.Game` alive, along with its sound manager and `AudioContext`. That was about 1.4 MB per game played, for the life of the page. Phaser 2.6.2 holds a game through two references that outlive it:

- **`PIXI.game`.** It points to the last game constructed.
- **`PIXI.CanvasPool.pool` entries whose `parent` is a game object.** The WebGL debug canvas (`Phaser.Utils.Debug`) is never handed back to the pool.

`releaseGameReferences` (`src/runtime/legacy.ts`) clears both after `destroy()`. A freed pool entry is reused.

The same test also exposed an `AudioContext.decodeAudioData` callback that fires after the player has left. It wrote to the destroyed game's `cache` and threw into the page. A destroyed game's `cache` is now `INERT_CACHE`, where every method is a no-op. Phaser itself is not edited (it is the pinned npm package).

Two checks now guard this:
- `games/retro-adventure/e2e/disposal.e2e.mjs`: 0 `Phaser.Game` retained after 20 destroys and a forced collection.
- `apps/web/e2e/retro-adventure.e2e.mjs`: the heap is sampled every 5 cycles.

## 10. Campaign time and the modes (#90)

**The clock.** `src/runtime/clock.ts` is the only campaign clock.
- It advances by one world step (80 ms) each time the patched `Game.updateWorld` runs (`host.tick(80)`, patch 0002). The wall clock is never read: the upstream's `Date` start time and URL minutes are patched out.
- One tick never adds more than one world step, and the value never decreases.
- Phaser's timer (`time.events.loop(80, updateWorld)`) runs the loop at most once per rendered frame. It re-bases itself after a gap longer than its one-second cap, so a long frame or a return from the background is never paid out at once.
- The world cadence does not follow the display rate. The library e2e (section 11) paces frames at 30 Hz and as fast as the container renders (about 65–75 frames/s: software rendering cannot reach 120). Both runs measured 989–991 ms of campaign time per wall second. A real 120 Hz display is **unverified** until #99.

**What consumes time.** Only foreground play in the Game state.
- **Pause and background:** the pause menu, a hidden page, a lost window focus and `pagehide` pause the Phaser game, so no world step runs. The e2e hides the page for 3 s; the clock moved only by the 400 ms of play after Resume.
- **Loading and menus:** the Boot and Preloader states run no world step.
- **Cutscenes: do not count.** This differs from the upstream web port. Upstream measures `new Date() - startTime`, so its countdown runs through cutscenes, between-level loading, a hidden tab and a closed page. Ludexa counts active play only, so a cutscene costs nothing. This is the same reason pause and background cost nothing.
- **Device clock changes:** these cannot affect anything, because no wall time is read.

**Durable time.** The save (schema version 2) holds `elapsedMs`, `clockStarted` and the mode's `rules`.
- Each runtime starts from the saved value. The view copies the runtime's clock into the campaign (`clockSynced`, not a move) on pause, every 5 s of play, before every campaign event and on leaving.
- The reducer keeps the larger value, so a restarted or stale runtime cannot wind it back.
- A killed app loses at most the last 5 s of play, in the player's favour, and never repeats time.
- A Classic timeout records the full 60 minutes.
- Version 1 saves are upgraded with time zero and their mode's default rules.

**Modes.** The rules are fixed when a campaign starts, from the mode and the profile's settings at that moment (`defaultOptions(mode, settings)`, `src/campaign/mode-settings.ts`). They are kept in the save and the result, and a save that claims Classic with other rules is refused.

| Mode | Countdown | Guard strength | Counts as finished | Start level |
|---|---|---|---|---|
| Classic | 60 minutes of active play, plus any time the player adds (§20) | 100 % | yes | 1 |
| Relaxed | none (time is still recorded) | 25, 50, 75 (default) or 100 %, `relaxed.guardStrength` | yes | 1 |
| Practice | none | 100 % | no | any level reached in Classic or Relaxed (`progress.highestLevel`), `practice.startLevel` |

- A change to a mode setting applies to the next campaign. Display, audio and control changes apply immediately.
- Free restart in Practice uses the runtime's `restartLevel`; the pause menu's Restart level comes with #93.

## 11. Saves: format, moments, upgrades and recovery (#91)

**The checkpoint.** A campaign save is a level-start checkpoint (spec §8.1), save schema version 3 (`src/campaign/state.ts`). It holds:
- mode and rules (time limit, guard strength, completion credit);
- level, health and maximum health to enter it with;
- active campaign time and whether the clock started;
- deaths, levels completed and skipped, and the highest level reached;
- the content pack id and version and the engine build it was played with (`src/runtime/engine-version.ts`);
- `checkpointKind: 'level-start'`.

The validator refuses any other field and any value out of range: an unknown checkpoint kind, a level past the highest reached, or a content tag that is not short plain text. Nothing of the engine (objects, functions, frames) can reach a save.

**When it is written.** One write per committed change, through the SDK controller:
- a level starts, a level completes, a death, the end of the campaign;
- the clock copy (on pause, every 5 s of play, before each campaign event, on leaving);
- the content binding;
- the host's own `pagehide` and background flush.

Writes run one at a time, and a burst coalesces. In the unit test, 61 events in a burst made fewer than 10 writes. In the browser, 10 s of play made 2 writes. Nothing is written per frame, and nothing relies on `unload`.

**Upgrades.** `migrateCampaign` upgrades one version at a time: 1 → 2 (time zero, the mode's default rules), then 2 → 3 (unbound content, level start, the current level as the highest). The host rewrites an upgraded save in the current version, under the same record, so there is no duplicate. Fixtures for every version are in `test/fixtures/saves/`.

**Recovery.**
- **A save from a newer version, or one that fails validation:** the SDK sets it aside (marked abandoned, with its bytes kept) and a new campaign starts. It is never deleted.
- **A save made with other content** (another pack id or version): it is kept, the engine does not start, and the game names the files it needs. A newer engine build on the same files is recorded and plays, because a level start does not depend on engine internals.
- **A failed write:** the pause menu says *Not saved*, play goes on, and the next change or Save and exit retries. Save and exit leaves only once the save is confirmed; otherwise it says so, and leaving without saving is the player's choice.
- **New game:** the host's New game asks before it ends a campaign in progress. No campaign is overwritten silently.

**What Continue says.** The library's Resume card and the game's page show `GameModule.resumeLine` (a new optional SDK field), for example *Classic · Level 2 · 0:30 · Resume from start of level*. The pause menu says *Continue starts again at the beginning of this level.* #92 decides whether anything finer than a level start is offered.

**SDK seam (generic, optional).**
- `SessionSnapshot.saveStatus` (`saved` | `pending` | `failed`) and `GameController.save()`.
- On the view: `GameViewProps.saveStatus` and `save`.
- `GameModule.resumeLine`.

A game that ignores them is unchanged.

**Sync.** Backup sync carries the session as the host stores it: this structured state and no pack bytes. The pack itself is never synced (§3).

**Evidence.**
- Vitest: `test/saves.test.ts`, `test/pause-save.test.tsx`, and the SDK's controller test.
- The library e2e, section 12: no per-frame writes; a reload after level 1 resumes at level 2; Saved, then Save and exit; the library line; a campaign made with other files is kept.
- Android: OFF-03 (force-stop) and OFF-04 (reboot) seed a Classic campaign, Save and exit, and verify that it comes back on the same level with at least its time (`OfflineResumeTest`).
- A signed in-place upgrade (OFF-07) is #97's.


## 12. Resume finer than a level start: spike result (#92)

**Decision: Continue stays at the start of the level.** Room-safe and exact resume are not offered. The saved checkpoint kind stays `level-start` (`CHECKPOINT_KINDS`), and the library and pause-menu copy stays *Resume from start of level*. Offering more needs a follow-up issue and the owner's approval after the work listed below.

**What the spike did.** `games/retro-adventure/e2e/resume-spike.e2e.mjs`, with its harness `e2e/resume-spike-harness.ts`, runs headful under `xvfb-run -a` on the fixture pack's level 1. The script is: hold right from tick 5 to tick 70; 140 world steps of 80 ms.
- **A. Level start.** It plays the level twice from a fresh start with the same input and compares the whole primitive world at every step: the hero, the enemies, every tile, the level, the game state and the pending engine timers.
- **B. Room-safe.** It snapshots that world at the step where the hero enters room 2, starts a fresh session, writes the snapshot's fields back, then plays on with the same input.
- **C. Exact.** The same restore, at step 30, in the middle of a room.

**Results** (`e2e/results/resume-spike.json`, not committed):

| Case | Result |
|---|---|
| A. Level start | Identical at all 141 steps. The inventory is 92 hero fields, 0 enemies, 60 tiles with 670 fields, 4 level fields and 12 game fields. One field is left out of the comparison: a torch's flame frame. It starts from Phaser's random generator, which is seeded from the clock, and it is drawing only. |
| B. Room-safe | Differs at once. The original had 2 engine timers pending; the restore has 0. Those are upstream `Utils.delayed` and `Utils.perform` closures, which cannot be written to a save. With timers set aside, the primitive world matched the original run for the 96 steps that followed. |
| C. Exact | The engine throws `TypeError: Cannot read properties of null (reading 'y')` 4 steps after the restore and stops stepping. The hero's action sequence and sprite state live in objects and closures that the snapshot cannot carry. |

**Why level start.**
- Level start is the one case that reproduces exactly. It is also the one that needs nothing from engine internals, so it survives an engine update (§11).
- Room-safe looks close, but the spike does not prove it. The level had no guard. The lost timers are real game behaviour (delayed door, sound and level-end steps). Sprite, animation and camera objects were not compared. A save that restores slightly wrong would break the "durable progress" promise worse than an honest level start does.
- Exact resume needs the engine's object graph saved and restored, which means changing upstream code throughout. That is out of scope for this epic.

**What would reopen it (follow-up, not this epic):**
- Make the upstream timers serializable: a scheduler that records named, data-only pending steps.
- Repeat B on levels with guards, potions and gates.
- Compare sprite and animation state.
- Run the comparison for every room boundary of an imported campaign.

Only after all of that passes can the room-safe kind be added to `CHECKPOINT_KINDS`, with a migration and its own Continue copy, and only with the owner's approval.

## 13. Menus, sound and display (#93)

**The game's page** keeps the library's generic layout (modes with Play or Resume, the settings sheet, statistics). A mode with a saved campaign also offers **New game**, which asks first: *Start a new game of Classic? Your saved game (Classic · Level 2 · 3:05 · Resume from start of level) ends and is not kept.* Only after the player says yes does it open the play page with `new=1`; the play page ends the saved campaign and then drops `new=1` from the address. Practice offers only the levels the player has reached (#90). The personal record and achievements are on the statistics page (#98). How to play is #95's.

**The pause menu** has Resume, Controls, Sound and display, Restart level, New campaign and Save and exit.
- Restart level and New campaign ask inside the menu. Focus goes to the safe answer (*Keep playing*, *Keep this campaign*). Esc answers no and gives focus back to the button that asked; a second Esc resumes.
- Restart level sends the engine's own restart command. The campaign clock goes on, so a restart never refills a Classic countdown. Practice says that restarts are free.
- New campaign ends the campaign through the host's New game, with no second question.
- The menu never shows a sign-in, sync or update prompt.

**The host's New game** (the play page's header) asks the question in the game's words when there is one. The new optional SDK field `GameModule.newGameQuestion(state)` gives it, for example *Start a new campaign? Your Classic campaign on level 1 (0:03 played) ends and is not kept.* Without it, the host asks only when `abandonResult` would record a loss, as before. So no campaign is ever ended without a yes.

**Sound and display** live in the settings sheet and the pause menu. They are stored per profile under the game's own keys (`sound.music`, `sound.effects`, `sound.muted`, `display.reducedFlashing`, `display.hud`, `display.retroScreen`), on the device only.
- **Volumes.** Music and effects volumes are independent. The runtime wraps Phaser's `SoundManager.add` once per session (`src/runtime/sound-mix.ts`). A sound loaded from a `music/` folder is music; everything else is an effect. A change also moves the sounds already playing.
- **Mute.** The game's mute adds to Ludexa's Sound switch (`ludexa.sound`), which always mutes the game too. The sheet says so.
- **Reduced flashing.** By default it follows the device's reduced-motion preference, and the player can turn it on or off. While on, the engine's `Utils.flashPattern` draws nothing: no damage, potion or shadow flashes.
- **Level and time line.** On by default. It sits under the picture: *Level 1 · 59:59 left* in Classic, *… played* otherwise.
- **Retro screen lines.** An optional CSS overlay over the picture, off by default. It is drawing only, and no input passes through it. The spec's 4:3 preset is not offered: the engine's picture is 8:5, and stretching it would distort the pixels.

**Evidence.**
- Vitest: `test/menus.test.tsx`, `test/sound-mix.test.ts`, `test/adapter.test.ts` (sound, flashing, restart), and the web app's `playPath.test.ts`.
- `apps/web/e2e/retro-adventure-menus.e2e.mjs` (headful), with screenshots at 360 × 740, 844 × 390 and 1280 × 800.

## 14. Every screen, full screen, sound and a lost picture (#94)

**Fit.** The engine draws a 320 × 200 (8:5) picture at twice its size. `src/view/viewport.ts` picks the size on screen:
- a whole number of device pixels per picture pixel, when that keeps at least 80% of the largest fit;
- otherwise the largest fit, still drawn without smoothing.

The picture is centred, and the rest of its box is letterboxed. `useStageFit` measures again on every resize, rotation, fold and full-screen change (ResizeObserver and the visual viewport). Only the picture's size changes: the game, its canvas and its clock go on. The game's area keeps clear of notches and the gesture bar (`env(safe-area-inset-*)`).

**Full screen** is a button in the pause menu, so the request always follows a tap or a key. It uses the Fullscreen API on the game's area; leaving the game leaves full screen. When the browser refuses, the menu says that full screen isn't available here and the game goes on. The Android shell has no full-screen capability. Whether the Android web view grants the Fullscreen API is **unverified** (#99).

**Wake lock.** The screen is held awake only while the game is playing. Pausing, hiding the page or leaving releases it, and a refusal or a missing API changes nothing.

**Sound.**
- Browsers keep a page's audio suspended until a gesture, so the first tap or key press on the game screen resumes Phaser's audio context.
- Phaser mutes on pause (`muteOnPause`), and the view pauses on hide and on a lost focus.
- Leaving destroys the game, which closes its audio context, so nothing plays after exit.
- Every sound comes from the pack on the device, so sound needs no network.

**A lost WebGL picture.** The session listens for `webglcontextlost` on its canvas. When it fires, the session pauses itself, and the view starts a new generation on the canvas renderer from the campaign's checkpoint: the start of the current level, with the clock as last synced. While it restarts, the view says *The picture was lost. Restarting this level…*. The saved campaign is not touched. Phaser 2.6.2 does not restore its textures after a WebGL loss, so the canvas renderer, which needs no GPU context, is the recovery path. It stays in use for the rest of that visit.

**Evidence.**
- Vitest: `test/viewport.test.ts` (fit, full screen refusal, wake lock).
- `apps/web/e2e/retro-adventure-screen.e2e.mjs`, headful:
  - six screen sizes: compact portrait, phone landscape, fold cover, unfolded, tablet, desktop;
  - rotation and folding without a restart;
  - full screen and back;
  - the wake lock;
  - sound after a key press and with the network off, and closed after exit;
  - a forced `WEBGL_lose_context` recovering on canvas with the save unchanged.
- **Unverified** until #99: real phones, a real foldable, and the Android web view's full screen and wake lock.

## 15. Training, help, accessibility and Back (#95)

**Training mode.** A fourth mode, *Training*. It plays the pack's first level, the training room, and is never timed or credited (`rulesFor('training')`). Its guards are at the gentlest strength. Reaching the door starts the room again. Nothing is scored, and no level is unlocked for Practice.

**Lessons.**
- `src/campaign/training.ts` lists them: run, careful step, crouch, jump up, running jump, climb, strike and block.
- A lesson is ticked when the hero does its move, read from the action the engine reports (`probe.action`; the careful steps are `step1`…`step14`). It is never ticked by a timer, and nothing is lost by failing.
- The lessons done are kept per profile, on the device, under `training.lessons`. `training.completed` records that every required lesson is done.
- The fixture training room has no guard and no ledge, so *Climb* and *Strike and block* are taught by their text only and are not required. The room and Help both say so.
- The next lesson is named under the picture, never over the hero, with the player's own controls.

**Help.** *Help* in the pause menu (play stays paused) and *How to play* in the settings sheet show the same table (`src/input/controls-guide.ts`, `src/view/HelpPanel.tsx`):
- One row per move, then the time and pause.
- It is generated from the player's keyboard bindings with the keyboard's own key labels, the controller bindings with the standard-layout button names and the left stick, or the touch controller's buttons. A remap shows at once.
- It opens on the device in use (a connected controller, else touch on a coarse pointer, else the keyboard), and the player can look at the others.
- It is a table, not a picture of the original game.
- It says the game's limits plainly:
  - Continue starts at the beginning of the level;
  - touch reads three fingers at once;
  - controllers need the standard layout;
  - the room has no guard or ledge.

**Sound text cues.** An optional switch in Sound and display (`display.soundCues`, off by default). Each sound effect's key passes from the mixer (`mixSounds(…, onEffect)`) through the runtime as a `sound` event; music never does. The view shows a short line for the sounds that carry information (`src/view/sound-cues.ts`: a guard's footsteps, a gate, a loose floor, spikes, a blade, a floor button…) for 2.5 seconds, in a polite live region under the picture. Only sound names from code are used: no sound file is read.

**Accessibility pass.**
- The lesson list says *done*, *to do* or *read only here* to screen readers.
- The Help table has a caption and row and column headers.
- The device switch is a group of toggle buttons (`aria-pressed`).
- Every new control is at least 44 px.
- Sliders and switches carry labels (#93).

**Back.** `@ludexa/game-sdk` gains a Back bridge (`BACK_EVENT = 'ludexa:back'`, `requestBack`, `onBack`), and the web app sets `window.ludexaBack()`. The Android app's Back asks the page first (`evaluateJavascript`), and only an unhandled Back walks the history. In the game, Back:
- leaves the touch-controls editor, else
- leaves full screen, else
- pauses play, else
- closes the pause menu.

A finished or failed game does not handle Back, so it leaves. In a browser, the history's back button is not cancellable and still leaves; the game is saved on the way out (#91).

**Evidence.**
- Vitest: `test/training.test.tsx` (18 tests):
  - the mode's rules;
  - mapping actions to lessons and reading the stored lessons;
  - completion;
  - the guide on the three devices and after a remap;
  - Help in the pause menu and the settings sheet;
  - the cues and the mixer's effect listener;
  - the Back bridge.
- `apps/web/e2e/retro-adventure-training.e2e.mjs`, headful:
  - the lessons ticked by real key presses and kept across a reload;
  - a floor button's sound shown as text;
  - Help paused, on the keyboard and touch diagrams;
  - `window.ludexaBack()` pausing, then closing the menu, and not handled outside a game;
  - screenshots at three sizes.
- **Unverified** until #99: Back on a real Android device. The emulator job covers the bridge only through the web app.

## 16. Importing your own game files (#96)

> **Superseded for the import itself (#166, epic #158):** there is no import on the device any more. The owner uploads the game files on Administration → Game packs and every signed-in device downloads them ([game-packs-on-server.md](game-packs-on-server.md)). The validation below still runs, now on each server pack a device downloads.

The owner's lawfully held game files arrive as a local `.zip` in the pack format (game README, "Pack format"). Decisions:

- **Local file only.** A file picker in the game's settings sheet, opened from the library card's *Import your game files* (the SDK's `GameAvailability.action`, which opens the sheet with `?settings=open`). There is no URL, no download, nothing fetched from another site, and no handling of DRM.
- **Data, never code.**
  - Validation reads bytes and runs none: a strict ZIP reader (`src/content/zip.ts`), the manifest schema, a closed list of file types, content headers, and size and hash checks.
  - Inflation uses the platform's `DecompressionStream`, so no new dependency is added.
  - The checks run in a same-origin module worker, which the existing CSP's `worker-src 'self'` already allows. **No CSP or WebView setting changed (SEC-01).**
- **Hostile archives refused, with closed codes:**
  - traversal (`..`, absolute, drive, backslash), links, ZIP64, spanning, encryption;
  - more than 1000 files, 16 MiB a file or 256 MiB in all, or a ratio above 200:1;
  - inflated output past the declared size (the inflater stops there);
  - scripts and pages, unlisted or missing files, wrong sizes or hashes, mislabelled content, a PNG larger than 4096 × 4096.
- **Device storage, apart from Ludexa's data.**
  - The game's own IndexedDB database `ludexa-retro-adventure-packs` is the device's, shared by its profiles like the bundled practice pack. Each profile's progress stays its own.
  - Backup, export and cloud sync read Ludexa's database only. `apps/web/src/__tests__/retroPackExclusion.test.ts` proves neither a backup export nor a sync push carries a pack byte.
  - Site data outlives PWA and APK upgrades. The upgrade test with a saved campaign is #97's.
- **Atomic and honest.**
  - The new files and the pack record are written in one transaction that also clears the old pack, so a refused write (quota) leaves the previous pack whole.
  - The label is *Ready offline* only when the record is complete and every file is present.
  - Every read is checked against its hash again.
  - `navigator.storage.persist()` is asked for after an import, and a refusal changes nothing.
- **Which pack plays** (`src/content/active-pack.ts`):
  - Training always plays the practice pack.
  - A saved campaign plays the pack and version it started with, or asks for those files and keeps the save.
  - A new campaign plays the import when there is one, else the practice levels.

**Evidence.**
- Vitest:
  - `test/import.test.ts` (21 tests, on archives built in the test from the cleared fixture pack): a valid import, each refusal, storage, a failed save keeping the previous pack, a tampered stored file, quota, and the pack choice;
  - `apps/web/src/__tests__/retroPackExclusion.test.ts`.
- `apps/web/e2e/retro-adventure-import.e2e.mjs`, headful, with the browser offline for the import:
  - the worker is used;
  - four hostile archives are refused in plain words with the import kept;
  - Ready offline after a reload;
  - a Classic campaign on the imported pack;
  - removal.
- **Unverified** until #99: the import on an Android device or emulator in airplane mode, and storage persistence across an APK upgrade (#97 proves the import worker is in the APK and the precache, not the import on a device).

## 17. Offline packaging (#97)

- **The manifest is `pack.json`.** The Practice pack's own file list (path, size, SHA-256) is the deterministic asset manifest. No second list is generated, so the two can't drift apart.
- **One gate, three outputs.** `scripts/ci/check-retro-adventure-build.mjs` checks the pack against its manifest (case included), the web build (emitted by hash, or inlined as a data URL), the PWA precache list and, with `--apk`, the APK bytes under `assets/web/`.
  - It also requires the engine, view and import-worker chunks.
  - A fail-then-pass test covers each gap (`scripts/ci/check-retro-adventure-build.test.mjs`).
- **Budget.** The game's own files must stay under 4 MiB. At #97 they are 2.03 MiB: Phaser 0.75, vendored runtime 0.25, view 0.15, worker 0.01, pack files about 0.8. The APK must stay under the platform's 150 MiB upload limit. Raising the budget is a reviewed change.
- **Already in place from epic #2, kept as is:**
  - the service worker keeps the old build's cache until the new one is complete and never reloads an open game (pwa e2e step 7);
  - OFF-08 checks that the APK equals the web build;
  - the Android offline acceptance test plays the practice levels in airplane mode.
- **What #97 adds:**
  - the PWA e2e now plays Retro Adventure on an offline cold launch, checking that the practice pack loaded and the hero moved;
  - the Android driver logs the Web Audio state.
- **Unverified:** audio on a physical device, and importing a personal pack on Android in airplane mode. #99 holds the device matrix.

## 18. Results, statistics and achievements; fidelity (#98)

- **One result per campaign.** The SDK controller records a won or lost campaign once (`resultIdFor(sessionId)`). A campaign the player ends after it began records `abandoned` through `abandonResult` (`campaignAbandonResult`). A campaign that never started, and Training, record nothing. A level, a death or a room is never a result.
- **New result fields.** The result now carries `highestLevel` and `contentPackId`. Older results have neither field and are read as practice-pack runs, which they were: before #96 the practice pack was the only pack.
- **Groups keep runs apart.**
  - Campaigns: Classic and Relaxed on the player's own game files.
  - Classic and Relaxed: one group each.
  - Practice mode (not counted).
  - Practice levels: the bundled pack, in any mode.
- **Figures:**
  - played and finished;
  - best time (the campaign clock);
  - highest level;
  - levels completed;
  - deaths;
  - play time.
- **Achievements:**
  - `practice-levels`, `first-level`, `level-6`, `finish-campaign`, `finish-classic` (Time to spare). The ids are stable.
  - Only a credited campaign on the player's own files earns a campaign achievement.
  - "First ledge grab" and "First duel" are left out on purpose: the SDK has no durable mid-level milestone record, so a result could not prove them.
  - There is no score and no leaderboard.
- **Library line:** the best Classic time, then campaigns finished, then the highest level, then "Practice levels finished".
- **Fidelity.** `docs/runbooks/retro-adventure-fidelity.md` is the FID-01/FID-02 checklist. It is run only on the owner's device, with text notes only.
  - The fixture pack's part is automated: levels, deaths, transitions, the ending and the statistics check in the e2e.
  - The comparison against the original game, and the cutscenes, stay **unverified** until the owner runs it.

## 19. Performance, security review and release (#99)

**PERF-01**: `apps/web/e2e/retro-adventure-perf.e2e.mjs`, run on 2026-12-18.
- Build: the production web build, served with the platform's production CSP.
- Browser: headful Chromium under xvfb, with software rendering.
- Midrange profile: Chrome's mid-tier mobile emulation (412×915 touch, 4× CPU throttle). It is not a device.

| Measure | Desktop | Midrange (emulated) | Target |
|---|---|---|---|
| Library launch | 738 ms | 927 ms | — |
| First game ready (cold HTTP cache) | 653–2036 ms | 1189–1276 ms | < 3 s / < 5 s |
| Frame time p50 / p95 | 16.7 / 16.7 ms (60 fps) | 16.7 / 16.7 ms (60 fps) | steady 60 |
| Input latency p50 / p95 (keydown → hero pose change) | 40 / 141 ms | 92 / 142 ms | p95 ≤ 120 ms |
| Heap, game opened and closed 20 times | 11.3 → 12.8 MiB; levels off after warm-up (6 % growth from cycle 6 to 20) | 10.7 → 12.9 MiB (9 %) | no leak |
| Campaign clock while the tab is hidden | 0 ms in 3 s | 0 ms in 3 s | paused |

**Deviation: input p95.**
- The view reports the pose the legacy engine is in. That engine advances the hero on its own fixed animation tick, so a key pressed just after a tick waits for the next one.
- The p50 (40 ms on desktop) is well inside the target. The p95 is that cadence, which is the original game's feel, kept for fidelity.
- Speeding up the tick would change jump distances and fight timing, which FID-01 forbids.

**Unverified:** a physical phone, foldable or midrange device; a 30-minute battery and thermal session; a real 120 Hz display. None was available to this work.

**Security review.** `games/retro-adventure/test/security-boundary.test.ts` pins the code boundary:
- the game imports only the SDK, React and the pinned Phaser build;
- `fetch` appears only in the local asset reader (same-origin, `redirect: 'error'`);
- there is no XHR, WebSocket, EventSource, beacon or service-worker access;
- there is no storage, cookie, history or URL access.

The same review also found:
- the epic changes neither the web CSP (`vite.config.ts`, `infra/`) nor the Android manifest: no new permission;
- WebView navigation is the shell's (epic #2), unchanged. The only Android change is the Back callback, which first asks the page (#95);
- pack validation is #96's data-only validator. It has hostile-archive tests (traversal, bombs, scripts, ZIP64, symlinks, unlisted files);
- the rights gate (`scripts/check-retro-rights.mjs`) scans the repository and the build.

**Definition of done** (spec §12, adapted for the personal-pack profile):

1. **Launch.** The owner launches the game inside Ludexa, on the bundled practice pack. With their own files imported offline, the classic campaign plays from them. Evidence: library card and import e2e. Playing the owner's real files is **unverified** until the owner runs the fidelity runbook.
2. **Same code, no backend.** One code base runs in the APK and the PWA, with no backend, login or connection needed. Evidence: OFF-09 in the PWA e2e; Android `OfflineAcceptanceTest` in airplane mode; the packaging gate.
3. **Controls.** Customizable multi-touch, the classic keyboard and gamepad all work. Evidence: touch, keyboard and gamepad e2e. A physical controller is **unverified**.
4. **Layout.** Compact, landscape, foldable-sized and desktop layouts work, with a safe lifecycle. Evidence: viewport e2e at every size; the lifecycle tests. A physical foldable is **unverified**.
5. **Ludexa services.** Campaign progress, timer, sound, settings, saves, resume and results all use Ludexa's services, and resume precision is stated truthfully (level start). Evidence: #90–#93, #98.
6. **Gates.** The offline, rights, security and regression gates are green in CI, and the packaging gate is added. Fidelity: the fixture part is automated; FID-01 on the original is **unverified** (owner action).
7. **Docs.** The game README covers the controls guide, tested devices and controllers, the pack profile, known limitations and the build, with the evidence in this ADR. The epic PR reaches main only with green checks.

## 20. Adding time to a Classic campaign (#205)

Owner decision, 2026-12-19: a player who runs short of time in Classic can add 15 minutes to the campaign in progress, and an extended run loses the Time to spare achievement.

- **Where.** The pause menu shows **Add 15 minutes** in a Classic campaign that is playing, and asks first. The game stays paused. The menu also shows the time left ("59:56 left on the clock."), because the level and time line under the picture is hidden while paused.
- **How much.** 15 minutes each time (`TIME_EXTENSION_MS`), at most 40 times (`MAX_TIME_EXTENSIONS`, 10 extra hours), so a save stays small and checkable.
- **The save.** The added time raises `rules.timeLimitMs`. The schema stays at version 3, and the validator accepts a Classic limit of exactly 60 minutes plus whole extensions. The clock (`elapsedMs`) is untouched, so adding time never refills anything else and the result records the real play time. The campaign action is `timeAdded`; it is not a move. It is refused in untimed modes, in a finished campaign and past the bound.
- **The engine.** Patch 0005 makes the vendored countdown read `host.limitMinutes()` live instead of a fixed 60, in `getRemainingMinutes` and the banner every 5 minutes. The adapter passes the limit through `StartOptions.timeLimitMs` and `setTimeLimit`, so the new limit applies mid-level with no restart. With no time added, the engine behaves exactly as before, so `PATCH_SERIES` is unchanged.
- **Records.** An extended run is still Classic and still a finished campaign ("The end", the Classic group, best time). It never earns Time to spare (`finish-classic`) and never sets the library card's "Classic: best" line: both need a result whose limit is the original 60 minutes.
- **Compatibility.** A device on a version before 0.10.0 refuses a synced save with an extended limit (its validator wants exactly 60 minutes) and keeps its own copy, so update every device first.

