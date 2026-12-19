#!/usr/bin/env bash
# Rebuilds the DOOM engine files in games/doom/engine (#170) from source, reproducibly:
# Chocolate Doom's WebAssembly port at a pinned commit, Ludexa's one patch to its build
# flags, and a pinned Emscripten. See engine/BUILD.md for what each step is and why.
#
#   games/doom/engine/build/build.sh <work-dir>
#
# Needs git, autoconf/automake and network access to github.com (the source and
# Emscripten's SDL2, SDL2_mixer, SDL2_net, Ogg and Vorbis ports). Writes
# websockets-doom.js and websockets-doom.wasm into games/doom/engine and prints their
# sha256; update engine/SHA256SUMS with them.
set -euo pipefail

UPSTREAM=https://github.com/cloudflare/doom-wasm.git
COMMIT=65e0d3a
EMSDK_VERSION=4.0.10

here=$(cd "$(dirname "$0")" && pwd)
engine=$(cd "$here/.." && pwd)
work=${1:?usage: build.sh <work-dir>}
mkdir -p "$work"
cd "$work"

[ -d emsdk ] || git clone --depth 1 https://github.com/emscripten-core/emsdk.git emsdk
(cd emsdk && ./emsdk install "$EMSDK_VERSION" && ./emsdk activate "$EMSDK_VERSION")
# shellcheck disable=SC1091
. emsdk/emsdk_env.sh

[ -d doom-wasm ] || git clone "$UPSTREAM" doom-wasm
cd doom-wasm
git checkout --force "$COMMIT"
git apply "$here/configure-ac.patch"

emconfigure autoreconf -fiv
emconfigure ./configure --host=none-none-none
emmake make clean
emmake make -j4

cp src/websockets-doom.js src/websockets-doom.wasm "$engine/"
sha256sum "$engine/websockets-doom.js" "$engine/websockets-doom.wasm"
