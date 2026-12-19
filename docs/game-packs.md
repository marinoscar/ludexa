# Game packs on the server

A **game pack** is a game's files (levels, graphics, sounds) in the pack format the game reads. Some games, Retro Adventure first, ship without their full game files. The server holds one pack per such game: an administrator adds it once, and every invited player's devices download it (see "Player routes") and play it offline.

Decision record: [docs/decisions/game-packs-on-server.md](decisions/game-packs-on-server.md) (epic #158). The pack format, the builder and the checks live in [`packages/game-packs`](../packages/game-packs/README.md), the same code `ludexa retro pack` runs.

## Where it lives

| What | Where |
|---|---|
| Admin routes `/api/admin/game-packs` | `apps/api/src/game-packs/game-packs.controller.ts` |
| Player routes `/api/game-packs` (list, download) | `apps/api/src/game-packs/game-packs-player.controller.ts` |
| Adding, replacing, removing (the row and the stored files) | `apps/api/src/game-packs/game-packs.service.ts` |
| The build job `game-packs.build` | `apps/api/src/game-packs/game-packs-build.job.ts` |
| Fetching a Git or `.zip` address (egress guard) | `apps/api/src/game-packs/git-source.ts` |
| Table `game_packs` | `apps/api/prisma/fragments/game-packs.prisma` |
| Permissions `game_packs:read`, `game_packs:write` (administrators), `game_packs:use` (every player) | `apps/api/src/game-packs/game-packs.permissions.ts` |

The module is mounted only with the storage slice: packs are kept in the deployment's object storage, under `game-packs/`.

## Administration → Game packs

The owner's page (`apps/web/src/pages/admin/GamePacksPage.tsx`, card in `apps/web/src/slices/storage.tsx`, read with `game_packs:read`, every change with `game_packs:write`). One card per game that takes a pack:

- **No pack yet:** two tabs, **From a Git URL** (address, optional branch or tag, Add) and **Upload a .zip** (Choose a .zip, Upload).
- **A pack:** its status (Processing with a progress bar, Ready, or Failed with the reason in plain words), version, size, file count and source; **Replace** (the same two tabs) and **Remove** (asks first).
- The page checks again every 3 seconds while a pack is Processing.
- One line on top: "Use only game files you're entitled to use."

The plain words for each code are in `apps/web/src/pages/admin/gamePackReasons.ts`. End to end: `npm run e2e:game-packs --workspace=web` (headful, `xvfb-run`; the real API and PostgreSQL, a small S3 stand-in for storage, the cleared fixture pack).

## How a pack gets onto the server

1. The administrator gives a source: a **Git address** (and optionally a branch or tag), or an **uploaded `.zip`**.
2. The server answers at once with the pack in `processing`, and queues `game-packs.build`.
3. The job reads the source:
   - a Git address is fetched as the host's own archive download (`<repo>/archive/<ref>.zip`); there is no `git` on the server;
   - an upload was streamed to storage (`game-packs/sources/<id>.zip`) and is read back from there.
4. It builds the pack with `@ludexa/game-packs` (same files, same bytes as `ludexa retro pack`), then checks the result with the device's own importer.
5. A good pack is stored as `game-packs/packs/<id>/<sha256>.zip`. The row becomes `ready`, `contentVersion` goes up by one, and the previous pack file and the uploaded source are deleted.
6. A refused source ends `failed` with a code. The last good pack, if any, stays served.

Only one change runs at a time per game: while a pack is `processing`, adding or replacing it answers 409 `GAME_PACK_BUSY`.

## Sources the server accepts

| Source | Accepted |
|---|---|
| `https://github.com/<owner>/<repo>` | yes; ref optional (default branch) |
| `https://gitlab.com/<group>/<repo>` | yes |
| `https://codeberg.org/<owner>/<repo>` | yes |
| Any `https://…/<file>.zip` | yes, fetched as is |
| `http://…`, an address with a user name or token, another Git host | refused before anything is queued |
| Uploaded `.zip` | yes, up to 256 MB |

Every request, and every redirect, goes through the platform's egress guard: https only, the name resolved and every address checked (no private, loopback or link-local address), pinned to the checked address, with a 256 MB cap and a 2-minute deadline. A private repository is not supported: give the server a `.zip` instead.

## Refusal codes

The route answers `details.reason`; a build that fails stores `errorCode` on the pack, shown on the admin page.

| Reason (HTTP) | When |
|---|---|
| `GAME_PACK_UNKNOWN_TYPE` (400) | No game takes a pack with that `typeId`. |
| `GAME_PACK_BAD_SOURCE` (400), `details.code` | The address: `bad_url`, `not_https`, `credentials`, `unsupported_host`, `bad_ref`. |
| `GAME_PACK_INVALID_UPLOAD` (400) | Not multipart, fields after the file, the file in another field, or no file. |
| `GAME_PACK_TOO_LARGE` (413) | The upload is over 256 MB. |
| `GAME_PACK_BUSY` (409) | A build of this game's pack is running. |
| `GAME_PACK_SOURCE_GONE` (409) | Rebuild asked, but the pack came from an upload: upload it again. |
| `GAME_PACK_NOT_FOUND` (404) | No such pack. |
| `STORAGE_NOT_CONFIGURED` (503) | Set up object storage first (Administration → Storage). |

| Build `errorCode` | Meaning |
|---|---|
| `private_address`, `unresolvable`, `not_https`, `too_many_redirects` | The guard refused the address or a redirect. |
| `http_status`, `timeout`, `network`, `too_large` | The download failed. |
| `bad_zip`, `zip_bomb`, `too_many_files` | The archive is unreadable or over the limits. |
| `not_game_files`, `missing_required`, `bad_path`, `bad_type` | The archive is not this game's files, or holds a file the pack refuses. |
| `import_<code>` | The built pack failed the device's importer (a bug: report it). |
| `internal` | Anything else; the job is retried once. |

## Routes

All under `/api/admin/game-packs`, administrators only. Adding or replacing answers 202 with the pack.

| Route | What it does |
|---|---|
| `GET /` | `{ packs, types }`: every pack, and the games that take one. |
| `POST /` `{ typeId, title?, url, ref? }` | Add or replace from a Git or `.zip` address. |
| `POST /upload` (multipart: `typeId`, `title?`, then the `.zip` in `file`) | Add or replace from an upload. Streamed to storage, never held in memory. |
| `PUT /:id` `{ title?, url?, ref? }` | A title alone renames; anything else rebuilds from the (new or saved) address. |
| `DELETE /:id` | Remove the pack and its files. |

A pack's view never carries a storage key. Players get packs through their own routes, below, never through these.

## Player routes

Every signed-in player (permission `game_packs:use`, held by every role). Both the web session's access token and the Android app's device token work. A signed-out, deactivated or revoked caller gets 401.

| Route | What it does |
|---|---|
| `GET /api/game-packs` | `{ packs: [{ id, typeId, title, version, sha256, sizeBytes }] }`: every pack with a built file. |
| `GET /api/game-packs/:id/download` | The pack `.zip`, streamed: `Cache-Control: private, no-store`, `ETag: "<sha256>"`, an attachment. 404 when the pack has no built file. |

- **`version`** goes up by one at every successful build. A device compares it (and `sha256`) with what it holds and downloads only when they differ.
- **While a rebuild runs, or after one failed,** the last good pack is still listed and served. A pack that never built is neither listed nor served.
- **There is no download link.** The file is streamed through the route, so each download needs a current session: nothing can be passed on or fetched later without one. No game-pack route answers a caller who is not signed in (`apps/api/test/game-packs.db.spec.ts` scans every route of the module).

## On players' devices

A signed-in player's browser gets the server's packs by itself (#164). Nobody imports anything.

- **When.** The pack sync starts after the library shows and the browser is idle, never on the launch path (`apps/web/src/sync/SyncBoot.tsx` starts it with backup sync, only on a device where a player signed in). It runs again when the device comes back online, when the app comes back to the front (at most every 10 minutes), and after a failure, with a growing pause (30 seconds up to 30 minutes).
- **Never during a game.** It asks the server, installs and removes only while no game is open (the play page marks one open). A failure shows nothing: the library and the bundled practice levels play as usual, and the next attempt tries again.
- **What it does** (`apps/web/src/packs/`). For each game that takes a pack type (`packs` on the game's module, `@ludexa/game-sdk`):
  - the server lists a pack the device does not have, or a changed one: download it, check its sha256 against the list, and hand it to the game, which validates it again and stores it;
  - the server lists none and the device holds a server pack: remove it.
- **The card.** While a download runs, the card says "Getting ready · downloading the game files"; Play stays, because the bundled practice levels still play. Once the pack is stored, the card says, for example, "Prince of Persia · Ready offline on this device".
- **Where it is stored.** In the game's own IndexedDB database (Retro Adventure: `ludexa-retro-adventure-packs`), marked as a server pack with its sha256. It is never in a save, a backup, an export or cloud sync. A server pack replaces a pack the player imported on that device before E04; removal from the server never deletes such an import.
- **No import on the device** (#166). The game's settings sheet only says where its files are ("Not on this device yet", or "Ready offline" with the source); there is no file picker and the library card offers no import. The admin page is the one way in: paste a public repository address on From a Git URL, or upload a `.zip` (`ludexa retro pack` builds one from a local copy).
- **Offline.** A stored pack plays with no network, like everything else on the device.
- **Android** (#165). The same pack sync runs in the app, but the server calls are native, because the WebView never reaches the network and never sees the device token (docs/accounts.md, "Android"):
  - `packs.list` lists the packs with the device token;
  - `packs.fetch` downloads one natively (no redirect, at most 512 MiB, streamed into app storage `files/game-packs/`), checks its sha256 against the list, and answers a local URL `/__packs/<sha256>.zip`;
  - the page reads that file once from the app-local origin (`no-store`) and hands it to the game, as on the web; `packs.clear` then deletes the downloaded file. The game keeps its own copy in its IndexedDB database.
  - A failed download (no network, the server down, a checksum mismatch) leaves the library usable; the next attempt tries again.
- **Proof.** Android: the JVM tests (`NativePacksTest`, the bridge and the asset responder) and the emulator test `ServerPackTest` (a 503 first, then the download, then play with the network off), on the cleared fixture pack that `scripts/ci/build-fixture-pack.mjs` builds into the test APK. Web: `npm run e2e:pack-sync --workspace=web` (headful, real API and PostgreSQL): background download after the library shows, a failed attempt retried, offline play of the server pack, replacement and removal reaching the device.

## DOS Games (#172)

The pack type `dos-games` (`packages/game-packs/src/dos-games.ts`) is a collection: any files, in safe DOS-like names, at least one program. Its `pack.json` (`ludexa-dos-pack/1`) lists every file with its size and sha256, and the games: each game's id, title (from its folder), folder and start program. A device checks the archive again (`validateDosPack`: every file listed and hashed, nothing extra) and keeps it whole in its own database (`ludexa-dos-games-packs`), reading one game's files when it starts. The game runs in DOSBox (js-dos's `emulators`, GPL-2.0, shipped with the app at `/engines/js-dos/8.5.3/`; [games/dos-games/README.md](../games/dos-games/README.md)). A player's progress is each game's changes to its drive, kept in their save, so it follows their account; the pack itself never is.

DOSBox is WebAssembly. A page may compile it only when its Content Security Policy allows `'wasm-unsafe-eval'`: the APK's does, and so does the web server's, through the platform's WebAssembly opt-in that Ludexa switches on (`infra/nginx/app.d/csp/wasm-unsafe-eval.conf`, EnterpriseAppBase #1252, Ludexa 0.9.0). The same holds for Classic Shooter and Classic Adventures. A server on an older Ludexa shows "your server needs an update" on the card.


## Classic Shooter (#170)

The pack type `doom` (`packages/game-packs/src/doom.ts`) is a collection of complete DOOM-engine game files (IWADs): Freedoom's `freedoom1.wad` and `freedoom2.wad`, or the owner's own `doom.wad`, `doom2.wad`, `plutonia.wad`, `tnt.wad` and the like, recognised by name. Only those files are kept; a file is checked to be a complete game (`IWAD` header), and an add-on (`PWAD`) is refused with a plain reason. Its `pack.json` (`ludexa-doom-pack/1`) lists every file with its size and sha256, and the games (id, title, file). A device checks the archive again (`validateDoomPack`) and keeps it in its own database (`ludexa-doom-packs`). The game runs in Chocolate Doom (GPL-2.0, shipped with the app at `/engines/doom/<version>/`, in its own same-origin frame; [games/doom/README.md](../games/doom/README.md)). A player's progress is the game's own save slots, kept per game in their save; the pack never is. Like DOS Games, the engine is WebAssembly; it plays on the web (from 0.9.0) and in the Android app.

## Classic Adventures (#171)

The pack type `scummvm` (`packages/game-packs/src/scummvm.ts`) is a collection of point-and-click adventures for ScummVM, one folder per game, as ScummVM's freeware downloads come: Lure of the Temptress, Beneath a Steel Sky, Flight of the Amazon Queen and Drascula, recognised by their files (for example Lure's `disk1.vga`), or the owner's own copies of them. Documents (`.pdf`, `.doc`, `.htm` and the like) are left out; a file outside a game's folder, or two games in one folder, is refused with a plain reason. Its `pack.json` (`ludexa-scummvm-pack/1`) lists every file with its size and sha256, and the games (id, title, folder). A device checks the archive again (`validateScummvmPack`) and keeps it in its own database (`ludexa-scummvm-packs`). The game runs in ScummVM 2026.4.0 (GPL-3.0-or-later, shipped with the app at `/engines/scummvm/<version>/`, in its own same-origin frame; [games/scummvm/README.md](../games/scummvm/README.md)). A player's progress is the game's own save files, kept per game in their save; the pack never is. Like DOS Games, the engine is WebAssembly; it plays on the web (from 0.9.0) and in the Android app.

## Rights

A pack holds whatever files the administrator gives the server. The server serves them only to signed-in, invited players. It never puts them in a backup sync, an export, a log or a public address. What may be shared, and with whom, is the deployment owner's responsibility: see the decision record. Tests use only the cleared fixture pack.
