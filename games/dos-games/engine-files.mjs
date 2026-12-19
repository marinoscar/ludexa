// The DOSBox engine files the web build ships (#172): js-dos's `emulators` package,
// GPL-2.0 (docs/decisions/more-classic-games.md, THIRD_PARTY.md). They are copied,
// unhashed, to `engines/js-dos/<version>/`, because the engine loads its .js and
// .wasm by these fixed names. One change is made to emulators.js: it loads the
// engine script with `eval`, which the page's Content Security Policy forbids, so
// that call is replaced by an ordinary <script> element. The change is checked to
// apply exactly once; a new engine version that moves it fails the build.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

export const ENGINE_VERSION = '8.5.3';
export const ENGINE_DIR = `engines/js-dos/${ENGINE_VERSION}`;

const EVAL_CALL = 'return eval.call(window,p),';
const SCRIPT_TAG =
  'return await new Promise((ok,no)=>{const sc=document.createElement("script");sc.src=e;sc.onload=ok;sc.onerror=no;document.head.appendChild(sc)}),';

/** emulators.js with the engine script loaded by a <script> element instead of eval. */
export function patchEmulators(source) {
  const count = source.split(EVAL_CALL).length - 1;
  if (count !== 1) throw new Error(`emulators.js: expected exactly one eval call to replace, found ${count}`);
  return source.replace(EVAL_CALL, SCRIPT_TAG);
}

/** The files to ship, as { name, bytes }; `root` is the emulators package folder. */
export function engineFiles(root = dirname(createRequire(import.meta.url).resolve('emulators/package.json'))) {
  const version = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version;
  if (version !== ENGINE_VERSION) throw new Error(`emulators ${version} is installed; the game is built for ${ENGINE_VERSION}`);
  const dist = (name) => readFileSync(join(root, 'dist', name));
  return [
    { name: 'emulators.js', bytes: Buffer.from(patchEmulators(dist('emulators.js').toString('utf8')), 'utf8') },
    ...['wdosbox.js', 'wdosbox.wasm', 'wlibzip.js', 'wlibzip.wasm'].map((name) => ({ name, bytes: dist(name) })),
    { name: 'LICENSE.txt', bytes: readFileSync(join(root, 'LICENSE')) },
  ];
}
