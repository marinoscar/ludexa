# Third-party software in Classic Adventures

## ScummVM 2026.4.0

- **What:** the ScummVM engine compiled to WebAssembly (`engine/scummvm.js`, `engine/scummvm.wasm`) and its engine data (`engine/data/`: `drascula.dat`, `lure.dat`, `queen.tbl`, `sky.cpt`, `encoding.dat`, the `scummremastered.zip` theme).
- **Licence:** GNU General Public License, version 3 or later (GPL-3.0-or-later). The full text ships with the app at `/engines/scummvm/2026.4.0-1/COPYING.txt`, copied unchanged from the source, with `COPYRIGHT.txt`.
- **Source code:** https://www.scummvm.org, release 2026.4.0 (`scummvm-2026.4.0.tar.xz`, sha256 `cd660b34104da7f85ed0a11b7c6c2320c629bb87ee297935711ebc1e09731f12`). Ludexa's change is `engine/build/no-launcher.patch` plus the build settings in `engine/build/build.sh`, described in `engine/build/BUILD.md`.
- **Library built in:** SDL 3.2.4 (zlib licence), Emscripten's `sdl3` port.
- **Where it is:** `games/scummvm/engine`, copied by the web build (`apps/web/build-config/engines.ts`, `engine-files.mjs`) to `engines/scummvm/2026.4.0-1/`. It is never bundled into Ludexa's JavaScript: it runs in its own frame (`player.html`) and Ludexa's code talks to it only through messages.

## Ludexa's player page

`engine/player.html`, `player.js`, `player.css`, `scummvm.ini`, `build/pre.js` and `build/post.js` were written for Ludexa.

## Game files

No game file is in this repository. Tests and CI download Lure of the Temptress from ScummVM's freeware page (`https://downloads.scummvm.org/frs/extras/Lure%20of%20the%20Temptress/lure-1.1.zip`, sha256 `f3178245a1483da1168c3a11e70b65d33c389f1f5df63d4f3a356886c1890108`). Its licence (`LICENSE.txt` in the download, © Revolution Software Ltd) allows free distribution with the licence and notices intact, and forbids charging for the game itself; the pack keeps `LICENSE.txt` beside the game. Beneath a Steel Sky, Flight of the Amazon Queen and Drascula are freeware on the same terms page (https://www.scummvm.org/games/).
