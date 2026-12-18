/**
 * Loads the two legacy scripts once per page (ADR §4.2): Phaser 2.6.2, a
 * library global, and the generated PrinceJS factory
 * (`window.LudexaRetroLegacy`). Both are same-origin files Vite emits with the
 * app, so they are precached and pass `script-src 'self'`. Neither script
 * starts a game: each session calls `LudexaRetroLegacy.create(Phaser, host)`
 * for a namespace of its own.
 */
import phaserUrl from 'phaser/build/phaser.min.js?url';
import runtimeUrl from '../../vendor/princejs/generated/retro-legacy-princejs.js?url';
import type { LegacyHost } from './host';

/** The PrinceJS namespace one session gets (states and the patched helpers). */
export type PrinceNamespace = Record<string, unknown> & {
  Boot: { prototype: Record<string, unknown> };
  Utils: Record<string, unknown>;
};

export interface LegacyFactory {
  /** `owner/repo@commit` of the pinned upstream. */
  readonly upstream: string;
  readonly patches: readonly string[];
  create(phaser: unknown, host: LegacyHost): PrinceNamespace;
}

export interface LegacyLibraries {
  /** The Phaser 2 library object. */
  readonly Phaser: PhaserLibrary;
  readonly factory: LegacyFactory;
}

/** The slice of the Phaser 2 library the runtime uses. */
export interface PhaserLibrary {
  readonly VERSION: string;
  readonly AUTO: number;
  readonly CANVAS: number;
  readonly WEBGL: number;
  Game: new (
    width: number,
    height: number,
    renderer: number,
    parent: HTMLElement,
    state: null,
    transparent: boolean,
    antialias: boolean,
  ) => unknown;
}

export const PHASER_VERSION = '2.6.2';

export type ScriptLoader = (url: string) => Promise<void>;

/** Adds a classic script tag and waits for it (no inline code, so CSP `script-src 'self'` holds). */
export const domScriptLoader: ScriptLoader = (url) =>
  new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = url;
    script.async = false;
    script.dataset.ludexaLegacy = 'true';
    script.onload = () => resolve();
    script.onerror = () => reject(new Error(`legacy script failed to load: ${url}`));
    document.head.appendChild(script);
  });

let loading: Promise<LegacyLibraries> | null = null;

/** Loads Phaser and the factory once; later calls share the same promise. */
export function loadLegacyLibraries(
  loader: ScriptLoader = domScriptLoader,
  scope: Record<string, unknown> = globalThis as unknown as Record<string, unknown>,
  urls: { phaser: string; runtime: string } = { phaser: phaserUrl, runtime: runtimeUrl },
): Promise<LegacyLibraries> {
  if (loading) return loading;
  loading = (async () => {
    if (!scope.Phaser) await loader(urls.phaser);
    if (!scope.LudexaRetroLegacy) await loader(urls.runtime);
    const Phaser = scope.Phaser as PhaserLibrary | undefined;
    const factory = scope.LudexaRetroLegacy as LegacyFactory | undefined;
    if (!Phaser || Phaser.VERSION !== PHASER_VERSION) {
      throw new Error(`expected Phaser ${PHASER_VERSION}, found ${Phaser ? Phaser.VERSION : 'none'}`);
    }
    if (!factory || typeof factory.create !== 'function') throw new Error('the legacy runtime factory did not load');
    return { Phaser, factory };
  })();
  loading.catch(() => {
    loading = null;
  });
  return loading;
}

/** Test hook: forget the loaded libraries. */
export function resetLegacyLibrariesForTest(): void {
  loading = null;
}

/** The slice of Phaser 2's PIXI global that keeps library-wide references. */
interface PixiGlobals {
  game?: unknown;
  CanvasPool?: { pool?: Array<{ parent: unknown }> };
}

/**
 * Phaser 2.6.2 keeps two library-wide references to a game after `destroy()`:
 * `PIXI.game` (the last game constructed) and `PIXI.CanvasPool` entries whose
 * parent is one of the game's objects (the WebGL debug canvas is never handed
 * back). Both keep the whole game, its sound manager and its AudioContext alive
 * for the life of the page. Release them; a freed pool entry is reused.
 */
/**
 * What a destroyed game's `cache` becomes: every method is a no-op. Phaser
 * 2.6.2's `decodeAudioData` callback writes to `game.cache` when it resolves,
 * which can be after the player left; without this it throws into the page.
 */
export const INERT_CACHE: unknown = new Proxy(
  {},
  {
    get: () => () => undefined,
  },
);

export function releaseGameReferences(game: object, pixi: PixiGlobals | undefined = (globalThis as { PIXI?: PixiGlobals }).PIXI): number {
  if (!pixi) return 0;
  let released = 0;
  if (pixi.game === game) {
    pixi.game = null;
    released += 1;
  }
  for (const entry of pixi.CanvasPool?.pool ?? []) {
    const parent = entry.parent as { game?: unknown } | null;
    if (parent && (parent === game || parent.game === game)) {
      entry.parent = null;
      released += 1;
    }
  }
  return released;
}
