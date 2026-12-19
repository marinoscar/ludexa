# Runbook: game packs (add, replace, remove)

Some games ship only their engine and practice levels. Their full content (for example Retro Adventure's campaign) comes from game files you own. You add them **once, on the server**, and every signed-in, invited player's device downloads them by itself and then plays offline (epic #158, [decision](../decisions/game-packs-on-server.md); reference [docs/game-packs.md](../game-packs.md)). There is no import on a device.

Everything here happens in the web app, signed in as an administrator: **Settings → Account → Administration → General → Game packs** (`/admin/settings/game-packs`).

> Use only game files you're entitled to use. The server serves them only to signed-in, invited players: never publicly, never in a backup sync or an export.

## Before the first pack: set up object storage

Packs are stored in object storage.

1. **Administration → Storage** (`/admin/settings/storage`): choose the provider (for example S3 or an S3-compatible store), enter its details and save.
2. **Administration → Doctor**: the storage checks must pass.

Without storage, adding a pack answers "Set up object storage first (Administration → Storage)."

## Prepare the game files

- **Retro Adventure (PrinceJS): no preparation, no CLI.** On **Administration → Game packs → Prince of Persia**, choose **From a Git URL**, paste the public repository address (for example `https://github.com/oklemenz/PrinceJS`), leave the branch empty and choose **Add**. The server downloads the repository, keeps only the game's files from its `assets` folder and builds the pack itself.
- **Fallback: build the `.zip` yourself** with `ludexa retro pack ./PrinceJS --out ~/prince-of-persia-pack.zip` ([apps/cli/README.md, "retro pack"](../../apps/cli/README.md)) and use **Upload a .zip**. You need it only when the files are in a private repository, the repository's download is over 256 MB, or you changed the files locally.
- **DOS Games: a `.zip` of game folders.** Put each DOS game in its own folder (for example `Commander/` with its `.EXE` and data files) and zip those folders together. On **Administration → Game packs → DOS Games**, choose **Upload a .zip** (or a Git address whose repository holds the folders). Each folder with a `.exe`, `.com` or `.bat` program is one game; the program named like its folder starts (an `.exe` first), else the main program that is not a setup or install program. A `.zip` with no program is refused ("These are not this game's files"). Every game the pack holds shows in the game's list on players' devices.
- **Classic Shooter: a `.zip` of DOOM-engine game files.** Download Freedoom (free to share) from freedoom.github.io, or use your own `doom.wad`/`doom2.wad`, and zip the `.wad` files (folders are fine). On **Administration → Game packs → Classic Shooter**, choose **Upload a .zip** (or a Git address whose repository holds them). Each complete game file is one game in players' list ("Freedoom: Phase 1", "DOOM II"…); other files are left out, and add-on files (PWADs) are refused. A file up to 96 MB, 320 MB in all.
- **Classic Adventures: ScummVM's freeware downloads, as they are.** Download Lure of the Temptress, Beneath a Steel Sky, Flight of the Amazon Queen or Drascula (free to share) from https://www.scummvm.org/games/, or use your own copies. Upload one download as it is, or put several game folders in one `.zip`. On **Administration → Game packs → Classic Adventures**, choose **Upload a .zip** (or a Git address whose repository holds the folders). Each game folder is one game in players' list ("Lure of the Temptress"…); manuals and other documents are left out. A file up to 160 MB, 640 MB in all.
- Use only game files you are entitled to use. The server serves the pack to signed-in, invited players only, never publicly.
- The Git path is proven in tests with Ludexa's own cleared fixture pack, not with the original game's repository. If a download fails on size or time, use the fallback.
- A Git address must be a **public** repository on github.com, gitlab.com or codeberg.org, or a direct `https://…/<file>.zip`. A private repository is not supported: upload a `.zip` instead.
- Limits: 256 MB per upload or download, 2 minutes per download.

## Add a pack

1. Open **Game packs**. Each game that takes files has a card; a new one says what players get without files (Prince of Persia: "No game files yet: players see the practice levels only."; DOS Games: "No game files yet: players have no DOS games to play."; Classic Shooter: "No game files yet: players have no shooter games to play. Freedoom is free to use."; Classic Adventures: "No game files yet: players have no adventures to play. Several, such as Lure of the Temptress, are free to use.").
2. Choose a tab:
   - **From a Git URL:** the repository address, and optionally a branch or tag; then **Add**.
   - **Upload a .zip:** **Choose a .zip**, then **Upload**.
3. The card shows **Processing** (the server builds and checks the pack in the background; the page checks again every 3 seconds), then **Ready** with "Version 1 · <size> · <files> files" and the source.
4. Players' devices get it **by themselves**, the next time they open the library online: the game's card says "Getting ready · downloading the game files", then for example "Prince of Persia · Ready offline on this device". After that the game plays with no network.

Nothing appears in front of a running game: a device downloads only while no game is open.

## Replace a pack (new files or a new version)

1. On the game's card, **Replace**, then the Git address (and branch or tag) or a new `.zip`.
2. While the new pack builds, players keep the old one. When it is **Ready**, the version goes up by one.
3. Each device swaps to the new pack on its next online library visit. A device that stays offline keeps playing the old one.

If the new source is refused, the card shows **Failed** with the reason, and players keep the previous version.

## Remove a pack

1. On the game's card, **Remove**, then confirm.
2. The files are deleted from storage. Each device removes its copy on its next online library visit, and the game goes back to its practice levels. Saved campaigns are kept on the device.

## When a pack fails

The card says why in plain words. The usual causes:

| What the card says | What to do |
|---|---|
| Private or local network address | The server fetches only public addresses. Use a public repository or upload the `.zip`. |
| The download failed, timed out or was too large | Check the address in a browser; for a large or private source, upload the `.zip`. |
| Not this game's files, or a required file is missing | For Retro Adventure, build the `.zip` with `ludexa retro pack` and upload it. |
| Another change is running | Wait until the card is Ready or Failed, then try again. |

The full list of codes: [docs/game-packs.md, "Refusal codes"](../game-packs.md#refusal-codes).

## Check it worked

- The card is **Ready**, with the version you expect.
- On a player's device, online, the game's card reads "<title> · Ready offline on this device" after a moment. Then turn the network off and start the game: it plays.
- **Administration → Jobs**: each add or replace is a `game-packs.build` job; a failed one shows its error.
