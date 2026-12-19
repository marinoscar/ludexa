# Classic Adventures

Point-and-click adventures from your server's pack, played offline in ScummVM (#171, epic #168, [docs/decisions/more-classic-games.md](../../docs/decisions/more-classic-games.md)). The library card shows the pack's game (for example "Lure of the Temptress").

## How a player gets games

The administrator adds the game files once on **Administration → Game packs → Classic Adventures**: a `.zip` (or a Git address) holding one folder per game, as ScummVM's downloads come. Four games work:

| Game | Free download | Licence |
|---|---|---|
| Lure of the Temptress | https://www.scummvm.org/games/ (`lure-1.1.zip`) | Freeware, free to share |
| Beneath a Steel Sky | same page | Freeware, free to share |
| Flight of the Amazon Queen | same page | Freeware, free to share |
| Drascula: The Vampire Strikes Back | same page | Freeware, free to share |

The owner's own copies of these games work too. Upload a download as it is: manuals and other documents are left out of the pack, and anything that is not one of these games is refused with a plain reason. Every signed-in device downloads the pack by itself and plays it offline ([docs/game-packs.md](../../docs/game-packs.md)).

## Playing

- **Mouse or touch:** tap or click to walk, look and act, as in the original games. **Right click** does the game's second action at the pointer.
- **Buttons:** **Menu** opens the game's own save and load screen; **Skip scene** (Esc) skips a cut-scene; **Next line** (.) skips a line of speech; **Pause**.
- **Keyboard:** works as in ScummVM (Esc, Enter, Space, F5, the arrows).
- **Exit** keeps the game's saves and returns to the game list. **Continue from your last save** starts where the player saved; **New game (your saves stay)** starts over.

## Saves

ScummVM writes the game's own save files (for example `lure.001`). The player page sends them to the game whenever they change, and the game keeps them in the player's save, per game in the pack, so a saved game follows the player's account to their other devices. The pack itself is never in a save, a backup or an export.

## The web and WebAssembly

The engine is WebAssembly. The APK's policy allows it. The web server allows it too: Ludexa switches on the platform's WebAssembly opt-in (`infra/nginx/app.d/csp/wasm-unsafe-eval.conf`, EnterpriseAppBase #1252, from Ludexa 0.9.0). A server still on an older Ludexa shows the card "your server needs an update"; updating it fixes that.

## Code

| What | Where |
|---|---|
| State (open game, saves per game) | `src/engine.ts` |
| Library card line | `src/content/availability.ts` |
| The pack on the device (IndexedDB `ludexa-scummvm-packs`) | `src/content/store.ts`, `src/content/server-pack.ts` |
| The engine's player page (a same-origin frame) and its messages | `engine/player.html`, `engine/player.js`, `src/runtime/player.ts` |
| On-screen controls and keys | `src/runtime/keys.ts`, `src/view/GameView.tsx` |
| The engine files and their checksums | `engine/`, `engine/SHA256SUMS`, `engine-files.mjs` |
| How the engine is built | `engine/build/BUILD.md`, `engine/build/build.sh` |
| The pack type (`scummvm`, `ludexa-scummvm-pack/1`) | `packages/game-packs/src/scummvm.ts` |

Tests: `npm run test:unit --workspace=@ludexa/game-scummvm`; end to end `LURE_ZIP=… npm run e2e:scummvm --workspace=web`; Android `ScummvmPackTest`.
