# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.10.0] - 2026-12-19

### Added

- **Retro Adventure: Add 15 minutes** (#205). A Classic campaign that is running short of time can get 15 more minutes from the pause menu, as often as needed (up to 10 extra hours). The game asks first, then shows the new time left in the menu and under the picture, and the in-game "minutes left" countdown follows it. A campaign already in progress gets the option too. An extended run still counts as a finished campaign but no longer earns **Time to spare** or the library card's best Classic time.

### Known limits

- A device still on 0.9.x or older refuses a synced save that has added time (it keeps its own copy): update every device to 0.10.0.

## [0.9.0] - 2026-12-19

### Added

- **DOS Games, Classic Shooter and Classic Adventures play on the web** (#204, epic #168). The web server's security policy now allows WebAssembly, through the platform's opt-in (EnterpriseAppBase #1252, `@marinoscar/platform-infra` 0.1.0-next.47) that Ludexa switches on in `infra/nginx/app.d/csp/wasm-unsafe-eval.conf`. It allows compiling WebAssembly only: JavaScript `eval` and inline script stay refused, and `/api/docs` keeps its own policy.

### Upgrade notes

- `ludexa deploy update` brings the new nginx policy; nothing to set. After it, the three game cards in a browser say "Ready offline on this device" instead of "your server needs an update".

## [0.8.0] - 2026-12-19

### Added

- **Classic Shooter** (#170, epic #168). A new game in the library: the DOOM-engine games on the server's pack, played offline in Chocolate Doom (GPL-2.0, shipped with the app). The administrator uploads a `.zip` with Freedoom (free to share) or their own DOOM game files on **Administration → Game packs → Classic Shooter**. Keyboard, gamepad and on-screen controls; the game's own save slots follow the player's account.
- **Classic Adventures** (#171, epic #168). A new game in the library: point-and-click adventures on the server's pack, played offline in ScummVM 2026.4.0 (GPL-3.0-or-later, shipped with the app). The administrator uploads ScummVM's freeware download of Lure of the Temptress, Beneath a Steel Sky, Flight of the Amazon Queen or Drascula as it is, on **Administration → Game packs → Classic Adventures**. Tap or click to play, with on-screen Menu, Right click and Skip buttons; the game's own saves follow the player's account, and **Continue** starts from the last one.
- The Android app lets a game run its engine in a frame of the app's own origin (`frame-src 'self'`), and nothing else.

### Known limits

- Classic Shooter plays without music (sound effects play). On the web it waits for the same platform update as DOS Games (EnterpriseAppBase #1252).
- Classic Adventures has no gamepad cursor yet. On the web it waits for the same platform update (EnterpriseAppBase #1252).

## [0.7.0] - 2026-12-19

### Added

- **DOS Games** (#172, epic #168). A new game in the library. The administrator uploads a `.zip` of DOS game folders (or gives a Git address) on **Administration → Game packs → DOS Games**; each folder with a `.exe`, `.com` or `.bat` program is a game. Players' devices download them by themselves and play them offline in DOSBox (js-dos, GPL-2.0, shipped with the app), with the keyboard, a gamepad, the mouse or on-screen keys. Each game keeps its own saves in the player's account.

### Known limits

- **On the web, DOS games need a platform update.** The web server's security policy does not yet allow WebAssembly (EnterpriseAppBase #1252); until it does, the card says so and the games play in the Android app. The Android app runs them now.
- Android was checked in CI on the emulator only; no physical phone or gamepad was tested.

### Upgrade notes

- No new environment variables and no migration. `ludexa deploy update` is all it takes.

## [0.6.0] - 2026-12-18

### Fixed

- **Play opens the right game** (#187). Once the server has a game's files, the library card, the Resume card, the play screen and the details page use the game's own name (for example **Prince of Persia**). A game started earlier on the built-in practice levels says so: **"Practice levels · Classic …"**, and its play screen offers **Start Prince of Persia** in one tap. A new game always uses the server's files.

### Changed

- **The game area grows with the screen** (#188). The 960 px limit is gone: the picture fills the space it has, from a phone to a 4K screen. On touch screens the controls sit beside the picture in landscape and below it in portrait, on tablets and on foldables, whichever leaves the bigger picture. Solitaire's cards grow on large screens too.

### Added

- **A tile picture for every game** (#189). Each game in the library, on the Resume card and on its details page now has its own picture, bundled with the app so it shows offline. A new game must declare one (`tile` in its manifest).

### Upgrade notes

- No new environment variables and no migration. `ludexa deploy update` is all it takes.

## [0.5.0] - 2026-12-18

### Added

- **Game packs on the server** (epic #158, [decision](docs/decisions/game-packs-on-server.md)). The owner adds a game's files once on **Administration → Game packs**, from a public Git address (GitHub, GitLab, Codeberg, or a direct `.zip` address) or an uploaded `.zip`. The server builds and checks the pack in the background, stores it in object storage, and serves it only to signed-in, invited players. Replace and Remove are on the same page. Admin guide: [docs/runbooks/game-packs.md](docs/runbooks/game-packs.md).
- **Automatic download on every device** (#164, #165). A signed-in device downloads the server's packs by itself after the library shows, never during a game, and then plays them offline: in the browser and the PWA, and natively in the Android app (the WebView never sees the device token). A replaced pack updates on the next online visit; a removed one disappears. A failed download leaves the library usable and is tried again.
- `npm run e2e:pack-sync --workspace=web` now also covers adding a pack from a Git address, and the Android emulator suite covers a server pack download (`ServerPackTest`).

### Removed

- **The per-device import** (#166). Retro Adventure's Settings → Game files only shows where the files are; the library card no longer offers an import. A pack a device imported before keeps playing until the server has a pack of that game, which replaces it. `ludexa retro pack` stays: it builds the `.zip` to upload.

### Upgrade notes

- **Set up object storage** (Administration → Storage) before adding a pack.
- Then add each game's files once (Administration → Game packs). Players need do nothing: their devices download the pack the next time they open the library online.
- No new environment variables. The update runs the `game_packs` migration (`ludexa deploy update` does it).

## [0.4.0] - 2026-12-18

### Changed

- **Sign in to play** (epic #134, [decision](docs/decisions/sign-in-required.md)). Ludexa is for invited players only. A device that has never signed in shows only the sign-in screen, on the web and in the Android app. After one sign-in it plays offline.
- **Sessions last 365 days, renewed by use.** A player who opens Ludexa online at least once a year never signs in again. When a session ends, the next library visit asks to sign in again. A game in progress is never interrupted, and nothing on the device is deleted.
- **Each player is their own account.** Their stats, saves and achievements belong to it and follow them to every device. Settings → Account → **Switch player** hands a shared device to someone else.

### Added

- **Restore on sign-in** (#139): signing in on a new device brings the player's profiles, stats, saves and achievements before the library opens. **Skip and play now** is always offered.
- **Android sign-in gate** (#140): the app's sign-in screen names the server it signs in to.
- **Invitations** (#141): adding an address on Administration → Users & Allowlist emails an invitation; its link signs the player in and opens the library. Admin guide: [docs/runbooks/players.md](docs/runbooks/players.md) (invite, remove, reactivate).
- `npm run e2e:players --workspace=web` (#142): the whole path against the real API and database in a headful browser, on two devices. CI runs it in the database tier.

### Upgrade notes

- **Invite every player before you deploy**, including yourself if you play: Administration → Users & Allowlist → Allowlist. The address in `INITIAL_ADMIN_EMAIL` can always sign in.
- **Set up email** (Administration → Email) so invitations are sent. Without it, players are allowed but get no email.
- No new environment variables. The 365-day lifetime is a product rule in code; the `app.session-lifetime.compose.yml` overlay already sets `JWT_REFRESH_TTL_DAYS` and `DEVICE_PAT_EXPIRY_DAYS` to 365 on the API container ([deploy.md, "Session settings"](docs/runbooks/deploy.md#session-settings-365-days)).
- Progress already on a device is kept. The first player to sign in there takes over the guest profile's games.

## [0.3.0] - 2026-12-18

### Added

- **`ludexa retro pack`** (#145): builds the Retro Adventure import file from your own copy of the PrinceJS game files, on your computer. Import it in the game (Settings → Game files) to play the original campaign offline. The library card then shows the pack's title, for example "Prince of Persia". Nothing is uploaded.

### Fixed

- **Retro Adventure import accepts the original game's MP3 sounds** (#145). It required the practice pack's WAV names, so a real pack was refused although the engine plays MP3.

## [0.2.1] - 2026-12-18

### Fixed

- **CLI menu install asked no environment questions** (#130). Opened outside a Ludexa checkout (for example from `$HOME` on a server), Deploy → Install asked only 7 questions: no database, JWT, cookie, Google sign-in or admin email. The install then stopped with those values missing. The menu now runs from the CLI's own checkout, so the screen finds `infra/compose/.env.example` and asks the full list. Subcommands are unchanged.

## [0.2.0] - 2026-12-18

### Added

- **Retro Adventure** (epic #75): an offline cinematic platformer on the vendored PrinceJS engine and Phaser 2.6.2.
  - It is played from a bundled, original practice pack, or from the player's own game files imported offline. Only the player's own files are used; no original content ships.
  - Classic (60-minute clock), Relaxed (gentler guards) and Practice modes, plus a Training room.
  - Saves at each level start; Continue resumes there.
  - Keyboard with remapping, customizable on-screen multi-touch controls, and gamepad support with calibration.
  - Pause menu, sound and display settings, full screen, wake lock, and recovery from a lost picture.
  - Help, captions for important sounds, and Android Back handling.
  - Statistics and achievements. Practice runs and the practice levels are kept apart from your campaigns.
- Packaging gate `scripts/ci/check-retro-adventure-build.mjs`: the game's engine, view, import worker and practice pack are in the web build, the PWA precache and the APK, within a 4 MiB budget.
- `npm run e2e:retro-adventure-perf --workspace=web`: PERF-01 measurements.

## [0.1.0] - 2026-12-16

### Added

- Initial project, started from the platform starter.
