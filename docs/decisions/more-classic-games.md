# More classic games: DOS (js-dos), ScummVM adventures, DOOM with Freedoom

- **Status:** accepted, 2026-12-18 (research #169; the owner chose the three families in #168)
- **Decided by:** the owner (the families and that they come as server packs); this record gives the evidence and the order
- **Epic:** #168
- **Builds on:** [game-packs-on-server.md](game-packs-on-server.md): a game's files reach a device as a server pack and then play offline

This record is research, not legal advice. The licence terms below are quoted from each project's own licence file. The owner should confirm the GPL obligations in "What shipping a GPL engine requires" before a public release.

## Summary

| Engine | Licence | Web build | Recommendation | Order |
|---|---|---|---|---|
| js-dos `emulators` 8.5.3 (DOSBox) | GPL-2.0 | Ready-made: `wdosbox.wasm` 1.4 MB + `wdosbox.js` on npm | **Build** | 1 (#172) |
| ScummVM 2026.4.0 | GPL-3.0-or-later | In the source tree (`dists/emscripten/build.sh`), but no published binary: we compile it | **Build** | 2 (#171) |
| Chocolate Doom via `cloudflare/doom-wasm` | GPL-2.0 | Source port with an Emscripten build, no published binary: we compile it | **Build** | 3 (#170) |

**One blocker for all three on the web:** the platform's Content Security Policy blocks WebAssembly (see the next section). Android serves its own policy and is not blocked.

## WebAssembly and the Content Security Policy

All three engines are WebAssembly.

- **The blocker:** the platform's production policy (`infra/nginx/csp.conf`, generated from `@marinoscar/platform-infra`) has `script-src 'self'`, and Chromium refuses to compile WebAssembly under it.
- **Proof, headful Chromium (2026-12-18):** one page compiles a same-origin `.wasm` with `WebAssembly.compileStreaming`, served under two policies:

  | Policy | Result |
  |---|---|
  | `default-src 'self'; script-src 'self'` | `Compiling or instantiating WebAssembly module violates the following Content Security policy directive because 'unsafe-eval' is not an allowed source of script ... "script-src 'self'"` |
  | `default-src 'self'; script-src 'self' 'wasm-unsafe-eval'` | compiles |

- **Why `'wasm-unsafe-eval'` is acceptable:** it allows WebAssembly compilation only. It does not allow JavaScript `eval`, inline script or another origin, and the engines are still served from `'self'`.
- **Web:** the platform has no `script-src` hook (on purpose; `csp.conf`, "WHAT THIS CAN AND CANNOT DO"). This app never edits platform files, so the change was asked upstream as seam request [EnterpriseAppBase #1252](https://github.com/marinoscar/EnterpriseAppBase/issues/1252). Platform 0.1.0-next.47 (`@marinoscar/platform-infra`) added a WebAssembly switch, not a general script-src hook; Ludexa turns it on with `infra/nginx/app.d/csp/wasm-unsafe-eval.conf` (`default 1;`) from 0.9.0 (#204). `/api/docs` keeps its own policy.
- **Android:** the app's own policy (`apps/android/.../WebAssetResponder.kt`) gains `'wasm-unsafe-eval'` with the first engine (#172).
- **Development and preview:** the Vite dev server and `vite preview` send no policy, so nothing changes there; the end-to-end test sends the production policy with and without `'wasm-unsafe-eval'` (`apps/web/e2e/dos-games.e2e.mjs`).

## js-dos (DOS games), build first

- **Licence:** GPL-2.0. Sources: the `LICENSE` file and `"license": "GPL-2.0"` in the npm packages `emulators@8.5.3` (repository `github.com/js-dos/emulators`) and `js-dos@8.5.4`.
- **What we use:**
  - The low-level `emulators` package only: DOSBox as WebAssembly (`dist/wdosbox.wasm`, 1,459,535 bytes; `dist/wdosbox.js`, 114,763 bytes).
  - Not the `js-dos` player UI (41 MB unpacked). It brings sign-in and cloud saves Ludexa does not want.
- **Offline:**
  - `emulators.pathPrefix` points at files Ludexa serves itself (`/engines/js-dos/8.5.3/`).
  - **As built in #172:** the engine runs in the page (`emulators.dosboxDirect`), not in a worker. `dosboxWorker` starts a `blob:` worker, which the policy's `worker-src 'self'` refuses, and widening `worker-src` to `blob:` is not worth it for one engine.
  - **One patch, as built in #172:** `emulators.js` loads the engine's script with `eval.call(window, …)`, which `script-src 'self'` refuses even with `'wasm-unsafe-eval'`. The web build replaces that one call with a `<script>` element for the same same-origin file (`games/dos-games/engine-files.mjs`; the build fails if the call is not found exactly once). The patch is published with the engine's source notice (`games/dos-games/THIRD_PARTY.md`).
  - `dist/emulators.js` names no host to load from at run time (the only URLs in it are licence links and `js-dos.com` in a comment).
  - `CommandInterface.net()` and `networkConnect` exist (IPX over a relay). Ludexa never calls them.
- **Input:**
  - `sendKeyEvent(keyCode, pressed)`, `sendMouseMotion`, `sendMouseButton`.
  - Keyboard maps directly.
  - A controller maps to keys.
  - Touch gets an on-screen keypad: arrows, Enter, Space, Esc and the keys the game's pack lists.
- **Saves:**
  - `persist(onlyChanges)` returns the changed files of the DOS drive as a bundle.
  - Ludexa keeps it in the game SDK's save, and a resumed game starts with the pack plus the saved changes.
- **Free game files:**
  - **Lure of the Temptress, PC DOS version**, freeware from Revolution Software (`lure-1.1.zip` at downloads.scummvm.org/frs/extras, which includes `Lure.exe`). `LICENSE.txt`: "1) You may distribute this game for free on any medium, provided this license and all associated copyright notices and disclaimers are left intact" and "3) You may not charge a fee for the game itself."
  - Shareware episodes: each has its own terms. Ludexa ships none. The owner adds DOS games they may use.
- **Tests and CI** use an original DOS program written for Ludexa (a few hundred bytes, CC0), never a commercial or shareware file.

## ScummVM (point-and-click adventures), build second

- **Licence:** GPL-3.0-or-later. Source: `COPYING` in `github.com/scummvm/scummvm` ("GNU GENERAL PUBLIC LICENSE Version 3"); the file headers say "either version 3 of the License, or (at your option) any later version".
- **Web build:**
  - It exists in the source tree: `dists/emscripten/build.sh` (emsdk 4.0.10 by default).
  - The project publishes no WebAssembly binary. The `2026.4.0` release folder at downloads.scummvm.org/frs/scummvm/ and the daily builds at buildbot.scummvm.org list none.
  - Ludexa builds it from the pinned `scummvm-2026.4.0.tar.xz` source with only the engines of the freeware games (`sky`, `queen`, `lure`, `drascula`), in a reproducible CI job. The build script and any patches go in the repository.
- **Offline:** the build runs from local files, with no network code enabled.
- **Input:** ScummVM is pointer-driven. Touch maps a tap to a click and a long press to a right-click, and a controller moves a cursor.
- **Saves:** ScummVM writes saves into its own file system. Ludexa reads them back after each save and keeps them in the game SDK's save.
- **Free game files** (downloads.scummvm.org/frs/extras), each under the same freeware terms:
  - **Beneath a Steel Sky** (`BASS-Floppy-1.3.zip` 7.7 MB, CD 66 MB);
  - **Flight of the Amazon Queen** (`FOTAQ_Floppy.zip` 7.1 MB);
  - **Lure of the Temptress** (`lure-1.1.zip` 5.7 MB);
  - **Drascula** (`drascula-1.0.zip` 32.8 MB).

  The readme of each says: "You may distribute this game for free on any medium, provided this readme and all associated copyright notices and disclaimers are left intact" and "You may not charge a fee for the game itself."
- **Tests and CI** may download these freeware files from downloads.scummvm.org, checking each file's published sha256. They are never committed.
- **As built in #171:**
  - The engine runs in its **own same-origin frame** (`engines/scummvm/2026.4.0-1/player.html`), a separate program that Ludexa's code reaches only by messages (`start`, `key`, `mouse`, `menu`, `saves`), as with DOOM.
  - It is built from the pinned source tarball (sha256 checked) by `games/scummvm/engine/build/build.sh`, with the four freeware engines and no network, cloud, image or music libraries; the binaries and their `SHA256SUMS` are committed, and `BUILD.md` says how to rebuild them. The build ran on a development machine, not yet in a CI job.
  - One source patch: a finished game quits instead of opening ScummVM's launcher. ScummVM's own web shell scripts are replaced (they asked for Web MIDI and read options from the address).
  - Input: tap or click acts at the pointer; on-screen **Right click**, **Menu** (the game's save screen), **Skip scene**, **Next line** and **Pause**. A long press and a controller cursor are not built yet.
  - Saves: the game's own save files are kept per game in the player's save; **Continue from your last save** starts the engine from the newest one (`--save-slot`).
  - Tested end to end with Lure of the Temptress (web, headful, `e2e:scummvm`) and on the Android emulator (`ScummvmPackTest`). The other three games are recognised by the pack type but not yet played in a test.

## DOOM engine with Freedoom, build third

- **Engine:**
  - Chocolate Doom, GPL-2.0 (`COPYING.md` in `github.com/chocolate-doom/chocolate-doom`).
  - Its WebAssembly port `github.com/cloudflare/doom-wasm`: GPL-2.0, README "Chocolate Doom and this port are distributed under the GNU GPL"; last commit 2024-09-19 (`65e0d3a`).
  - It builds with Emscripten's SDL2 and SDL2_mixer. Its WebSocket multiplayer code is not used, and no address is configured.
- **Game files:** Freedoom, a complete free game for DOOM engines.
  - `COPYING.adoc` in `github.com/freedoom/freedoom` is a BSD-3-Clause-style licence: "Redistribution and use in source and binary forms, with or without modification, are permitted provided that ... Redistributions in binary form must reproduce the above copyright notice."
  - Phase 1 (`freedoom1.wad`) and Phase 2 (`freedoom2.wad`) play in any vanilla-compatible engine.
  - The owner can add Freedoom, or their own WAD, on the admin page.
- **Tests and CI** may use Freedoom: it is freely redistributable.
- **Input:** keyboard; a controller; touch gets a D-pad, Fire, Use and a weapon switch.
- **Saves:** Chocolate Doom writes save slots to its file system. Ludexa keeps them in the game SDK's save, as with ScummVM.
- **As built in #170:**
  - The engine runs in its **own same-origin frame** (`engines/doom/<version>/player.html`), a separate program that Ludexa's code reaches only by messages (`start`, `key`, `saves`); closing the game removes the frame and ends the engine. This answers the separate-program point below more firmly than js-dos's in-page engine. The APK's policy allows a frame of its own origin only (`frame-src 'self'; frame-ancestors 'self'`, [android-bundled-runtime.md](android-bundled-runtime.md)).
  - The port is built single-threaded with `ASYNCIFY` and **no music** (`-nomusic`): its OPL synthesiser needs threads, which need cross-origin isolation the app does not have. Sound effects play. The build and its one patch are `games/doom/engine/build/`.
  - The library card shows the pack's title, so the game's own name stays neutral ("Classic Shooter").

## What shipping a GPL engine requires

The Ludexa repository is private and carries no licence of its own. Shipping an engine to invited players in the APK and the PWA is distribution under the GPL, so Ludexa will:

1. **Ship the licence text and the source:**
   - each engine's licence text and a "Source code" link;
   - the exact upstream source (a pinned version or commit) plus Ludexa's build script and patches.

   The game's About page and `THIRD_PARTY.md` say where they are.
2. **Keep the engine a separate program:**
   - it is loaded from its own files, never bundled into Ludexa's JavaScript (js-dos, #172, runs in the page rather than a worker or frame; see "js-dos" above, and the owner should confirm this still meets the GPL's separate-program reading);
   - Ludexa's code talks to it only through messages and its documented interface;
   - Ludexa's code is not compiled into the engine, and the engine is not bundled into Ludexa's JavaScript.
3. **Never change the engine's licence notices.**

## Order and what each game needs

1. **#172 DOS games (js-dos):**
   - a `dos-game` pack type (a game folder or zip with a `.exe`, `.com` or `.bat`; the server finds the program to start, and the owner can name it);
   - the game workspace and the Android and Vite policy changes.
2. **#171 ScummVM:**
   - a reproducible engine build;
   - a `scummvm` pack type (game data; the game is detected from its files).
3. **#170 DOOM:**
   - a reproducible engine build;
   - a `doom` pack type (an IWAD such as `freedoom1.wad`, `freedoom2.wad` or the owner's own).

Each one is a pack type plus a game, added on **Administration → Game packs** like Prince of Persia. Each plays offline after its pack downloads.
