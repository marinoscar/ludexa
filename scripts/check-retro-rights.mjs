#!/usr/bin/env node
/**
 * The Retro Adventure rights gate (#77, spec §3, RIGHTS-01).
 *
 * Ludexa never ships the original game's content (the owner's personal pack,
 * docs/decisions/retro-adventure-content.md). This gate fails when:
 *
 * 1. a tracked file, or a file in a build output, matches a restricted asset of
 *    the pinned upstream: by byte hash, or (JSON) by the hash of its parsed and
 *    re-serialised value, so re-indenting a level does not slip through;
 * 2. a restricted media type (`.mp3`, `.pal`) appears anywhere under the game;
 * 3. a file in the vendored engine (`games/retro-adventure/vendor/princejs/`)
 *    is missing from `vendor-manifest.json` or no longer matches its hash;
 * 4. a required notice is missing from `games/retro-adventure/THIRD_PARTY.md`,
 *    or a build output's engine bundle lost its license headers.
 *
 *   node scripts/check-retro-rights.mjs [--root <dir>] [--scan <dir>]...
 *   node scripts/check-retro-rights.mjs --generate <upstream assets dir>
 *
 * `--scan` adds directories that are not tracked by git (a build output:
 * apps/web/dist, the Android assets). `--generate` rewrites the denylist from a
 * local checkout of the pinned upstream's `assets/` (names and hashes only; the
 * bytes are never copied).
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

export const GAME_DIR = 'games/retro-adventure';
export const DENYLIST = `${GAME_DIR}/rights/restricted-assets.json`;
export const VENDOR_DIR = `${GAME_DIR}/vendor/princejs`;
export const VENDOR_MANIFEST = `${VENDOR_DIR}/vendor-manifest.json`;
export const THIRD_PARTY = `${GAME_DIR}/THIRD_PARTY.md`;
/** Extensions the original pack uses and Ludexa's own files never do. */
export const RESTRICTED_EXTENSIONS = ['.mp3', '.pal'];
/** Markers THIRD_PARTY.md must carry (one per notice). */
export const REQUIRED_NOTICES = [
  'oklemenz/PrinceJS',
  'ea1a97a763ac78fee5b35129e2841ef31531328e',
  'The Unlicense',
  'phaser@2.6.2',
  'MIT License',
  'Copyright (c) 2016 Photon Storm Ltd.',
  'Personal local asset pack',
];
/**
 * Headers the two engine files in a build must keep. Both are emitted unchanged
 * (Vite `?url` assets), so their first comment survives; the full MIT text of
 * Phaser is in THIRD_PARTY.md, which REQUIRED_NOTICES checks.
 */
export const BUNDLE_LICENSE_MARKERS = [
  { name: /(^|\/)retro-legacy[^/]*\.js$/, markers: ['PrinceJS', 'The Unlicense'] },
  { name: /(^|\/)phaser[^/]*\.js$/, markers: ['Phaser v2.6.2', 'Photon Storm Ltd.'] },
];

/** True for a build file that is one of the engine files. */
export const isEngineBundle = (path) => BUNDLE_LICENSE_MARKERS.some((b) => b.name.test(path.split(sep).join('/')));

export const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

/** The hash of a JSON file's value, or null when it is not JSON. */
export function jsonValueHash(bytes) {
  try {
    return sha256(JSON.stringify(JSON.parse(bytes.toString('utf8'))));
  } catch {
    return null;
  }
}

function* walk(dir) {
  if (!existsSync(dir)) return;
  for (const name of readdirSync(dir).sort()) {
    const path = join(dir, name);
    const stat = statSync(path);
    if (stat.isDirectory()) yield* walk(path);
    else if (stat.isFile()) yield path;
  }
}

function trackedFiles(root) {
  const out = execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  return out
    .split('\0')
    .filter(Boolean)
    .map((rel) => join(root, rel))
    .filter((path) => existsSync(path));
}

/**
 * Every problem the gate finds, as text (empty when clean).
 * `files` are absolute paths to check for restricted content.
 */
export function findProblems({ root, files, denylist, vendorManifest, thirdParty, bundles = [] }) {
  const problems = [];
  const bytesHashes = new Map(denylist.assets.map((a) => [a.sha256, a.path]));
  const jsonHashes = new Map(denylist.assets.filter((a) => a.jsonSha256).map((a) => [a.jsonSha256, a.path]));
  const rel = (path) => relative(root, path).split(sep).join('/');

  for (const path of files) {
    const name = rel(path);
    if (name === DENYLIST) continue;
    const lower = name.toLowerCase();
    if (lower.startsWith(`${GAME_DIR}/`) && RESTRICTED_EXTENSIONS.some((ext) => lower.endsWith(ext))) {
      problems.push(`${name}: restricted media type in the game (the original pack's ${RESTRICTED_EXTENSIONS.join('/')} files are never shipped)`);
    }
    const stat = statSync(path);
    if (stat.size === 0 || stat.size > 64 * 1024 * 1024) continue;
    const bytes = readFileSync(path);
    const hit = bytesHashes.get(sha256(bytes));
    if (hit) {
      problems.push(`${name}: identical to restricted upstream asset ${hit}`);
      continue;
    }
    if (lower.endsWith('.json') || lower.endsWith('.fnt')) {
      const valueHit = jsonHashes.get(jsonValueHash(bytes));
      if (valueHit) problems.push(`${name}: same JSON value as restricted upstream asset ${valueHit}`);
    }
  }

  if (vendorManifest) {
    const listed = new Map(vendorManifest.files.map((f) => [f.path, f.sha256]));
    const vendorRoot = join(root, VENDOR_DIR, 'upstream');
    for (const path of walk(vendorRoot)) {
      const name = relative(vendorRoot, path).split(sep).join('/');
      const want = listed.get(name);
      if (!want) problems.push(`${VENDOR_DIR}/upstream/${name}: not listed in vendor-manifest.json`);
      else if (want !== sha256(readFileSync(path))) problems.push(`${VENDOR_DIR}/upstream/${name}: does not match its vendor-manifest.json hash`);
      listed.delete(name);
    }
    for (const name of listed.keys()) problems.push(`${VENDOR_DIR}/upstream/${name}: listed in vendor-manifest.json but missing`);
  }

  if (thirdParty === null) problems.push(`${THIRD_PARTY} is missing`);
  else for (const marker of REQUIRED_NOTICES) if (!thirdParty.includes(marker)) problems.push(`${THIRD_PARTY}: missing notice "${marker}"`);

  for (const bundle of bundles) {
    const text = readFileSync(bundle, 'utf8');
    const kind = BUNDLE_LICENSE_MARKERS.find((b) => b.name.test(bundle.split(sep).join('/')));
    for (const marker of kind ? kind.markers : []) if (!text.includes(marker)) problems.push(`${rel(bundle)}: engine bundle lost its license header ("${marker}")`);
  }
  return problems;
}

/** The denylist entries for a local upstream `assets/` directory. */
export function generateDenylist(assetsDir) {
  const assets = [];
  for (const path of walk(assetsDir)) {
    const bytes = readFileSync(path);
    const name = `assets/${relative(assetsDir, path).split(sep).join('/')}`;
    const entry = { path: name, sha256: sha256(bytes) };
    if (/\.(json|fnt)$/i.test(name)) {
      const value = jsonValueHash(bytes);
      if (value) entry.jsonSha256 = value;
    }
    assets.push(entry);
  }
  return {
    description:
      'Restricted assets of oklemenz/PrinceJS@ea1a97a763ac78fee5b35129e2841ef31531328e (spec §3, #77). Names and hashes only; never the bytes. Regenerate with: node scripts/check-retro-rights.mjs --generate <upstream>/assets',
    upstream: 'oklemenz/PrinceJS@ea1a97a763ac78fee5b35129e2841ef31531328e',
    assets,
  };
}

function main(argv) {
  const args = { root: process.cwd(), scan: [] };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--root') args.root = argv[++i];
    else if (argv[i] === '--scan') args.scan.push(argv[++i]);
    else if (argv[i] === '--generate') args.generate = argv[++i];
  }
  if (args.generate) {
    const list = generateDenylist(args.generate);
    writeFileSync(join(args.root, DENYLIST), `${JSON.stringify(list, null, 2)}\n`);
    console.log(`Wrote ${DENYLIST}: ${list.assets.length} restricted assets.`);
    return 0;
  }
  const readJson = (path) => (existsSync(join(args.root, path)) ? JSON.parse(readFileSync(join(args.root, path), 'utf8')) : null);
  const denylist = readJson(DENYLIST);
  if (!denylist) {
    console.error(`${DENYLIST} is missing.`);
    return 1;
  }
  const scanned = args.scan.flatMap((dir) => [...walk(join(args.root, dir))]);
  const bundles = scanned.filter(isEngineBundle);
  const files = [...trackedFiles(args.root), ...scanned];
  const thirdPartyPath = join(args.root, THIRD_PARTY);
  const problems = findProblems({
    root: args.root,
    files,
    denylist,
    vendorManifest: readJson(VENDOR_MANIFEST),
    thirdParty: existsSync(thirdPartyPath) ? readFileSync(thirdPartyPath, 'utf8') : null,
    bundles,
  });
  if (problems.length > 0) {
    console.error(`Retro Adventure rights gate: ${problems.length} problem(s)\n- ${problems.join('\n- ')}`);
    return 1;
  }
  console.log(`Retro Adventure rights gate: ${files.length} files checked against ${denylist.assets.length} restricted assets; notices present.`);
  return 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) process.exit(main(process.argv.slice(2)));
