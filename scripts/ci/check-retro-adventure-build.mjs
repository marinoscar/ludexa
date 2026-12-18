#!/usr/bin/env node
// #97: Retro Adventure's offline packaging gate.
//
//   node scripts/ci/check-retro-adventure-build.mjs <apps/web/dist> [--apk app.apk] [--report out.json]
//
// The asset manifest is the practice pack's own pack.json (games/retro-adventure/fixtures/pack-original),
// a deterministic list of every file with its size and SHA-256. This gate checks, against what the
// build actually wrote:
//   1. the pack on disk: every listed file exists with exactly the listed case, size and hash
//      (a case slip that works on a case-insensitive disk fails on Android's asset store);
//   2. the web build: every pack file is in dist, as an emitted file with the same bytes or inlined
//      into a chunk as a data URL; the legacy engine (Phaser and the vendored runtime), the game's
//      view chunk and the pack import worker are emitted;
//   3. the PWA precache list (sw.js): every one of those emitted files is precached, so the game plays
//      after the first load with no network;
//   4. with --apk: every one of them is packaged under assets/web/ with the same bytes;
//   5. a size report: the game's own footprint against RETRO_BUDGET_BYTES, the APK against
//      MAX_APK_BYTES (EAB's upload limit).
// Exit code 1 with one line per problem; 0 with the report. Personal-pack bytes are never read here:
// only the cleared practice pack is part of a build.
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import { MAX_APK_BYTES } from '@marinoscar/platform-contract/android-app';

import { readZip, WEB_PREFIX } from './check-apk-assets.mjs';

const ROOT = resolve(fileURLToPath(new URL('../..', import.meta.url)));

/** The practice pack the build bundles (games/retro-adventure/src/content/bundled.ts). */
export const PACK_DIR = join(ROOT, 'games/retro-adventure/fixtures/pack-original');

/** The game's own share of the build: engine, view, worker and practice pack. Raise it in a reviewed PR. */
export const RETRO_BUDGET_BYTES = 4 * 1024 * 1024;

/** The emitted chunks the game cannot start or import without. */
export const REQUIRED_CHUNKS = [
  { role: 'engine (Phaser 2.6.2)', pattern: /^assets\/phaser\.min-[A-Za-z0-9_-]+\.js$/ },
  { role: 'engine (vendored runtime)', pattern: /^assets\/retro-legacy-princejs-[A-Za-z0-9_-]+\.js$/ },
  { role: 'pack import worker', pattern: /^assets\/import\.worker-[A-Za-z0-9_-]+\.js$/ },
];

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

function* walk(dir) {
  for (const name of readdirSync(dir).sort()) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) yield* walk(path);
    else yield path;
  }
}

function listFiles(dir) {
  return [...walk(dir)].map((path) => relative(dir, path).split(sep).join('/'));
}

/** The precache URL list of a built sw.js, or null when it has none. */
export function precacheUrls(swText) {
  const match = /__LUDEXA_PRECACHE__\s*=\s*(\{.*?\})\s*;?\s*(?:\n|$)/s.exec(swText);
  if (!match) return null;
  try {
    const parsed = JSON.parse(match[1]);
    return Array.isArray(parsed.urls) ? parsed.urls : null;
  } catch {
    return null;
  }
}

/**
 * Runs the checks. Returns the problems (empty when green) and the size report.
 *
 * @param {{ distDir: string, packDir?: string, apk?: string, budget?: number, maxApk?: number }} options
 */
export function checkRetroAdventureBuild({ distDir, packDir = PACK_DIR, apk, budget = RETRO_BUDGET_BYTES, maxApk = MAX_APK_BYTES }) {
  const problems = [];
  const required = new Set(); // dist paths the game needs, emitted as files

  // 1. The pack on disk.
  const manifestBytes = readFileSync(join(packDir, 'pack.json'));
  const manifest = JSON.parse(manifestBytes.toString('utf8'));
  const onDisk = new Set(listFiles(packDir));
  const lowerOnDisk = new Map([...onDisk].map((path) => [path.toLowerCase(), path]));
  const files = Array.isArray(manifest.files) ? manifest.files : [];
  if (files.length === 0) problems.push('pack.json lists no files');
  let packBytes = manifestBytes.length;
  for (const file of files) {
    if (!onDisk.has(file.path)) {
      const other = lowerOnDisk.get(String(file.path).toLowerCase());
      problems.push(other ? `pack: ${file.path} is ${other} on disk (case differs)` : `pack: ${file.path} is listed but missing`);
      continue;
    }
    const bytes = readFileSync(join(packDir, file.path));
    packBytes += bytes.length;
    if (bytes.length !== file.bytes) problems.push(`pack: ${file.path} is ${bytes.length} bytes, pack.json says ${file.bytes}`);
    if (sha256(bytes) !== file.sha256) problems.push(`pack: ${file.path} does not match its SHA-256 in pack.json`);
  }

  // 2. The web build.
  const distFiles = listFiles(distDir);
  const bySha = new Map();
  const sizes = new Map();
  for (const rel of distFiles) {
    const bytes = readFileSync(join(distDir, rel));
    sizes.set(rel, bytes.length);
    const digest = sha256(bytes);
    if (!bySha.has(digest)) bySha.set(digest, rel);
  }
  const chunkTexts = distFiles.filter((rel) => rel.endsWith('.js') && rel !== 'sw.js').map((rel) => [rel, readFileSync(join(distDir, rel), 'utf8')]);
  const inlined = (bytes) => {
    const encoded = `;base64,${bytes.toString('base64')}`;
    return chunkTexts.find(([, text]) => text.includes(encoded))?.[0] ?? null;
  };
  const packInDist = { emitted: 0, inlined: 0 };
  const placeFile = (label, bytes) => {
    const rel = bySha.get(sha256(bytes));
    if (rel) {
      required.add(rel);
      packInDist.emitted += 1;
      return rel;
    }
    const chunk = inlined(bytes);
    if (chunk) {
      required.add(chunk);
      packInDist.inlined += 1;
      return chunk;
    }
    problems.push(`dist: ${label} is not in the web build`);
    return null;
  };
  const manifestRel = placeFile('pack.json', manifestBytes);
  for (const file of files) {
    if (!onDisk.has(file.path)) continue;
    placeFile(file.path, readFileSync(join(packDir, file.path)));
  }
  const chunks = {};
  for (const { role, pattern } of REQUIRED_CHUNKS) {
    const found = distFiles.filter((rel) => pattern.test(rel));
    if (found.length === 0) problems.push(`dist: no ${role} chunk (${pattern})`);
    for (const rel of found) required.add(rel);
    chunks[role] = found;
  }
  // The view chunk is the one that loads the practice pack's manifest.
  const manifestName = manifestRel ? manifestRel.split('/').pop() : null;
  const view = manifestName ? chunkTexts.filter(([rel, text]) => rel.startsWith('assets/') && text.includes(manifestName)).map(([rel]) => rel) : [];
  if (manifestRel && view.length === 0) problems.push('dist: no chunk loads the practice pack (the game view chunk is missing)');
  for (const rel of view) required.add(rel);
  chunks['game view'] = view;

  // 3. The PWA precache list.
  let urls = null;
  if (distFiles.includes('sw.js')) urls = precacheUrls(readFileSync(join(distDir, 'sw.js'), 'utf8'));
  if (!urls) problems.push('sw.js: no precache list');
  else {
    const precached = new Set(urls);
    for (const rel of [...required].sort()) if (!precached.has(`/${rel}`)) problems.push(`sw.js: /${rel} is not precached`);
  }

  // 4. The APK.
  let apkBytes = null;
  if (apk) {
    const zip = readFileSync(apk);
    apkBytes = zip.length;
    const entries = readZip(zip);
    for (const rel of [...required].sort()) {
      const read = entries.get(`${WEB_PREFIX}${rel}`);
      if (!read) problems.push(`apk: ${WEB_PREFIX}${rel} is missing`);
      else if (sha256(read()) !== sha256(readFileSync(join(distDir, rel)))) problems.push(`apk: ${WEB_PREFIX}${rel} differs from the web build`);
    }
    if (apkBytes > maxApk) problems.push(`apk: ${apkBytes} bytes is over the ${maxApk}-byte upload limit`);
  }

  // 5. Sizes.
  const sum = (list) => list.reduce((total, rel) => total + (sizes.get(rel) ?? 0), 0);
  const requiredList = [...required].sort();
  const footprint = sum(requiredList);
  if (footprint > budget) problems.push(`size: the game's files are ${footprint} bytes, over the ${budget}-byte budget`);
  const report = {
    pack: { id: manifest.contentPackId, version: manifest.contentVersion, files: files.length, bytesOnDisk: packBytes, ...packInDist },
    chunks: Object.fromEntries(Object.entries(chunks).map(([role, list]) => [role, list.map((rel) => ({ path: rel, bytes: sizes.get(rel) }))])),
    gameBytes: footprint,
    budgetBytes: budget,
    distBytes: sum(distFiles),
    precached: urls ? urls.length : 0,
    apkBytes,
    maxApkBytes: maxApk,
    requiredFiles: requiredList.length,
  };
  return { problems, report };
}

const mib = (bytes) => `${(bytes / 1024 / 1024).toFixed(2)} MiB`;

function main(argv) {
  const args = [...argv];
  const take = (flag) => {
    const at = args.indexOf(flag);
    if (at < 0) return undefined;
    const [, value] = args.splice(at, 2);
    return value;
  };
  const apk = take('--apk');
  const reportPath = take('--report');
  const [distDir = join(ROOT, 'apps/web/dist')] = args;
  const { problems, report } = checkRetroAdventureBuild({ distDir: resolve(distDir), apk: apk && resolve(apk) });
  if (reportPath) writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`);
  if (problems.length) {
    for (const problem of problems) console.error(`retro-adventure build: ${problem}`);
    process.exit(1);
  }
  console.log(`retro-adventure build: OK, ${report.requiredFiles} files in the build and the precache${apk ? ' and the APK' : ''}`);
  console.log(`  practice pack ${report.pack.id} ${report.pack.version}: ${report.pack.files} files, ${report.pack.emitted} emitted, ${report.pack.inlined} inlined`);
  console.log(`  game footprint ${mib(report.gameBytes)} of a ${mib(report.budgetBytes)} budget; web build ${mib(report.distBytes)}`);
  if (report.apkBytes !== null) console.log(`  APK ${mib(report.apkBytes)} of the ${mib(report.maxApkBytes)} upload limit`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main(process.argv.slice(2));
