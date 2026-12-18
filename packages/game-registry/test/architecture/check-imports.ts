/**
 * The dependency rules of VISION §5.1, as a checker over source files:
 *
 * - `packages/game-sdk/src` imports no other Ludexa package, no game, no app,
 *   no platform or API client (`@marinoscar/*`, `@app/*`, HTTP libraries) and no
 *   Android code, and calls no network API.
 * - `games/<a>/src` never imports another game (by package name or by path),
 *   only the shared packages (`@ludexa/game-sdk`, `game-ui`, `game-packs`), never
 *   the registry, an app, a platform package or Android code, and calls no
 *   network API.
 *
 * Imports are read with the TypeScript compiler's own pre-processor
 * (`ts.preProcessFile`): static, dynamic, `export ... from` and `require`.
 */
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, relative, resolve, dirname, sep } from 'node:path';
import ts from 'typescript';

/** Ludexa packages named `@ludexa/game-*` that every game may use: they are not games. */
const SHARED_GAME_PACKAGES = new Set(['sdk', 'ui', 'packs']);

export interface Violation {
  /** Path relative to the root, with `/`. */
  readonly file: string;
  readonly specifier: string;
  readonly rule: string;
}

const SOURCE = /\.(ts|tsx|mts|cts|js|jsx|mjs|cjs)$/;
const HTTP_CLIENTS = ['axios', 'ky', 'got', 'node-fetch', 'undici', 'superagent', 'ofetch', 'cross-fetch'];
const NETWORK_CALL = /\b(fetch|XMLHttpRequest|WebSocket|EventSource)\s*\(|\bnew\s+(XMLHttpRequest|WebSocket|EventSource)\b|\bsendBeacon\s*\(/;

function listSources(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) {
      if (name !== 'node_modules') out.push(...listSources(full));
    } else if (SOURCE.test(name)) {
      out.push(full);
    }
  }
  return out;
}

/** Every module specifier a file imports. */
export function importsOf(text: string): string[] {
  const info = ts.preProcessFile(text, true, true);
  return info.importedFiles.map((f) => f.fileName);
}

/** Text with comments and string contents blanked, for the network-call scan. */
function codeOnly(text: string): string {
  const scanner = ts.createScanner(ts.ScriptTarget.Latest, false, ts.LanguageVariant.JSX, text);
  let out = '';
  for (let kind = scanner.scan(); kind !== ts.SyntaxKind.EndOfFileToken; kind = scanner.scan()) {
    const tokenText = scanner.getTokenText();
    const blank =
      kind === ts.SyntaxKind.SingleLineCommentTrivia ||
      kind === ts.SyntaxKind.MultiLineCommentTrivia ||
      kind === ts.SyntaxKind.StringLiteral ||
      kind === ts.SyntaxKind.NoSubstitutionTemplateLiteral;
    out += blank ? ' ' : tokenText;
  }
  return out;
}

const isAndroid = (spec: string): boolean =>
  /(^|[/@])android([/-]|$)/i.test(spec) || spec.startsWith('@capacitor/') || spec.startsWith('react-native');
const isHttpClient = (spec: string): boolean => HTTP_CLIENTS.some((c) => spec === c || spec.startsWith(`${c}/`));

function relPath(root: string, file: string): string {
  return relative(root, file).split(sep).join('/');
}

/** The repository-relative path an import points at, for relative specifiers. */
function targetOf(root: string, file: string, spec: string): string | null {
  if (!spec.startsWith('.')) return null;
  return relPath(root, resolve(dirname(file), spec));
}

function checkCommon(root: string, file: string, text: string, spec: string, out: Violation[]): void {
  const f = relPath(root, file);
  const target = targetOf(root, file, spec);
  if (spec.startsWith('@marinoscar/')) out.push({ file: f, specifier: spec, rule: 'no platform or API client package' });
  if (spec.startsWith('@app/')) out.push({ file: f, specifier: spec, rule: 'no app package' });
  if (isHttpClient(spec)) out.push({ file: f, specifier: spec, rule: 'no HTTP client' });
  if (isAndroid(spec)) out.push({ file: f, specifier: spec, rule: 'no Android code' });
  if (target !== null && (target.startsWith('apps/') || target === 'apps')) {
    out.push({ file: f, specifier: spec, rule: 'no import from apps/' });
  }
  void text;
}

/**
 * The one scoped exception (#81): Retro Adventure's local asset reader may call
 * `fetch(` to read files the build shipped next to the app. It refuses any URL
 * that is not a same-origin path before a request exists (its own unit tests
 * prove the refusals). Every other network API stays forbidden there too.
 */
export const LOCAL_ASSET_READERS: ReadonlySet<string> = new Set(['games/retro-adventure/src/runtime/local-asset.ts']);
const FETCH_ONLY = /^fetch\s*\($/;

function checkNetwork(root: string, file: string, text: string, out: Violation[]): void {
  const f = relPath(root, file);
  const code = codeOnly(text);
  const pattern = new RegExp(NETWORK_CALL.source, 'g');
  for (const match of code.matchAll(pattern)) {
    if (LOCAL_ASSET_READERS.has(f) && FETCH_ONLY.test(match[0].trim())) continue;
    out.push({ file: f, specifier: match[0].trim(), rule: 'no network call' });
    return;
  }
}

/** Check the SDK and every game under `root`. Returns every violation found. */
export function checkArchitecture(root: string): Violation[] {
  const out: Violation[] = [];

  for (const file of listSources(join(root, 'packages/game-sdk/src'))) {
    const text = readFileSync(file, 'utf8');
    const f = relPath(root, file);
    for (const spec of importsOf(text)) {
      checkCommon(root, file, text, spec, out);
      if (spec.startsWith('@ludexa/')) out.push({ file: f, specifier: spec, rule: 'the SDK imports no Ludexa package or game' });
      const target = targetOf(root, file, spec);
      if (target !== null && !target.startsWith('packages/game-sdk/')) {
        out.push({ file: f, specifier: spec, rule: 'the SDK imports nothing outside itself by path' });
      }
    }
    checkNetwork(root, file, text, out);
  }

  const gamesDir = join(root, 'games');
  const games = existsSync(gamesDir) ? readdirSync(gamesDir).filter((n) => statSync(join(gamesDir, n)).isDirectory()) : [];
  for (const game of games) {
    for (const file of listSources(join(gamesDir, game, 'src'))) {
      const text = readFileSync(file, 'utf8');
      const f = relPath(root, file);
      for (const spec of importsOf(text)) {
        checkCommon(root, file, text, spec, out);
        const other = /^@ludexa\/game-([a-z0-9-]+)/.exec(spec)?.[1];
        if (other !== undefined && other !== game) {
          if (other === 'registry') out.push({ file: f, specifier: spec, rule: 'a game never imports the registry' });
          else if (!SHARED_GAME_PACKAGES.has(other)) out.push({ file: f, specifier: spec, rule: 'games do not import each other' });
        }
        const target = targetOf(root, file, spec);
        if (target !== null && target.startsWith('games/') && !target.startsWith(`games/${game}/`) && target !== `games/${game}`) {
          out.push({ file: f, specifier: spec, rule: 'games do not import each other' });
        }
      }
      checkNetwork(root, file, text, out);
    }
  }
  return out;
}
