#!/usr/bin/env node
// Fails when the production build would load anything from another host.
//
//   npm run build --workspace=web && npm run check:offline-assets --workspace=web
//
// Ludexa is offline by design (VISION §3): every font, image, script and style
// is bundled. This scans dist/**/*.{html,js,css,webmanifest} for URLs in a
// position where the browser LOADS them (a CSS url() or @import, a src/href of
// a resource tag, an import(), fetch(), a worker, a socket, a .src/.href
// assignment, a manifest entry), so a link in an error message or a namespace
// URI is not a finding but a remote font or script is. It also checks the
// brand fonts were emitted as files of the build.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, extname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Extensions scanned. */
export const SCANNED_EXTENSIONS = ['.html', '.js', '.mjs', '.css', '.webmanifest'];

/**
 * Hosts allowed in a loading position. Empty on purpose: add a host only for a
 * reference the browser never fetches, with the reason next to it.
 */
export const ALLOWED_HOSTS = [];

const REMOTE = String.raw`(?:https?:|wss?:)?\/\/[^'"\`\s)>;,]+`;

/** [kind, pattern with the URL in group 1]. */
const PATTERNS = [
  ['css url()', new RegExp(String.raw`url\(\s*['"]?\s*(${REMOTE})`, 'gi')],
  ['css @import', new RegExp(String.raw`@import\s+(?:url\(\s*)?['"]?\s*(${REMOTE})`, 'gi')],
  [
    'resource tag',
    new RegExp(
      String.raw`<(?:link|script|img|source|iframe|audio|video|embed|track|object|image|use|input)\b[^>]*?\s(?:src|href|srcset|data|poster|xlink:href)\s*=\s*['"]?\s*(${REMOTE})`,
      'gi',
    ),
  ],
  [
    'script load',
    new RegExp(String.raw`\b(?:import|fetch|importScripts|Worker|SharedWorker|EventSource|WebSocket|sendBeacon|open)\s*\(\s*['"\`]\s*(${REMOTE})`, 'g'),
  ],
  ['static import', new RegExp(String.raw`\b(?:from|import)\s*['"\`]\s*(${REMOTE})`, 'g')],
  ['src/href assignment', new RegExp(String.raw`\.(?:src|href|srcset)\s*=\s*['"\`]\s*(${REMOTE})`, 'g')],
  ['setAttribute src/href', new RegExp(String.raw`setAttribute\(\s*['"\`](?:src|href|srcset)['"\`]\s*,\s*['"\`]\s*(${REMOTE})`, 'g')],
];

function hostOf(url) {
  try {
    return new URL(url.startsWith('//') ? `https:${url}` : url).hostname;
  } catch {
    return '';
  }
}

/**
 * The remote resource URLs in one file's text.
 *
 * @param {string} text - the file's contents.
 * @param {string} ext - its extension (`.html`, `.js`, `.css`, `.webmanifest`).
 * @param {readonly string[]} [allowedHosts] - hosts that are not findings.
 * @returns {{ kind: string, url: string }[]}
 */
export function findExternalResources(text, ext, allowedHosts = ALLOWED_HOSTS) {
  const found = [];
  const add = (kind, url) => {
    if (!allowedHosts.includes(hostOf(url))) found.push({ kind, url });
  };
  if (ext === '.webmanifest') {
    // Every URL in a manifest is something the browser loads or navigates to.
    for (const match of text.matchAll(new RegExp(String.raw`"\s*(${REMOTE})`, 'g'))) add('manifest', match[1]);
    return found;
  }
  for (const [kind, pattern] of PATTERNS) {
    for (const match of text.matchAll(pattern)) add(kind, match[1]);
  }
  return found;
}

function* walk(dir) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) yield* walk(path);
    else yield path;
  }
}

/**
 * Scans a build directory.
 *
 * @param {string} dir - the build output (apps/web/dist).
 * @returns {{ files: number, fonts: string[], findings: { file: string, kind: string, url: string }[] }}
 */
export function scanBuild(dir, allowedHosts = ALLOWED_HOSTS) {
  let files = 0;
  const fonts = [];
  const findings = [];
  for (const path of walk(dir)) {
    const ext = extname(path).toLowerCase();
    if (/\.(woff2?|ttf|otf)$/.test(ext)) fonts.push(relative(dir, path));
    if (!SCANNED_EXTENSIONS.includes(ext)) continue;
    files += 1;
    for (const finding of findExternalResources(readFileSync(path, 'utf8'), ext, allowedHosts)) {
      findings.push({ file: relative(dir, path), ...finding });
    }
  }
  return { files, fonts, findings };
}

/** The fonts the brand needs as files of the build (docs/brand/README.md, "Typography"). */
export const REQUIRED_FONTS = ['bricolage-grotesque-latin-700', 'bricolage-grotesque-latin-800', 'dm-sans-latin-400', 'dm-sans-latin-700'];

/**
 * The whole check: no remote resource, the brand fonts bundled.
 *
 * @returns {string[]} the problems; empty when the build is offline-clean.
 */
export function checkBuild(dir) {
  if (!existsSync(dir)) return [`${dir} does not exist: run the build first (npm run build --workspace=web)`];
  const { files, fonts, findings } = scanBuild(dir);
  const problems = findings.map(({ file, kind, url }) => `${file}: ${kind} loads ${url}`);
  if (files === 0) problems.push(`${dir} holds no html, js, css or manifest file`);
  for (const font of REQUIRED_FONTS) {
    if (!fonts.some((file) => file.includes(`${font}-normal`) && file.endsWith('.woff2'))) problems.push(`the build has no bundled ${font} woff2 file`);
  }
  return problems;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const dir = resolve(process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), '..', 'dist'));
  const problems = checkBuild(dir);
  if (problems.length > 0) {
    console.error(`check-no-external: ${problems.length} problem(s) in ${dir}`);
    for (const problem of problems) console.error(`  - ${problem}`);
    process.exit(1);
  }
  const { files, fonts } = scanBuild(dir);
  console.log(`check-no-external: ok, ${files} files scanned, no remote resource, ${fonts.length} bundled font files`);
}
