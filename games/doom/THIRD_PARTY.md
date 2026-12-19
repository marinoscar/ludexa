# Third-party software in Classic Shooter

## Chocolate Doom, WebAssembly port (cloudflare/doom-wasm at `65e0d3a`)

- **What:** the DOOM engine compiled to WebAssembly: `engine/websockets-doom.js`, `engine/websockets-doom.wasm`.
- **Licence:** GNU General Public License, version 2 (GPL-2.0). The full text ships with the app at `/engines/doom/65e0d3a-1/COPYING.md`, copied unchanged from the source.
- **Source code:** https://github.com/cloudflare/doom-wasm at commit `65e0d3a` (Chocolate Doom: https://github.com/chocolate-doom/chocolate-doom). Ludexa's change is the build-flag patch `engine/build/configure-ac.patch`; the build is `engine/build/build.sh`, described in `engine/build/BUILD.md`.
- **Libraries built in** (Emscripten 4.0.10 ports): SDL2 2.32.0 (zlib licence), SDL2_mixer 2.8.0 (zlib), SDL2_net (zlib), libogg and libvorbis (BSD-3-Clause).
- **Where it is:** `games/doom/engine`, copied by the web build (`apps/web/build-config/engines.ts`, `engine-files.mjs`) to `engines/doom/65e0d3a-1/`. It is never bundled into Ludexa's JavaScript: it runs in its own frame (`player.html`) and Ludexa's code talks to it only through messages.
- The engine's licence notices are unchanged. Its network (WebSocket) multiplayer code is in the build but never given an address.

## Ludexa's player page and settings

`engine/player.html`, `player.js`, `player.css`, `default.cfg` and `extra.cfg` were written for Ludexa.

## Game files

No game file is in this repository. Tests and CI download Freedoom 0.13.0 (https://github.com/freedoom/freedoom/releases/tag/v0.13.0, sha256 `3f9b264f3e3ce503b4fb7f6bdcb1f419d93c7b546f4df3e874dd878db9688f59`), whose licence (BSD-3-Clause style, `COPYING.adoc`) allows redistribution with its copyright notice.
