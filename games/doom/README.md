# Classic Shooter

The DOOM-engine games on your server's pack, played offline in Chocolate Doom (#170, epic #168, [docs/decisions/more-classic-games.md](../../docs/decisions/more-classic-games.md)). The game's name is neutral; the library card shows the pack's own title (for example "Freedoom").

## How a player gets games

The administrator adds the game files once on **Administration → Game packs → Classic Shooter**: a `.zip` (or a Git address) holding one or more complete DOOM-engine game files. Freedoom (`freedoom1.wad`, `freedoom2.wad`, free to share, freedoom.github.io) works out of the box; the owner's own `doom.wad`, `doom2.wad`, `plutonia.wad` or `tnt.wad` work too. Add-on files (PWADs) are not supported yet and are refused with a plain reason. Every signed-in device downloads the pack by itself and plays it offline ([docs/game-packs.md](../../docs/game-packs.md)).

## Playing

- **Keyboard:** the arrows move and turn, Ctrl fires, Space uses (doors, switches), Shift runs, Alt strafes, A and D sidestep, `]` and `[` change weapon, Tab shows the map, Esc opens the menu, F2 saves and F3 loads.
- **Gamepad (standard mapping):** the d-pad or left stick moves and turns; A fires and confirms, B uses, X runs, Y changes weapon, the shoulders sidestep, Back shows the map, Start opens the menu.
- **Touch:** "Controls" shows hold-buttons for moving, turning, firing, using, running, the weapon, the map and the menu.
- **Exit** keeps the game's save slots and returns to the game list.

Music is off (the engine's synthesised music needs threads the app does not use); sound effects play.

## Saves

Chocolate Doom writes its own save slots (`doomsav0.dsg` … `doomsav5.dsg`). The player page sends them to the game whenever they change, and the game keeps them in the player's save, per game in the pack, so a saved game follows the player's account to their other devices. The pack itself is never in a save, a backup or an export.

## The web and WebAssembly

The engine is WebAssembly. The APK's policy allows it. The web server allows it too: Ludexa switches on the platform's WebAssembly opt-in (`infra/nginx/app.d/csp/wasm-unsafe-eval.conf`, EnterpriseAppBase #1252, from Ludexa 0.9.0). A server still on an older Ludexa shows the card "your server needs an update"; updating it fixes that.

## Code

| What | Where |
|---|---|
| State (open game, save slots per game) | `src/engine.ts` |
| Library card line | `src/content/availability.ts` |
| The pack on the device (IndexedDB `ludexa-doom-packs`) | `src/content/store.ts`, `src/content/server-pack.ts` |
| The engine's player page (a same-origin frame) and its messages | `engine/player.html`, `engine/player.js`, `src/runtime/player.ts` |
| Keys, on-screen controls, gamepad | `src/runtime/keys.ts`, `src/view/GameView.tsx` |
| The engine files and their checksums | `engine/`, `engine/SHA256SUMS`, `engine-files.mjs` |
| How the engine is built | `engine/build/BUILD.md`, `engine/build/build.sh` |
| The pack type (`doom`, `ludexa-doom-pack/1`) | `packages/game-packs/src/doom.ts` |

The engine runs in its own frame and talks to the game only by messages; closing the game removes the frame, which ends the engine. Tests: `npm run test:unit --workspace=@ludexa/game-doom`; end to end `FREEDOOM_WAD=… npm run e2e:doom --workspace=web`; Android `DoomPackTest`.
