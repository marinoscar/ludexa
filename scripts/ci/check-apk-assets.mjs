#!/usr/bin/env node
// OFF-08 (#11): the APK carries the whole web app and nothing it needs is remote.
//
//   node scripts/ci/check-apk-assets.mjs <app.apk> [apps/web/dist]
//
// Reads the APK (a zip) with no extra dependency and checks:
//   1. the complete asset manifest: every file of the web build (apps/web/dist) is packaged
//      under assets/web/ with the same bytes;
//   2. the reference closure: every file the packaged index.html, scripts, styles and the web
//      manifest reference by a local path (a script or module preload, a static or dynamic
//      import, Vite's preload list, a CSS url(), an icon) is in the APK, so a removed game
//      chunk, style, font or image fails here instead of on a phone with no network;
//   3. no required remote resource and the brand fonts bundled, by running the web build's
//      own offline scan (apps/web/scripts/check-no-external.mjs) over the packaged files;
//   4. the build stamp (build-info.json) is packaged and names the registered games.
// Exit code 1 with one line per problem; 0 with a summary.
import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, posix, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateRawSync } from 'node:zlib';

import { checkBuild } from '../../apps/web/scripts/check-no-external.mjs';

/** Where the Android build packages apps/web/dist (apps/android/app/build.gradle.kts, copyWebBuild). */
export const WEB_PREFIX = 'assets/web/';

const EOCD = 0x06054b50;
const CENTRAL = 0x02014b50;
const LOCAL = 0x04034b50;

/**
 * The entries of a zip archive (an APK), each with a reader of its bytes.
 *
 * @param {Buffer} zip
 * @returns {Map<string, () => Buffer>}
 */
export function readZip(zip) {
  let eocd = -1;
  for (let i = zip.length - 22; i >= Math.max(0, zip.length - 22 - 0xffff); i -= 1) {
    if (zip.readUInt32LE(i) === EOCD) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error('not a zip archive (no end of central directory record)');
  const count = zip.readUInt16LE(eocd + 10);
  let at = zip.readUInt32LE(eocd + 16);
  const entries = new Map();
  for (let n = 0; n < count; n += 1) {
    if (zip.readUInt32LE(at) !== CENTRAL) throw new Error(`corrupt central directory at ${at}`);
    const method = zip.readUInt16LE(at + 10);
    const compressedSize = zip.readUInt32LE(at + 20);
    const nameLength = zip.readUInt16LE(at + 28);
    const extraLength = zip.readUInt16LE(at + 30);
    const commentLength = zip.readUInt16LE(at + 32);
    const localOffset = zip.readUInt32LE(at + 42);
    const name = zip.toString('utf8', at + 46, at + 46 + nameLength);
    at += 46 + nameLength + extraLength + commentLength;
    if (name.endsWith('/')) continue;
    entries.set(name, () => {
      if (zip.readUInt32LE(localOffset) !== LOCAL) throw new Error(`corrupt local header for ${name}`);
      const start = localOffset + 30 + zip.readUInt16LE(localOffset + 26) + zip.readUInt16LE(localOffset + 28);
      const data = zip.subarray(start, start + compressedSize);
      if (method === 0) return Buffer.from(data);
      if (method === 8) return inflateRawSync(data);
      throw new Error(`${name}: unsupported compression method ${method}`);
    });
  }
  return entries;
}

function* walk(dir) {
  for (const name of readdirSync(dir).sort()) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) yield* walk(path);
    else yield path;
  }
}

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

/** Extensions of files a page loads by a local path. */
const LOADED = 'js|mjs|css|woff2?|ttf|otf|png|svg|jpe?g|webp|gif|ico|avif|mp3|ogg|wav|m4a|webm|mp4|json|webmanifest|wasm';
/** A local path in a quote or a CSS url(): `/x`, `./x`, `../x` or Vite's root-relative `assets/x`. */
const LOCAL_REF = new RegExp(String.raw`(?:["'\`(]|url\(\s*["']?)((?:\.{1,2}\/|\/(?!\/)|assets\/)[A-Za-z0-9_@~./-]+\.(?:${LOADED}))(?=["'\`)?#])`, 'g');

/**
 * Built files whose path-like strings are not references the page loads (Retro Adventure,
 * epic #75). Both are classic scripts that import nothing:
 * - the legacy runtime names content-pack keys (`assets/...`); the loader bridge answers
 *   them from the prepared pack in memory and the resolver refuses anything else (#81);
 * - Phaser 2.6.2's build bundles the p2 physics library with its browserify module ids
 *   and its own package.json metadata (`./src/p2.js`, `../package.json`), never fetched.
 */
export const NOT_REFERENCE_FILES = [/^assets\/retro-legacy-princejs-[A-Za-z0-9_-]+\.js$/, /^assets\/phaser\.min-[A-Za-z0-9_-]+\.js$/];

/**
 * The local paths one packaged file references, resolved against the web root (no leading `/`).
 *
 * @param {string} file - the referencing file, relative to the web root (`assets/index-x.js`).
 * @param {string} text - its contents.
 * @returns {string[]}
 */
export function localReferences(file, text) {
  if (NOT_REFERENCE_FILES.some((re) => re.test(file))) return [];
  const refs = new Set();
  for (const match of text.matchAll(LOCAL_REF)) {
    const ref = match[1];
    let path;
    if (ref.startsWith('/')) path = ref.slice(1);
    else if (ref.startsWith('assets/')) path = ref; // Vite's preload list is relative to the base
    else path = posix.normalize(posix.join(posix.dirname(file), ref));
    if (!path.startsWith('..')) refs.add(path);
  }
  return [...refs];
}

/**
 * The whole OFF-08 check.
 *
 * @param {{ apk: Buffer, distDir: string }} input
 * @returns {{ problems: string[], packaged: number, references: number, games: string[], scanned: number }}
 */
export function checkApkAssets({ apk, distDir }) {
  const problems = [];
  const entries = readZip(apk);
  const web = new Map([...entries].filter(([name]) => name.startsWith(WEB_PREFIX)).map(([name, read]) => [name.slice(WEB_PREFIX.length), read]));
  if (web.size === 0) problems.push(`the APK has no ${WEB_PREFIX} files: the web build was not packaged`);

  // 1. The complete asset manifest.
  let distFiles = 0;
  for (const path of walk(distDir)) {
    distFiles += 1;
    const rel = relative(distDir, path).split(sep).join('/');
    const read = web.get(rel);
    if (!read) problems.push(`missing from the APK: ${WEB_PREFIX}${rel}`);
    else if (sha256(read()) !== sha256(readFileSync(path))) problems.push(`differs from the web build: ${WEB_PREFIX}${rel}`);
  }
  if (distFiles === 0) problems.push(`${distDir} is empty: build the web app first`);

  // 2. The reference closure, from index.html through every referenced script and style.
  if (!web.has('index.html')) problems.push(`missing from the APK: ${WEB_PREFIX}index.html`);
  let references = 0;
  const seen = new Set();
  const queue = ['index.html', 'manifest.webmanifest'].filter((f) => web.has(f));
  while (queue.length > 0) {
    const file = queue.shift();
    if (seen.has(file)) continue;
    seen.add(file);
    if (!/\.(html|js|mjs|css|webmanifest)$/.test(file)) continue;
    for (const ref of localReferences(file, web.get(file)().toString('utf8'))) {
      references += 1;
      if (!web.has(ref)) problems.push(`${WEB_PREFIX}${file} references /${ref}, which is not in the APK`);
      else if (!seen.has(ref)) queue.push(ref);
    }
  }

  // 3. No remote resource, brand fonts bundled: the web build's own scan, over the packaged bytes.
  const scratch = mkdtempSync(join(tmpdir(), 'ludexa-apk-web-'));
  let scanned = 0;
  try {
    for (const [rel, read] of web) {
      const out = join(scratch, ...rel.split('/'));
      mkdirSync(dirname(out), { recursive: true });
      writeFileSync(out, read());
      scanned += 1;
    }
    if (scanned > 0) for (const problem of checkBuild(scratch)) problems.push(`APK ${WEB_PREFIX}: ${problem.split(scratch).join('')}`);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }

  // 4. The build stamp and the games it registers.
  let games = [];
  const info = web.get('build-info.json');
  if (!info) problems.push(`missing from the APK: ${WEB_PREFIX}build-info.json (the web build stamp)`);
  else {
    try {
      const parsed = JSON.parse(info().toString('utf8'));
      games = Array.isArray(parsed.games) ? parsed.games : [];
      if (games.length === 0) problems.push('build-info.json lists no registered game');
    } catch {
      problems.push('build-info.json is not JSON');
    }
  }

  return { problems, packaged: web.size, references, games, scanned };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [apkArg, distArg] = process.argv.slice(2);
  if (!apkArg) {
    console.error('usage: check-apk-assets.mjs <app.apk> [apps/web/dist]');
    process.exit(2);
  }
  const distDir = resolve(distArg ?? join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'apps', 'web', 'dist'));
  const result = checkApkAssets({ apk: readFileSync(resolve(apkArg)), distDir });
  if (result.problems.length > 0) {
    console.error(`check-apk-assets: ${result.problems.length} problem(s) in ${apkArg}`);
    for (const problem of result.problems) console.error(`  - ${problem}`);
    process.exit(1);
  }
  console.log(
    `check-apk-assets: ok, ${result.packaged} web files packaged (all of ${distDir}), ` +
      `${result.references} local references resolved, no remote resource, games: ${result.games.join(', ')}`,
  );
}
