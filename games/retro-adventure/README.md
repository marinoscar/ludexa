# Retro Adventure

The PrinceJS cinematic platformer, hosted as an offline Ludexa game (epic #75).
Decisions: [docs/decisions/retro-adventure.md](../../docs/decisions/retro-adventure.md);
provenance and content rules: [THIRD_PARTY.md](THIRD_PARTY.md) and
[docs/decisions/retro-adventure-content.md](../../docs/decisions/retro-adventure-content.md).

**No original game content lives in this repository.** The engine code is public
domain (The Unlicense) and Phaser is MIT; every graphic, level, animation table
and sound comes from a content pack: the original practice pack, or a pack the
owner imports on their own device. `scripts/check-retro-rights.mjs` fails CI on
any restricted file.

## Controls guide

The in-game Help (pause menu → Help) shows the controls for the device in use, with any remapped keys.

| Move | Keyboard (default) | Touch | Controller (standard mapping) |
|---|---|---|---|
| Run | ← / → | D-pad left or right | D-pad or left stick |
| Careful step | Shift + ← / → | Action + D-pad left or right | B or RB (Action) + direction |
| Jump up / climb | ↑ | D-pad up or Jump | A or D-pad up |
| Running jump | ↑ while running | Jump while running | A while running |
| Crouch / climb down | ↓ | D-pad down | D-pad down |
| Grab a ledge, sword | Shift (either, hold) | Action | B or RB |
| Pause | Esc (never remapped) | Pause button | Start / Options |

Keys and buttons are remapped in Settings → Controls. The touch layout can be resized, moved and mirrored in the controls editor, and there is a Classic gestures style. Settings → How to play and the Training mode teach each move.

## Supported devices and controllers (what was actually tested)

| Platform | Evidence | Status |
|---|---|---|
| Desktop Chromium (Linux, headful under xvfb, software rendering) | every e2e suite; PERF-01 desktop profile | **tested** |
| Phone and tablet layouts (Chromium device emulation: 360×640 to 1280×800, portrait and landscape, touch) | touch, viewport and import e2e; PERF-01 midrange profile (4× CPU throttle) | **tested in emulation** |
| Android (API 35 emulator, the APK's own WebView, airplane mode) | `OfflineAcceptanceTest` plays the three practice levels to the end; OFF-07 upgrade; Back handling | **tested on the emulator** |
| Standard-mapping gamepad (the browser Gamepad API, simulated) | gamepad e2e and unit tests | **tested with a simulated pad** |
| A physical phone, foldable or midrange Android device | none obtained | **unverified** |
| A physical Bluetooth or USB controller, inside the Android WebView | none obtained | **unverified** |
| A real 120 Hz display; a 30-minute battery and thermal session | none obtained | **unverified** |

## Known limitations

- **Continue resumes at the start of the saved level**, with that level's health. Not mid-room: the #92 spike showed the legacy engine can't restore mid-room state truthfully.
- **The campaign needs your own game files.** Only the original practice pack is bundled (server packs: epic #158). Import, which works offline, is in Settings → Game files. Files you import stay in this browser or app (IndexedDB) and are never backed up or synced.
- **Input latency p95 is about 140 ms** against the 120 ms target. The p50 is 40 ms on desktop. The legacy engine advances the hero on its own fixed animation tick, so a key can wait up to one tick before the hero changes pose. That is the original game's behaviour, kept for fidelity (ADR §19).
- **No "first ledge grab" or "first duel" achievement.** Nothing durable records them mid-level.
- **Unverified items** from the table above: a physical device or controller, 120 Hz, battery, cutscenes on an imported pack, and the FID-01 comparison (`docs/runbooks/retro-adventure-fidelity.md`).

## Build

```bash
npm ci && npm run build --workspace=web          # the web app with the game, its engine and the practice pack
node scripts/ci/check-retro-adventure-build.mjs apps/web/dist   # the packaging gate (#97)
cd apps/android && ./gradlew assembleDebug        # the APK, which packages apps/web/dist
```

## Layout

| Path | What |
|---|---|
| `vendor/princejs/upstream/` | The 31 game files and LICENSE of `oklemenz/PrinceJS@ea1a97a`, byte for byte. Never edited. |
| `vendor/princejs/patches/` | The ordered patch series (host timers and DOM, clock and progress, input and events, entry state). |
| `vendor/princejs/build.mjs` | Builds `generated/retro-legacy-princejs.js` (one classic script, a factory with no page globals), `generated/ludexa-changes.diff` and `vendor-manifest.json`. |
| `src/runtime/adapter.ts`, `runtime-events.ts` | The typed adapter (#83): `start(checkpoint)` is a new generation, events carry the session id and generation and stale ones are dropped, `destroy()` is idempotent. `checkpoint` is emitted at every level start. |
| `src/runtime/` | The TypeScript side: script loading, the host the patched code calls, the pausable scheduler, pack preparation, the loader bridge and the session mount. |
| `src/content/manifest.ts` | The pack manifest (`pack.json`, `ludexa-retro-pack/1`): one schema for the Practice pack and an owner's import; unlisted, resized or re-hashed files are refused. Since #160 the code is in [`@ludexa/game-packs`](../../packages/game-packs/README.md) (shared with the CLI and the server); this file and `zip.ts`, `import.ts` and `required-assets.ts` re-export it. |
| `src/index.ts`, `src/manifest.ts` | The game module the registry lists (#82): manifest (`retro-adventure`, modes Classic, Relaxed, Practice), engine, availability line and the lazy view. Imports nothing heavy: it is in the library's first chunk. |
| `src/campaign/` | The campaign as the Game SDK sees it (#84): `state.ts` (the data fields with the active clock and the mode's rules, a strict validator), `codec.ts` (save version 3, upgrades 1 → 2 → 3), `resume-line.ts` (Continue's honest line), `mode-settings.ts` (the next campaign's rules from the profile's settings), `engine.ts` (the pure reducer over runtime checkpoint events), `actions.ts` (runtime events to actions). One event is one committed revision. |
| `src/content/bundled.ts` | The Practice pack bundled with the game: every file is a build asset (web bundle, APK, precache), read through the resolver. Imported only by the view. |
| `src/content/availability.ts` | The library card's line: "Practice levels included · Game files not on this device yet" until the server's files are on the device; never "ready" without them. |
| `src/view/GameView.tsx` | The view, loaded on Play: owns one runtime adapter per mount (StrictMode-safe), forwards campaign events, destroys the adapter on leave. Input goes through the input core; the stage is the focusable game screen the keyboard listens on. |
| `src/input/core.ts` | The input core (#85): per-source held sets unioned, opposite directions resolve to neutral, a short tap is latched for one tick, edges (info, continue, pause) are latched until consumed, `clear`/`suspend` drop everything so nothing replays. The runtime calls `beginTick()` once per 80 ms simulation tick (`host.tick`), before the hero reads `held`. |
| `src/input/bindings.ts`, `key-labels.ts`, `keyboard.ts` | The keyboard (#86): bindings by `KeyboardEvent.code` (classic arrows and either Shift, optional W A S D, at most two keys per action, a key on one action only, Esc always pauses, Tab, modifiers, function and system keys never bound), stored per profile as `game.retro-adventure.keyboard.bindings`; labels from the player's layout (`navigator.keyboard.getLayoutMap`); a source that listens on the focused game screen only, while playing, never takes a key with Ctrl, Alt or Meta or one typed in a field. |
| `src/input/lifecycle.ts` | Clears the core on blur, pagehide, a hidden page and orientation change, and pauses on the first two. |
| `src/input/touch.ts`, `touch-controller.tsx` | The on-screen controller (#87): D-pad (8 directions, follows a drag) left, Jump and Action right, Time and Pause on top, outside the picture. Every finger is its own input source (`touch:<pointerId>`, pointer capture; pointerup, pointercancel and lostpointercapture release only that finger). Shown where the main pointer is coarse; labels follow the hero (Jump/Climb/Block, Action/Grab/Strike); `touch-action: none` and no context menu on the controls only; a short buzz on press. The legacy gesture regions stay off unless Classic gestures is chosen (#88). |
| `src/input/touch-layout.ts`, `src/view/TouchSettings.tsx`, `src/view/useTouchControls.ts` | Touch customization (#88): style (Buttons, Classic gestures, Joystick), size (Small, Normal, Large), opacity, spacing, Left-handed mirror, joystick dead zone, and dragged positions per screen shape (phone, tablet landscape, tablet portrait), clamped to the side columns so no control covers the picture. Stored on the device (`touch.layout`). A keyboard key or a controller offers to hide the controls (Ask, Hide, Keep: `touch.physicalInput`); Show brings them back. Classic gestures draws no controls and switches the original screen regions on in the runtime (`setClassicGestures`), so one touch is never read twice. In the pause menu and the game's settings sheet; Move touch controls opens the drag editor. |
| `src/view/stage.ts` | The stage box: the canvas scales to an 8:5 box with crisp pixels, never taller than the screen leaves room for (#94 adds letterboxing, foldables and fullscreen). No fixed cap (#188): the bigger the screen, the bigger the picture. |
| `src/view/ControlsEditor.tsx`, `SettingsView.tsx`, `PauseMenu.tsx` | The controls editor (change a key, conflict and no-key warnings, W A S D, reset to classic), on the game's page (settings sheet) and in the pause menu. Esc or a lost window focus pauses; the menu takes focus on Resume and keeps Tab inside; Resume gives focus back to the game screen. |
| `scripts/generate-fixture-pack.mjs` | Generates `fixtures/pack-original/`, the original **Practice pack** (CC0): flat art, a 3×5 font, synthesised tones, reduced animation tables and three small levels, using only names from the engine code. |
| `e2e/disposal.e2e.mjs` | INT-02: 20 mounts and destroys per renderer in headful Chromium under the Android CSP. |
| `e2e/play.e2e.mjs` | The Practice pack plays: level 1 completes through its exit, spikes kill on level 2, the gate room renders. |
| `e2e/touch.e2e.mjs` | IN-02: real multi-touch on the controller (running jump, three fingers lifted in all 6 orders, a D-pad drag, cancel, pause, edges), and in phone landscape, phone portrait and tablet the controls never cover the picture, which stays on screen at 8:5. |
| `apps/web/e2e/retro-adventure.e2e.mjs`, section 8 | IN-03, on a phone in the library: Large, 40% opacity, Left-handed and a dragged D-pad apply, never cover the picture and survive a reload; Classic gestures hides the controls and the picture moves the hero, Buttons turns that off again; Reset restores the defaults; a keyboard key offers to hide the controls and Show brings them back. Real-device feel is unverified until #99. |
| `apps/android/app/src/androidTest/assets/retro-adventure-driver.js` | The Android OFF-02/OFF-07 driver (`GameDrivers`): plays the Practice pack's three levels to "You finished the practice levels." with key events on the game screen, reading the hero's place from the stage's `data-hero` and `data-hero-action` attributes; starts a new game when the saved one is finished, goes on from a saved level. The library e2e (section 9) runs the same file in headful Chromium. |
| `src/input/gamepad.ts`, `src/input/gamepad-bindings.ts` | The controller source (#89): one selected standard-mapping controller, polled once per animation frame (the Gamepad API has no button events); D-pad and left stick move (stick dead zone with hysteresis, stored as `gamepad.deadZone`), South jumps and continues, East acts (and RB), West shows the time, Start pauses; remappable (`gamepad.bindings`, Home is never bound). While the game is not playing, the controller moves through the pause menu (D-pad or stick, South selects, East or Start goes back). Unplugging the selected controller lets go of everything and pauses. Without `navigator.getGamepads` nothing polls and the settings say so. |
| `src/view/GamepadSettings.tsx`, `src/view/ControlsTest.tsx`, `src/view/usePadSettings.ts` | The controller settings (status and name, a remap row per action, dead zone, reset) in the pause menu and the game's settings sheet; the controls test in the settings sheet lights every action from the keyboard and the controller at once, names the last device and shows the stick against its dead zone, with no campaign. |
| `apps/web/e2e/retro-adventure.e2e.mjs`, section 10 | IN-04/IN-05 in the browser on a fake Gamepad API: D-pad and stick move the hero, a push inside the dead zone does not, Start pauses, the menu moves with the D-pad and South, unplugging pauses and lets go, a remap is stored, the controls test lights both devices and keyboard right with controller left is neutral; without the API the settings say so and the game starts. A physical controller (desktop Chrome, Android WebView) is unverified until #99. |
| `src/runtime/clock.ts`, `src/view/ModeSettings.tsx` | The active campaign clock (#90): one 80 ms world step per simulation tick, never a wall clock, never backwards; the view copies it into the save (`clockSynced`) so a pause, restart or reload cannot refill Classic's 60 minutes. The pause menu's **Add 15 minutes** (#205) raises a Classic campaign's limit, as often as 40 times; the engine reads the limit live (patch 0005), and an extended run no longer earns Time to spare. Decision record §20. Classic, Relaxed (guard strength) and Practice (any reached level, no completion credit) rules are fixed at the campaign's start; the settings sheet's Modes section sets the next campaign's. Decision record §10. |
| `apps/web/e2e/retro-adventure.e2e.mjs`, section 11 | TIME-01: the clock runs one second per second of play with frames paced at 30 Hz and as fast as the browser renders, stops while the page is hidden, and a pause and reload resume it where it was. |
| `test/fixtures/saves/`, `test/saves.test.ts`, `src/runtime/engine-version.ts` | Saves (#91): a fixture for every save version (and a newer and a broken one), the level-start checkpoint bound to its content pack and engine build, coalesced writes, set-aside without deletion, storage failure reported and retried; the pause menu's Saved / Saving… / Not saved and Save and exit. Decision record §11. |
| `apps/web/e2e/retro-adventure.e2e.mjs`, section 12 | SAVE-01/SAVE-03 in the browser: 2 writes in 10 s of play, a reload after level 1 resumes at level 2, Saved, Save and exit, the library's "Resume from start of level" line, and a campaign made with other files kept and not played. Android OFF-03/OFF-04 (`OfflineResumeTest`) seed and verify a campaign across a force-stop and a reboot. |
| `e2e/resume-spike.e2e.mjs`, `e2e/resume-spike-harness.ts` | The #92 spike: is a level start deterministic, and does a restore at a room boundary or mid-room reproduce the original run? Level start: yes. Room-safe: engine timers are lost. Exact: the engine stops. Continue therefore stays at the start of the level (decision record §12). |
| `src/view/PauseMenu.tsx`, `SoundDisplaySettings.tsx`, `presentation.ts`, `usePresentation.ts` | #93: the pause menu's Restart level and New campaign (each asks first; Esc says no), Sound and display (music and effects volumes, the game's mute on top of Ludexa's Sound switch, reduced flashing following the device by default, the level and time line, optional retro screen lines), stored per profile. |
| `src/runtime/sound-mix.ts` | Music and effects volumes for the engine: wraps Phaser's `SoundManager.add` once per session; a sound from a `music/` folder is music. |
| `apps/web/e2e/retro-adventure-menus.e2e.mjs` | #93, headful: restart (hero back at the level start, clock not refilled), Add 15 minutes (#205: asks first, the time left grows by 15 minutes, the countdown runs on), sound and display stored, the header's and the game page's New game ask first, a new campaign starts at zero, keyboard-only questions; screenshots at compact, landscape and desktop sizes. |
| `src/view/viewport.ts`, `useStageFit.ts`, `useControlsPlacement.ts`, `screen.ts` | #94: the picture's fit (a whole-number scale where it keeps 90% of the largest fit (#188), else the largest crisp fit, letterboxed), measured from the picture's own top; the touch controls go beside or below the picture, whichever leaves it larger (`controlsPlacement`, #188), with Time and Pause in a control column or the control row, never a row of their own; measured again on resize, rotation, fold and full screen without restarting the game; full screen from the pause menu (a refusal is said, never fatal); the wake lock only while playing. |
| `apps/web/e2e/retro-adventure-screen.e2e.mjs` | UX-01 (#94), headful: twelve screen sizes from a 280 px cover screen to 4K (#188: the picture takes most of the screen in one direction and the page never scrolls), rotation and folding without a restart, full screen, the wake lock, sound after a key and with the network off and closed after exit, a lost WebGL picture recovered on canvas from the checkpoint. |
| `src/campaign/training.ts`, `src/input/controls-guide.ts`, `src/view/HelpPanel.tsx`, `src/view/sound-cues.ts` | #95: the Training mode's lessons (ticked from the engine's action, kept per profile), Help and How to play generated from the player's bindings on keyboard, touch or controller, with the game's limits, and optional sound text cues. |
| `apps/web/e2e/retro-adventure-training.e2e.mjs` | UX-02 (#95), headful: the lessons ticked by real key presses and kept, a sound shown as text, Help while paused, and Back (`window.ludexaBack`) pausing and closing the menu. |
| `src/content/zip.ts`, `import.ts`, `import.worker.ts`, `import-pack.ts`, `personal-store.ts`, `personal.ts`, `active-pack.ts`, `required-assets.ts`, `src/view/GameFilesSettings.tsx` | #96: the offline import of your own game files (a strict ZIP reader, data-only checks in a worker, one-transaction storage in the game's own database, the pack a game plays), and its settings section. |
| `apps/web/e2e/retro-adventure-import.e2e.mjs` | OFF-04 (#96), headful: the import offline, checked in a worker; traversal, bomb, script and wrong-hash archives refused in plain words with the imported files kept; Ready offline after a reload; a Classic campaign on the imported pack; removal. |
| `e2e/keyboard.e2e.mjs` | IN-01: real key presses through the keyboard source and the input core reach the hero (run, jump, running jump, careful step with either Shift, taps, remap, pause, focus loss), and a text field, Tab or a Ctrl shortcut never does. |

## Commands

```bash
node games/retro-adventure/vendor/princejs/build.mjs           # rebuild after changing a patch
node games/retro-adventure/vendor/princejs/build.mjs --check   # fails if generated/ or the manifest is stale
npm run test:unit --workspace=@ludexa/game-retro-adventure     # includes the --check above
node games/retro-adventure/scripts/generate-fixture-pack.mjs   # regenerate the Practice pack (--check to verify)
xvfb-run -a node games/retro-adventure/e2e/disposal.e2e.mjs    # NODE_PATH must hold Playwright
xvfb-run -a node games/retro-adventure/e2e/play.e2e.mjs        # screenshots in e2e/results/
xvfb-run -a node games/retro-adventure/e2e/keyboard.e2e.mjs    # IN-01
xvfb-run -a node games/retro-adventure/e2e/touch.e2e.mjs       # IN-02
xvfb-run -a node games/retro-adventure/e2e/resume-spike.e2e.mjs # #92 resume spike, report in e2e/results/
npm run e2e:retro-adventure-perf --workspace=web               # PERF-01, results in apps/web/e2e/results/
node scripts/ci/check-retro-adventure-build.mjs apps/web/dist [--apk app-debug.apk] [--report size.json]  # #97 packaging gate
```

## The Practice pack

It is original and small on purpose: it proves the engine, the bridge and the
saves work, and lets players learn the controls. It is not the classic game,
and its animation tables are reduced: running, turning, stepping, jumping,
stooping, climbing out through an exit and dying are there; ledge grabs,
climbing and sword fights are not. Fidelity is checked only against an
owner's own import, locally (#98).

## Playing the original campaign (#145)

The owner adds the game files once, on the server: **Administration → Game packs → Prince of Persia → From a Git URL**, with the public repository address (for example `https://github.com/oklemenz/PrinceJS`). The server keeps the files from its `assets` folder and builds the pack; no CLI is needed. Every signed-in player's device downloads it by itself. Decision: [docs/decisions/game-packs-on-server.md](../../docs/decisions/game-packs-on-server.md).

Fallback, for a private repository, a download over 256 MB or locally changed files: build the `.zip` on your own computer and use **Upload a .zip**:

```bash
git clone https://github.com/oklemenz/PrinceJS
ludexa retro pack ./PrinceJS --out ~/prince-of-persia-pack.zip   # apps/cli/src/retro-pack.ts
```

Either way, every signed-in player's device downloads the pack by itself. Once it is on the device, the library card, the Resume card and the play screen use the pack's title ("Prince of Persia") instead of "Retro Adventure" (#187). A campaign started on the practice levels before the files arrived keeps playing them (its save is kept): its Resume line starts with "Practice levels", and its play screen offers **Start Prince of Persia**, a new Classic game on the server's files after one confirmation. A new game always uses the server's files when they are on the device. The original game's sounds are MP3; a required sound is satisfied by the same name in WAV, MP3 or Ogg (`provides` in `@ludexa/game-packs`, Retro Adventure's pack type). The card shows the pack's title on that device. `test/retro-pack-cli.test.ts` proves that a pack the command builds imports. Its files are the cleared fixture pack's, never the original game's.

## Pack format: your own game files (#96, #166)

The campaign plays from game files you own. The server's administrator uploads them once, as a `.zip` in this format, on **Administration → Game packs**; every signed-in player's device downloads the pack by itself and plays it offline, in the game's own IndexedDB database (`ludexa-retro-adventure-packs`). There is no import on the device (#166; decision [docs/decisions/game-packs-on-server.md](../../docs/decisions/game-packs-on-server.md)). A pack a device imported before E04 still plays until the server has a pack of this game, which replaces it. The files are never synced or put in a backup or export.

The archive holds a `pack.json` and the files it lists, at its root or inside one folder:

```text
my-pack.zip
├── pack.json
└── assets/
    ├── anims/kid.json …
    ├── font/prince.fnt, font/prince_0.png
    ├── gfx/kid.png, gfx/kid.json …
    ├── maps/level1.json … level<N>.json   (one per level pack.json lists)
    ├── music/*.wav
    └── sfx/*.wav
```

`pack.json` is the format the bundled practice pack uses. See `fixtures/pack-original/pack.json`: the same fields, with `"kind": "personal"`.

```json
{
  "format": "ludexa-retro-pack/1",
  "contentPackId": "my-pack",
  "contentVersion": "1.0.0",
  "title": "My game files",
  "kind": "personal",
  "levels": [{ "number": 1, "name": "Level 1" }],
  "files": [{ "path": "assets/gfx/kid.png", "bytes": 12345, "sha256": "<64 hex digits>" }]
}
```

**Rules** (`validatePackArchive` and the ZIP reader in `@ludexa/game-packs`, re-exported by `src/content/import.ts` and `src/content/zip.ts`; each refusal is said in plain words, and the previous files stay as they were):

- **What may be in it:**
  - Every file the engine needs (`src/content/required-assets.ts`: the practice pack's files, apart from its maps) and a map for each level listed.
  - Every file in the archive is listed, and every listed file is in the archive.
  - Types are only `png`, `json`, `fnt`, `wav`, `ogg`, `mp3`, under `assets/`. A script or a web page (`js`, `html`, `svg`, …) is refused anywhere in the archive.
- **Checks on each file:**
  - Each file's size and SHA-256 match `pack.json`.
  - Each file is what its name says: a PNG header (at most 4096 × 4096), a WAV, Ogg or MP3 header, JSON that parses, or a text font. Nothing is run or shown as a page.
- **Archive limits:**
  - At most 1000 files, 16 MiB per file and 256 MiB in all.
  - No ZIP64, split archive, password, link, absolute path, `..`, or backslash.
  - An archive that expands more than 200:1, or past the sizes it declares, is refused.
- **How it runs:**
  - The checks run in a worker (`src/content/import.worker.ts`), and in the page only where a worker cannot start.
  - The files are stored in one transaction: a full device stores nothing.
  - The game is **Ready offline** only after a complete import.
  - Every read is checked against its hash again, so a changed file never plays.

A campaign plays the pack it started with: removing or replacing the files keeps the saved campaign, and it plays again when the same files are imported.

## Offline packaging (#97)

`scripts/ci/check-retro-adventure-build.mjs` is the game's packaging gate. Its asset manifest is the
Practice pack's own `pack.json` (every file, its size and SHA-256). Against the real build it checks:

- the pack on disk matches `pack.json` exactly, case included (Android's asset store is case-sensitive);
- every pack file is in `apps/web/dist`, emitted with the same bytes or inlined into a chunk as a data URL;
- the engine (Phaser and the vendored runtime), the view chunk and the import worker are emitted;
- every one of those files is in the PWA precache list (`sw.js`);
- with `--apk`, every one is under `assets/web/` in the APK with the same bytes, and the APK is under the
  150 MiB upload limit;
- the game's own files stay under a 4 MiB budget (`RETRO_BUDGET_BYTES`).

CI runs it after the web build (`ci.yml`, with the size report in the job summary) and against the debug
APK (`android.yml`). `apps/web/e2e/pwa.e2e.mjs` plays the game on an offline cold launch, served only by
the precache. The Android offline acceptance test plays all three practice levels to the end in airplane
mode and logs the Web Audio state it reached. A personal pack is never part of a build: it exists only in
the player's IndexedDB.

## Results and statistics (#98)

The rules are in `src/campaign/statistics.ts`:
- one result per campaign (won, lost or abandoned);
- groups for campaigns on your files, Classic, Relaxed, Practice mode and the practice levels;
- five results-based achievements. **Time to spare** needs a Classic win inside the original 60 minutes: a campaign the player added time to (#205) still counts as finished, never for it, nor for the library card's "Classic: best" line.

The owner's fidelity checklist for an imported pack is `docs/runbooks/retro-adventure-fidelity.md`.

## Where assets come from

Every asset the engine asks for is a **key**: exactly a path the active pack's `pack.json` lists, case and all (`src/runtime/assets.ts`).

- A key that looks like a URL (`https:`, `//host`, `data:`), climbs a folder (`..`, `/`, `\\`) or is not listed is refused and reported as `assetMissing`. There is no network fallback.
- Each file is checked against the manifest's size and SHA-256 before the engine sees a byte.
- `src/runtime/local-asset.ts` is the one file in the game allowed to call `fetch`, and only for a same-origin path (`redirect: 'error'`). The registry's architecture test fails on a fetch anywhere else in a game.
- `e2e/play.e2e.mjs` intercepts and aborts every request that is not the test origin, and fails if any is attempted.

## Changing the engine

Add a new patch file (`NNNN-<what>.mjs`) rather than editing the upstream. Each
edit must match its file exactly once, so an upstream change fails the build
instead of half-applying. Rebuild, review `generated/ludexa-changes.diff`, and commit
the patch with the regenerated files.
