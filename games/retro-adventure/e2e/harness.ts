/**
 * Page harness for e2e/disposal.e2e.mjs: mounts and destroys legacy sessions in
 * one page. The pack is drawn in the page (an original one-glyph font), so no
 * content file is involved; every other asset the runtime asks for is reported
 * missing, which is what the bridge must do.
 */
import { mountLegacySession, type LegacySession } from '../src/runtime/legacy-runtime';
import { preparePack, type PackSource } from '../src/runtime/pack';
import type { LegacyEvent } from '../src/runtime/host';

async function drawnPack(): Promise<PackSource> {
  const canvas = document.createElement('canvas');
  canvas.width = 8;
  canvas.height = 8;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#fff';
  ctx.fillRect(1, 1, 6, 6);
  const png = new Uint8Array(await (await new Promise<Blob>((r) => canvas.toBlob((b) => r(b!), 'image/png'))).arrayBuffer());
  // Every printable ASCII character draws the same box: Phaser falls back to the space glyph.
  const chars = Array.from({ length: 95 }, (_, i) => `<char id="${32 + i}" x="0" y="0" width="8" height="8" xoffset="0" yoffset="0" xadvance="8" page="0"/>`).join('');
  const fnt = `<?xml version="1.0"?><font><info face="harness" size="8"/><common lineHeight="8" base="7" scaleW="8" scaleH="8" pages="1"/><pages><page id="0" file="prince_0.png"/></pages><chars count="95">${chars}</chars></font>`;
  const files = new Map<string, Uint8Array>([
    ['assets/font/prince_0.png', png],
    ['assets/font/prince.fnt', new TextEncoder().encode(fnt)],
  ]);
  return { id: 'harness', version: '1', list: () => [...files.keys()], read: async (p) => files.get(p)! };
}

const state = {
  sessions: [] as LegacySession[],
  events: [] as LegacyEvent[],
  rafActive: 0,
};

// Counts pending animation frame callbacks, to see that nothing keeps rendering after destroy.
const pendingFrames = new Set<number>();
const raf = window.requestAnimationFrame.bind(window);
const caf = window.cancelAnimationFrame.bind(window);
const syncFrames = () => {
  state.rafActive = pendingFrames.size;
};
window.requestAnimationFrame = (cb) => {
  const id = raf((t) => {
    pendingFrames.delete(id);
    syncFrames();
    cb(t);
  });
  pendingFrames.add(id);
  syncFrames();
  return id;
};
window.cancelAnimationFrame = (id) => {
  pendingFrames.delete(id);
  syncFrames();
  caf(id);
};

async function cycle(renderer: 'auto' | 'canvas', holdMs: number) {
  const host = document.getElementById('game')!;
  const container = document.createElement('div');
  host.appendChild(container);
  const pack = await preparePack(await drawnPack());
  const session = await mountLegacySession({
    container,
    pack,
    renderer,
    timed: true,
    config: { level: 1, maxHealth: 3, health: null, strength: 100, clockStarted: false, autoStart: false, entryState: 'Title' },
    input: { held: () => false, consume: () => false },
    onEvent: (e) => state.events.push(e),
  });
  await new Promise((r) => setTimeout(r, holdMs));
  const booted = session.stats().booted;
  session.pause();
  session.resume();
  session.destroy();
  session.destroy();
  pack.dispose();
  container.remove();
  return { booted, pendingTimers: session.stats().pendingTimers };
}

declare global {
  interface Window {
    harness: { cycle: typeof cycle; state: typeof state; canvases: () => number; audioContexts: () => number; audioContextsCreated: () => number };
  }
}

const contexts: AudioContext[] = [];
const NativeAudioContext = window.AudioContext;
window.AudioContext = class extends NativeAudioContext {
  constructor(options?: AudioContextOptions) {
    super(options);
    contexts.push(this);
  }
} as typeof AudioContext;

window.harness = {
  cycle,
  state,
  canvases: () => document.querySelectorAll('canvas').length,
  audioContexts: () => contexts.filter((c) => c.state !== 'closed').length,
  audioContextsCreated: () => contexts.length,
};
document.body.dataset.ready = 'true';
