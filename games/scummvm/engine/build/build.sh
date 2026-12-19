#!/usr/bin/env bash
# Builds ScummVM 2026.4.0's WebAssembly engine for Ludexa (#171).
# usage: build.sh <scummvm-2026.4.0 source dir> <emsdk dir> <out dir>
# Needs Emscripten 4.0.10 with the sdl3 port (SDL release-3.2.4) in its cache.
set -euo pipefail
SRC=$(cd "$1" && pwd); EMSDK_DIR=$(cd "$2" && pwd); OUT=$3
HERE=$(cd "$(dirname "$0")" && pwd)
ENGINE_VERSION=2026.4.0-1
DATA_URL="/engines/scummvm/$ENGINE_VERSION/data"
. "$EMSDK_DIR/emsdk_env.sh" >/dev/null 2>&1
cd "$SRC"
# Ludexa's one source change: a game that ends quits instead of returning to ScummVM's launcher.
if ! patch -p1 -R --dry-run -s < "$HERE/no-launcher.patch" >/dev/null 2>&1; then patch -p1 --forward < "$HERE/no-launcher.patch"; fi
emmake make clean >/dev/null 2>&1 || true
emconfigure ./configure --host=wasm32-unknown-emscripten --build=wasm32-unknown-emscripten \
  --disable-all-engines --enable-engine=sky,queen,lure,drascula \
  --disable-debug --enable-release --disable-detection-full \
  --disable-cloud --disable-libcurl --disable-sdlnet --disable-enet --disable-discord \
  --disable-freetype2 --disable-png --disable-jpeg --disable-gif --disable-vorbis --disable-ogg \
  --disable-flac --disable-mad --disable-faad --disable-zlib --disable-tts \
  --disable-fluidsynth --disable-fluidlite --disable-mt32emu --disable-sonivox --disable-timidity \
  --disable-opengl-game --disable-opengl-game-classic --disable-opengl-game-shaders --disable-tinygl \
  --disable-bink --disable-theoradec --disable-vpx --disable-lua --disable-eventrecorder \
  --disable-translation --disable-hq-scalers --disable-edge-scalers --disable-taskbar \
  --disable-readline --disable-fribidi
rm -f scummvm-conf.*
# Ludexa's three changes to the generated config.mk:
# 1. engine data is read from the engine's own folder in the app, not the site root;
# 2. Ludexa's pre/post scripts replace ScummVM's shell ones (no Web MIDI request, no options from the address);
# 3. the player starts the game itself (callMain) and writes files through FS; no debug info.
sed -i \
  -e "s#-DDATA_PATH=\\\\\"/data\\\\\"#-DDATA_PATH=\\\\\"$DATA_URL\\\\\"#" \
  -e "s#-DPLUGIN_DIRECTORY=\\\\\"/data/plugins\\\\\"#-DPLUGIN_DIRECTORY=\\\\\"$DATA_URL/plugins\\\\\"#" \
  -e "s#\$(srcdir)/dists/emscripten/custom_shell-pre.js#$HERE/pre.js#" \
  -e "s#\$(srcdir)/dists/emscripten/custom_shell-post.js#$HERE/post.js#" \
  -e "s# --shell-file \$(srcdir)/dists/emscripten/custom_shell.html##" \
  config.mk
grep -q "DATA_PATH=\\\\\"$DATA_URL" config.mk
grep -q "$HERE/pre.js" config.mk
! grep -q custom_shell config.mk
echo "LDFLAGS += -s INVOKE_RUN=0 -s EXIT_RUNTIME=1 -s EXPORTED_RUNTIME_METHODS=[ccall,lengthBytesUTF8,setValue,writeArrayToMemory,FS,callMain] -g0" >> config.mk
emmake make -j"$(nproc)"
emmake make dist-emscripten
mkdir -p "$OUT"
cp scummvm.js scummvm.wasm "$OUT/"
rm -rf "$OUT/data"; cp -r build-emscripten/data "$OUT/data"
# Keep only what the four freeware adventures and the in-game menu need, and rebuild the folder index
# the engine reads (data/index.json, a name -> size map; directories map to {}).
cd "$OUT/data"
KEEP="drascula.dat lure.dat queen.tbl sky.cpt encoding.dat scummremastered.zip"
for f in *; do
  case " $KEEP games gui-icons " in *" $f "*) ;; *) rm -rf "$f" ;; esac
done
printf '{}' > games/index.json; printf '{}' > gui-icons/index.json
{ printf '{'; sep=''; for f in $KEEP; do printf '%s"%s": %s' "$sep" "$f" "$(stat -c %s "$f")"; sep=', '; done; printf ', "games": {}, "gui-icons": {}}'; } > index.json
