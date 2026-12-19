import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { applyPatches, build, LOAD_ORDER, loadPatches, UPSTREAM_COMMIT } from '../vendor/princejs/build.mjs';

const HERE = new URL('../vendor/princejs/', import.meta.url);
const manifest = JSON.parse(readFileSync(new URL('vendor-manifest.json', HERE), 'utf8')) as {
  upstream: { commit: string };
  files: { path: string; sha256: string }[];
  outputs: { file: string; sha256: string }[];
};

describe('vendored PrinceJS', () => {
  it('is reproducible from the pinned upstream and the patch series', async () => {
    const result = (await build({ check: true })) as { stale: string[]; patches: number };
    expect(result.stale).toEqual([]);
    expect(result.patches).toBe(5);
  });

  it('pins the upstream commit and hashes every upstream file', () => {
    expect(manifest.upstream.commit).toBe(UPSTREAM_COMMIT);
    expect(manifest.files.map((f) => f.path)).toEqual(['LICENSE', ...[...LOAD_ORDER].sort()]);
    for (const f of manifest.files) {
      const bytes = readFileSync(new URL(`upstream/${f.path}`, HERE));
      expect(createHash('sha256').update(bytes).digest('hex'), f.path).toBe(f.sha256);
    }
  });

  it('refuses an edit that does not match exactly once', () => {
    const files = new Map([['src/A.js', 'a a b']]);
    expect(() => applyPatches(files, [{ id: 'p', edits: [{ file: 'src/A.js', find: 'a', replace: 'x' }] }])).toThrow('expected 1 match in src/A.js, found 2');
    expect(() => applyPatches(files, [{ id: 'p', edits: [{ file: 'src/A.js', find: 'z', replace: 'x' }] }])).toThrow('found 0');
    expect(() => applyPatches(files, [{ id: 'p', edits: [{ file: 'src/B.js', find: 'a', replace: 'x' }] }])).toThrow('does not exist');
    expect(applyPatches(files, [{ id: 'p', edits: [{ file: 'src/A.js', find: 'b', replace: '$&$1' }] }]).get('src/A.js')).toBe('a a $&$1');
  });

  it('leaves no upstream global, timer, URL, history or keyboard grab in the runtime', async () => {
    const patches = await loadPatches();
    expect(patches.map((p) => p.id)).toEqual([
      '0001-host-timers-and-dom',
      '0002-host-clock-and-progress',
      '0003-host-input-and-events',
      '0004-host-entry-state',
      '0005-host-time-limit',
    ]);
    const runtime = readFileSync(new URL('generated/retro-legacy-princejs.js', HERE), 'utf8');
    const live = runtime.replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\//g, '');
    expect(live).not.toMatch(/(^|[^.\w])setTimeout\(/m);
    expect(live).not.toMatch(/(^|[^.\w])setInterval\(/m);
    expect(live).not.toMatch(/\beval\(|new Function\(/);
    expect(live).not.toMatch(/document\.(getElementById|getElementsByTagName|querySelector)/);
    expect(live).not.toMatch(/\bfetch\(|XMLHttpRequest|WebSocket|navigator\.sendBeacon/);
    expect(live).not.toMatch(/gamepad\.start\(\)/);
    expect(live).not.toMatch(/addKey\(Phaser\.Keyboard\.(R|A|L|SPACEBAR)\)/);
    expect(live).toMatch(/root\.LudexaRetroLegacy = Object\.freeze/);
  });
});
