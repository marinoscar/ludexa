# Building the ScummVM engine

`engine/scummvm.js`, `engine/scummvm.wasm` and the engine data in `engine/data/` are built from source with `build.sh` (in this folder):

```bash
games/scummvm/engine/build/build.sh /path/to/scummvm-2026.4.0 /path/to/emsdk /path/to/out
```

1. **Emscripten 4.0.10** from `emsdk` (the version ScummVM's own web build uses).
2. **The source:** ScummVM 2026.4.0, `scummvm-2026.4.0.tar.xz` from https://downloads.scummvm.org/frs/scummvm/2026.4.0/, sha256 `cd660b34104da7f85ed0a11b7c6c2320c629bb87ee297935711ebc1e09731f12` (checked against the published `.sha256`). GPL-3.0-or-later.
3. **SDL 3.2.4**, Emscripten's `sdl3` port: `github.com/libsdl-org/SDL` tag `release-3.2.4` (commit `b5c3eab6b447111d3c7879bb547b80fb4abd9063`), zlib licence, in Emscripten's port cache.
4. **Four engines only:** `sky` (Beneath a Steel Sky), `queen` (Flight of the Amazon Queen), `lure` (Lure of the Temptress), `drascula` (Drascula: The Vampire Strikes Back), the freeware games ScummVM distributes. Networking, cloud, image and music libraries are all switched off (`configure` options in `build.sh`).
5. **Ludexa's one source patch** (`no-launcher.patch`): `hasFeature(kFeatureNoQuit)` returns false on the web, so a game that ends quits (and the player page tells Ludexa) instead of opening ScummVM's launcher, which Ludexa does not use.
6. **Ludexa's three changes to the generated `config.mk`:**
   - the engine data is read from the engine's own folder in the app (`/engines/scummvm/2026.4.0-1/data`), not the site root;
   - Ludexa's `pre.js` and `post.js` replace ScummVM's shell scripts, which asked for Web MIDI with system-exclusive access and read options from the page address;
   - the player page starts the engine itself (`INVOKE_RUN=0`, `callMain`, `FS` exported), the engine's exit reaches the page (`EXIT_RUNTIME=1`), no debug info (`-g0`).
7. **The engine data** is pruned to what the four engines and the one theme need: `drascula.dat`, `lure.dat`, `queen.tbl`, `sky.cpt`, `encoding.dat`, `scummremastered.zip`, and the `index.json` files the engine's file system reads (`data/index.json` is regenerated).

After a rebuild, update `engine/SHA256SUMS` (the web build refuses files that do not match it) and raise `ENGINE_VERSION` in `build.sh`, `engine-files.mjs` and `src/runtime/version.ts` together, so devices fetch the new files instead of a cached copy.
