# Third-party software in DOS Games

## js-dos `emulators` 8.5.3 (DOSBox)

- **What:** DOSBox compiled to WebAssembly, with its loader: `wdosbox.js`, `wdosbox.wasm`, `wlibzip.js`, `wlibzip.wasm`, `emulators.js`.
- **Licence:** GNU General Public License, version 2 (GPL-2.0). The full text ships with the app at `/engines/js-dos/8.5.3/LICENSE.txt`, copied unchanged from the package.
- **Source code:** https://github.com/js-dos/emulators (npm `emulators@8.5.3`, the exact version in `package-lock.json`). DOSBox: https://www.dosbox.com.
- **Where it is:** `node_modules/emulators/dist`, copied by the web build (`apps/web/build-config/dos-engine.ts`, `engine-files.mjs`) to `engines/js-dos/8.5.3/`. It is never bundled into Ludexa's JavaScript.
- **Ludexa's one change** (`engine-files.mjs`, `patchEmulators`), in `emulators.js` only:

  ```
  - return eval.call(window,p),
  + return await new Promise((ok,no)=>{const sc=document.createElement("script");sc.src=e;sc.onload=ok;sc.onerror=no;document.head.appendChild(sc)}),
  ```

  Why: the app's Content Security Policy forbids `eval`; the same same-origin engine script is loaded by a `<script>` element instead. The engine's licence notices are unchanged.

## The test program

`test/fixtures/probe/PROBE.COM` and its source `probe.asm` were written for Ludexa and are dedicated to the public domain (CC0). No other game file is in this repository.
