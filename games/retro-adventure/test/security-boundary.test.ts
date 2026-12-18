/**
 * #99 security review, pinned. The game's own code:
 * - reaches the network only through the local asset reader (same-origin, no redirects);
 * - has no socket, beacon, event stream or worker import of a remote script;
 * - imports only the game SDK, the game-packs package, React and the pinned Phaser build: never another game,
 *   the session, sync, the API client or storage of the shell.
 * A new import or network call fails here and needs a reviewed change to this list.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = join(__dirname, '..', 'src');

function* walk(dir: string): Generator<string> {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) yield* walk(path);
    else if (/\.(ts|tsx)$/.test(name)) yield path;
  }
}
const files = [...walk(SRC)].map((path) => ({ rel: relative(SRC, path).split(sep).join('/'), text: readFileSync(path, 'utf8') }));

// `@ludexa/game-packs` (#160): the pack reader and checks, pure data code with no network (its own tests prove it).
const ALLOWED_PACKAGES = ['@ludexa/game-sdk', '@ludexa/game-packs', 'react', 'phaser/build/phaser.min.js?url'];
const FETCH_ALLOWED = ['runtime/local-asset.ts'];

describe('the game code security boundary (#99)', () => {
  it('reads source files', () => {
    expect(files.length).toBeGreaterThan(20);
  });

  it('imports only the SDK, game-packs, React and the pinned Phaser build', () => {
    const bare = files.flatMap(({ rel, text }) =>
      [...text.matchAll(/(?:from\s+|import\(\s*)'([^'.][^']*)'/g)].map((m) => ({ rel, spec: m[1]! })),
    );
    expect(bare.filter((b) => !ALLOWED_PACKAGES.includes(b.spec))).toEqual([]);
  });

  it('calls fetch only in the local asset reader, same-origin and without redirects', () => {
    const callers = files.filter(({ text }) => /\bfetch\s*\(/.test(text)).map((f) => f.rel);
    expect(callers).toEqual(FETCH_ALLOWED);
    const reader = files.find((f) => f.rel === 'runtime/local-asset.ts')!.text;
    expect(reader).toMatch(/credentials:\s*'same-origin'/);
    expect(reader).toMatch(/redirect:\s*'error'/);
  });

  it('uses no other network API', () => {
    const banned = /\b(XMLHttpRequest|WebSocket|EventSource|sendBeacon|importScripts|RTCPeerConnection)\b|navigator\.serviceWorker/;
    expect(files.filter(({ text }) => banned.test(text)).map((f) => f.rel)).toEqual([]);
  });

  it('never touches the session, history or the page URL', () => {
    const banned = /\b(localStorage|sessionStorage|document\.cookie|history\.(push|replace)State|location\.(assign|replace|href\s*=))/;
    expect(files.filter(({ text }) => banned.test(text)).map((f) => f.rel)).toEqual([]);
  });
});
