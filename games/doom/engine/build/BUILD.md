# Building the DOOM engine

`engine/websockets-doom.js` and `engine/websockets-doom.wasm` are built from source with `build.sh` (in this folder):

```bash
games/doom/engine/build/build.sh /path/to/a/work/dir
```

1. **Emscripten 4.0.10** from `emsdk` (the same version ScummVM's web build uses).
2. **The source:** `github.com/cloudflare/doom-wasm` at commit `65e0d3a` (Chocolate Doom's WebAssembly port, GPL-2.0).
3. **Ludexa's one patch** (`configure-ac.patch`) to the build flags in `configure.ac`:
   - Emscripten 4 names: `EXPORTED_RUNTIME_METHODS` (was `EXTRA_EXPORTED_RUNTIME_METHODS`) and `INITIAL_MEMORY` (was `TOTAL_MEMORY`);
   - no threads (`USE_PTHREADS`, `PROXY_TO_PTHREAD` removed): a page without cross-origin isolation cannot use them; the engine runs on the main thread with `ASYNCIFY` instead;
   - the C stack back to 5 MB (`STACK_SIZE=5MB`; Emscripten 3.1.27 lowered the default to 64 KB, which Chocolate Doom's large stack arrays overflow, corrupting the player data) and a 64 KB `ASYNCIFY_STACK_SIZE` (the default 4 KB is too small to save the engine's call stack when it sleeps);
   - one `boolean` in every file (`-D__STDBOOL_H -Dbool=_Bool`): newer Emscripten headers include `<stdbool.h>`, so the files that include them (`i_system.c`, `d_loop.c`, `d_main.c`, `g_game.c`) saw Chocolate Doom's `boolean` as a 1-byte `_Bool` while the others saw its 4-byte enum; `player_t` and `playeringame` then had two layouts, and the game crashed on its first tick (`P_PlayerThink`, a player with no body). Marking `<stdbool.h>` as already included, with `bool` still meaning `_Bool` for Emscripten's own declarations, leaves `true`, `false` and `__bool_true_false_are_defined` undefined, so every file uses Chocolate Doom's enum (whose code also stores -1 in a `boolean`, which a `_Bool` would turn into 1);
   - no source maps, no debug info (`-g0`) and no `SAFE_HEAP` (a debugging aid that aborts on the engine's unaligned reads), `ASSERTIONS=0`, `-O3`.
4. **The libraries** are Emscripten's ports, downloaded by Emscripten from `github.com/emscripten-ports` and `github.com/libsdl-org`: SDL2 2.32.0, SDL2_mixer 2.8.0, SDL2_net, libogg, libvorbis.
5. `autoreconf`, `configure --host=none-none-none`, `make`, then the two files are copied into `engine/`.

After a rebuild, update `engine/SHA256SUMS` (the web build refuses files that do not match it) and raise `ENGINE_VERSION` in `engine-files.mjs` and `src/runtime/version.ts` together, so devices fetch the new files instead of a cached copy.

The engine starts with `-nomusic`: its OPL music synthesiser waits on a thread that the single-threaded build does not have.
