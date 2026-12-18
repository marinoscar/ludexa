/**
 * Page harness for e2e/resume-spike.e2e.mjs (#92): one legacy session on the
 * Practice pack, input scripted by simulation tick (so two runs see exactly the
 * same input), and a read of the running world. The spike wraps Phaser.Game in
 * this harness only, to reach the engine's objects; the product runtime is not
 * changed and exposes none of this.
 */
import { loadLegacyLibraries, type LegacyLibraries } from '../src/runtime/legacy';
import { mountLegacySession, type LegacySession } from '../src/runtime/legacy-runtime';
import { preparePack, type PackSource } from '../src/runtime/pack';
import { bundledPackSource } from '../src/runtime/assets';
import { readLocalAsset } from '../src/runtime/local-asset';
import { parsePackManifest } from '../src/content/manifest';
import type { HeldAction, LegacyEvent } from '../src/runtime/host';

type Obj = Record<string, unknown>;
type Prims = Record<string, number | boolean | string | null>;

async function servedPack(): Promise<PackSource> {
  const manifest = parsePackManifest(JSON.parse(new TextDecoder().decode(await readLocalAsset('/pack/pack.json'))));
  const urls = Object.fromEntries(manifest.files.map((f) => [f.path, `/pack/${f.path}`]));
  return bundledPackSource(manifest, urls);
}

let game: Obj | null = null;
async function capturingLibraries(): Promise<LegacyLibraries> {
  const real = await loadLegacyLibraries();
  const RealGame = (real.Phaser as unknown as Obj).Game as new (...args: unknown[]) => Obj;
  function Game(...args: unknown[]) {
    game = new RealGame(...args);
    return game;
  }
  Game.prototype = RealGame.prototype;
  const Phaser = new Proxy(real.Phaser as unknown as Obj, { get: (target, key) => (key === 'Game' ? Game : target[key as string]) });
  return { Phaser: Phaser as unknown as LegacyLibraries['Phaser'], factory: real.factory };
}

/** An object's own primitive fields: the state a snapshot could copy. */
function prims(o: unknown): Prims | null {
  if (!o || typeof o !== 'object') return null;
  const out: Prims = {};
  for (const [k, v] of Object.entries(o as Obj)) {
    if (v === null || typeof v === 'number' || typeof v === 'boolean' || typeof v === 'string') out[k] = v as Prims[string];
  }
  return out;
}

function gameState(): Obj | null {
  const states = (game?.state as Obj | undefined)?.states as Record<string, Obj> | undefined;
  return states?.Game ?? null;
}

/** Everything of the world a restore would need: the hero, enemies, every tile, the level, the Game state. */
function world() {
  const g = gameState();
  if (!g || !g.kid) return null;
  const level = (g.kid as Obj).level as Obj;
  const rooms = (level.rooms as (Obj | undefined)[]) ?? [];
  const tiles: Record<string, Prims | null> = {};
  rooms.forEach((room, r) => {
    ((room?.tiles as unknown[]) ?? []).forEach((tile, i) => {
      tiles[`${r}:${i}`] = prims(tile);
    });
  });
  return {
    kid: prims(g.kid),
    enemies: ((g.enemies as unknown[]) ?? []).map(prims),
    tiles,
    level: prims(level),
    game: prims(g),
    pendingTimers: session?.stats().pendingTimers ?? 0,
  };
}

const held = new Set<HeldAction>();
let script: [number, HeldAction, boolean][] = [];
let tick = 0;
let recordFrom = 0;
let recordTo = 0;
const trace: { tick: number; world: ReturnType<typeof world> }[] = [];
const snapshots: Record<number, ReturnType<typeof world>> = {};
let snapshotAt: number[] = [];
const events: LegacyEvent[] = [];
let session: LegacySession | null = null;

async function start(level: number, options: { script: [number, HeldAction, boolean][]; recordFrom: number; recordTo: number; snapshotAt?: number[] }) {
  script = options.script;
  recordFrom = options.recordFrom;
  recordTo = options.recordTo;
  snapshotAt = options.snapshotAt ?? [];
  tick = 0;
  trace.length = 0;
  held.clear();
  const pack = await preparePack(await servedPack());
  session = await mountLegacySession({
    container: document.getElementById('game')!,
    pack,
    libraries: await capturingLibraries(),
    timed: false,
    config: { level, maxHealth: 3, health: null, strength: 100, clockStarted: false, autoStart: true, entryState: 'Game' },
    input: {
      held: (a) => held.has(a),
      consume: () => false,
      beginTick() {
        // The world as the previous tick left it, then this tick's scripted input.
        if (tick >= recordFrom && tick <= recordTo) trace.push({ tick, world: world() });
        if (snapshotAt.includes(tick)) snapshots[tick] = structuredClone(world());
        for (const [at, action, down] of script) if (at === tick) {
          if (down) held.add(action);
          else held.delete(action);
        }
        tick += 1;
      },
    },
    onEvent: (e) => events.push(e),
  });
}

/**
 * The prototype restore: copy a snapshot's primitive fields back into the running
 * world's objects (hero, enemies, tiles, level, Game state) and continue the input
 * script from the snapshot's tick.
 */
function restore(at: number, snap: NonNullable<ReturnType<typeof world>>) {
  const g = gameState();
  if (!g) return { ok: false, refused: ['no Game state'] };
  const refused: string[] = [];
  const assign = (target: unknown, values: Prims | null, where: string) => {
    if (!target || !values) return;
    for (const [k, v] of Object.entries(values)) {
      try {
        (target as Obj)[k] = v;
      } catch {
        refused.push(`${where}.${k}`);
      }
    }
  };
  assign(g, snap.game, 'game');
  assign(g.kid, snap.kid, 'kid');
  ((g.enemies as unknown[]) ?? []).forEach((e, i) => assign(e, snap.enemies[i] ?? null, `enemy${i}`));
  const level = (g.kid as Obj).level as Obj;
  assign(level, snap.level, 'level');
  const rooms = (level.rooms as (Obj | undefined)[]) ?? [];
  for (const [key, values] of Object.entries(snap.tiles)) {
    const [r, i] = key.split(':').map(Number);
    assign(((rooms[r!]?.tiles as unknown[]) ?? [])[i!], values, `tile${key}`);
  }
  held.clear();
  for (const [t, action, down] of script) if (t < at) {
    if (down) held.add(action);
    else held.delete(action);
  }
  tick = at;
  trace.length = 0;
  return { ok: true, refused };
}

declare global {
  interface Window {
    spike: {
      start: typeof start;
      restore: typeof restore;
      trace: typeof trace;
      snapshots: typeof snapshots;
      tick: () => number;
      world: typeof world;
      events: LegacyEvent[];
      destroy: () => void;
    };
  }
}

window.spike = {
  start,
  restore,
  trace,
  snapshots,
  tick: () => tick,
  world,
  events,
  destroy: () => {
    session?.destroy();
    session = null;
    game = null;
  },
};
document.body.dataset.ready = 'true';
