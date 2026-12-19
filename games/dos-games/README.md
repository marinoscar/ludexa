# DOS Games

Classic DOS programs from the server's **DOS games pack**, played offline in DOSBox (js-dos's `emulators`, GPL-2.0, [THIRD_PARTY.md](THIRD_PARTY.md)). Epic #168, issue #172; decision record [docs/decisions/more-classic-games.md](../../docs/decisions/more-classic-games.md).

## How a player gets games

1. The administrator uploads a `.zip` of game folders (or gives a Git address) on **Administration → Game packs → DOS Games** ([docs/runbooks/game-packs.md](../../docs/runbooks/game-packs.md)). Each folder with a `.exe`, `.com` or `.bat` program is one game.
2. Each signed-in device downloads the pack by itself on its next online library visit and checks it (`validateDosPack`). The card then says, for example, "3 games · Ready offline on this device".
3. **Play** lists the games. Choosing one starts it in DOSBox: the game's folder is drive `C:`, and its program runs.

## Playing

| Input | What it does |
|---|---|
| Keyboard | Every key by its physical position (`KeyboardEvent.code`), so a layout does not move a game's controls. ⌘ shortcuts are left to the browser. |
| Gamepad | A Enter, B Esc, X Space, Y Ctrl, shoulders Alt and Shift, Back Esc, Start Enter, d-pad and left stick the arrows. |
| Mouse or touch on the picture | The DOS mouse. |
| **Keys** (on by default on touch screens) | Arrows, Esc, Enter, Space, Y, N, Ctrl, Alt, and **Type…** for the device keyboard. |

The picture fills the screen at the game's aspect, in sharp pixels. Sound plays through Web Audio once the player has pressed a key.

## Saves

A game's progress is its changes to its drive (DOSBox's `persist`): its own save files and settings. They are saved every 30 seconds, when the page is hidden, on **Save** and on **Save & exit**, in the player's save (`drives`, by game), so they follow the player's account. Each game keeps its own. A save holds at most about 3 MB of changes for all games together; a bigger one is refused, and the player is told it was not saved. The pack itself is never in a save, a backup or a sync: it is the server's files, on the device only (`ludexa-dos-games-packs`).

## The web and WebAssembly

DOSBox is WebAssembly, and a page may compile it only when its Content Security Policy allows `'wasm-unsafe-eval'`. The APK's policy does. The web server's policy comes from the platform and does not yet ([EnterpriseAppBase #1252](https://github.com/marinoscar/EnterpriseAppBase/issues/1252)): until a platform release adds it, the web card says "DOS games are on this device, but this browser page cannot run them yet: your server needs an update", and the games play in the Android app.

## Code

| Path | What |
|---|---|
| `src/engine.ts` | The durable state: the open game and each game's drive changes. |
| `src/content/` | The pack on the device (`store.ts`), the server pack installer, the library card's line. |
| `src/runtime/dosbox.ts` | Loads the engine from `/engines/js-dos/8.5.3/`, builds DOSBox's configuration, starts a game. |
| `src/runtime/keys.ts` | Browser keys and gamepad buttons to DOSBox key codes. |
| `src/view/GameView.tsx` | The game list and the play screen. |
| `engine-files.mjs` | The engine files the web build ships, with the one `eval` patch. |

Tests: `npm run test:unit --workspace=@ludexa/game-dos-games`; end to end, `npm run e2e:dos-games --workspace=web` (the probe program, `test/fixtures/probe`, CC0).
