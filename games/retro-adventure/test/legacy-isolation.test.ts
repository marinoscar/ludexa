// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { beforeAll, describe, expect, it } from 'vitest';
import type { LegacyFactory } from '../src/runtime/legacy';
import type { LegacyHost } from '../src/runtime/host';

const require = createRequire(import.meta.url);
type Scope = Record<string, unknown>;

/** Runs a classic script in the page's global scope (tests only; the app loads script tags). */
const runClassic = (path: string) => (0, eval)(readFileSync(path, 'utf8'));

const host = {} as LegacyHost;
let before: Set<string>;

/** jsdom has no 2D canvas; Phaser probes one while it loads. Rendering is covered by the headful test. */
function stubCanvas() {
  const ctx = new Proxy({} as Record<string | symbol, unknown>, {
    get: (target, key) => {
      if (key in target) return target[key];
      if (key === 'getImageData') return () => ({ data: new Uint8ClampedArray(4) });
      return () => {};
    },
    set: (target, key, value) => {
      target[key] = value;
      return true;
    },
  });
  HTMLCanvasElement.prototype.getContext = (() => ctx) as unknown as HTMLCanvasElement['getContext'];
}

beforeAll(() => {
  stubCanvas();
  before = new Set(Object.keys(window));
  runClassic(require.resolve('phaser/build/phaser.min.js'));
  runClassic(require.resolve('../vendor/princejs/generated/retro-legacy-princejs.js'));
});

describe('legacy runtime factory', () => {
  it('adds only the Phaser library globals (Phaser, PIXI, p2) and the factory', () => {
    const added = Object.keys(window).filter((k) => !before.has(k));
    expect(added.sort()).toEqual(['LudexaRetroLegacy', 'PIXI', 'Phaser', 'p2'].sort());
    expect((window as unknown as Scope).PrinceJS).toBeUndefined();
  });

  it('gives each session its own PrinceJS namespace', () => {
    const scope = window as unknown as Scope;
    const factory = scope.LudexaRetroLegacy as LegacyFactory;
    expect(Object.isFrozen(factory)).toBe(true);
    const a = factory.create(scope.Phaser, host);
    const b = factory.create(scope.Phaser, { ...host } as LegacyHost);
    expect(a).not.toBe(b);
    expect(a.Boot).not.toBe(b.Boot);
    expect(a.Boot.prototype).not.toBe(b.Boot.prototype);
    expect(a.host).toBe(host);
    expect(b.host).not.toBe(host);
    for (const state of ['Boot', 'Preloader', 'Game', 'Title', 'EndTitle', 'Credits', 'Cutscene']) {
      expect(typeof a[state], state).toBe('function');
    }
    expect((window as unknown as Scope).PrinceJS).toBeUndefined();
  });
});
