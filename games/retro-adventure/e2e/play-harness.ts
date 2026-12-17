/**
 * Page harness for e2e/play.e2e.mjs: one legacy session on the practice pack,
 * with held inputs the test sets and every runtime event recorded.
 */
import { mountLegacySession, type LegacySession } from '../src/runtime/legacy-runtime';
import { preparePack, type PackSource } from '../src/runtime/pack';
import type { EdgeAction, HeldAction, LegacyEvent } from '../src/runtime/host';

/** Reads the practice pack the test server serves under /pack/ (tests only). */
async function servedPack(): Promise<PackSource> {
  const manifest = (await (await fetch('/pack/pack.json')).json()) as { contentPackId: string; contentVersion: string; files: { path: string }[] };
  return {
    id: manifest.contentPackId,
    version: manifest.contentVersion,
    list: () => manifest.files.map((f) => f.path),
    read: async (path) => new Uint8Array(await (await fetch(`/pack/${path}`)).arrayBuffer()),
  };
}

const held = new Set<HeldAction>();
const edges = new Set<EdgeAction>();
const events: LegacyEvent[] = [];
let session: LegacySession | null = null;

async function start(level: number, renderer: 'auto' | 'canvas' = 'auto') {
  const pack = await preparePack(await servedPack());
  session = await mountLegacySession({
    container: document.getElementById('game')!,
    pack,
    renderer,
    timed: true,
    config: { level, maxHealth: 3, health: null, strength: 100, clockStarted: false, autoStart: true, entryState: 'Game' },
    input: {
      held: (a) => held.has(a),
      consume: (a) => edges.delete(a),
    },
    onEvent: (e) => events.push(e),
  });
}

declare global {
  interface Window {
    play: {
      start: typeof start;
      hold(action: HeldAction, down: boolean): void;
      tap(action: EdgeAction): void;
      events: LegacyEvent[];
      session: () => LegacySession | null;
    };
  }
}

window.play = {
  start,
  hold: (action, down) => (down ? held.add(action) : held.delete(action)),
  tap: (action) => edges.add(action),
  events,
  session: () => session,
};
document.body.dataset.ready = 'true';
