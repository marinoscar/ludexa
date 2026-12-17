import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createPrecacheManifest, readPrecacheManifest, withPrecacheManifest } from '../../build-config/precache';

function build(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), 'ludexa-precache-'));
  for (const [path, body] of Object.entries(files)) {
    mkdirSync(join(dir, path, '..'), { recursive: true });
    writeFileSync(join(dir, path), body);
  }
  return dir;
}

const BUILD = {
  'index.html': '<html></html>',
  'manifest.webmanifest': '{}',
  'assets/index-abc.js': 'main',
  'assets/game-tally-def.js': 'lazy game chunk',
  'assets/dm-sans-latin-400-normal-123.woff2': 'font',
  'icons/icon-192.png': 'png',
  'sw.js': 'worker',
  'build-info.json': '{}',
  'assets/index-abc.js.map': 'map',
};

describe('the precache manifest', () => {
  it('lists every file of the build (shell, lazy chunks, fonts, icons) but the worker, the build stamp and maps', () => {
    expect(createPrecacheManifest(build(BUILD)).urls).toEqual([
      '/assets/dm-sans-latin-400-normal-123.woff2',
      '/assets/game-tally-def.js',
      '/assets/index-abc.js',
      '/icons/icon-192.png',
      '/index.html',
      '/manifest.webmanifest',
    ]);
  });

  it('versions by content: same build, same version; any changed file, a new one', () => {
    const a = createPrecacheManifest(build(BUILD)).version;
    expect(createPrecacheManifest(build(BUILD)).version).toBe(a);
    expect(createPrecacheManifest(build({ ...BUILD, 'index.html': '<html>2</html>' })).version).not.toBe(a);
    expect(createPrecacheManifest(build({ ...BUILD, 'sw.js': 'other worker' })).version).toBe(a);
  });

  it('refuses a build with no index.html (no offline shell)', () => {
    expect(() => createPrecacheManifest(build({ 'assets/a.js': 'x' }))).toThrow('index.html');
  });

  it('is prepended to /sw.js and read back', () => {
    const manifest = createPrecacheManifest(build(BUILD));
    const sw = withPrecacheManifest('console.log(1)', manifest);
    expect(readPrecacheManifest(sw)).toEqual(manifest);
    expect(readPrecacheManifest('console.log(1)')).toBeNull();
  });
});
