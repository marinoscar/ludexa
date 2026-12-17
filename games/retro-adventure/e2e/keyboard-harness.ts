/**
 * Page harness for e2e/keyboard.e2e.mjs (IN-01, #86): one legacy session on
 * the practice pack, driven by the real keyboard source on a focusable stage
 * (the same wiring as the game view), with a text field and a button beside
 * it as unrelated page input. Every tick's input frame and the hero's action
 * are recorded, so the test sees what the hero received.
 */
import { assignKey, CLASSIC_BINDINGS, withWasd, type KeyBindings } from '../src/input/bindings';
import { createInputCore, type InputFrame } from '../src/input/core';
import { attachKeyboard } from '../src/input/keyboard';
import { clearInputOnLifecycle } from '../src/input/lifecycle';
import { mountLegacySession, type LegacySession } from '../src/runtime/legacy-runtime';
import { preparePack, type PackSource } from '../src/runtime/pack';
import { bundledPackSource } from '../src/runtime/assets';
import { readLocalAsset } from '../src/runtime/local-asset';
import { parsePackManifest } from '../src/content/manifest';
import type { AdventureAction, EdgeAction, LegacyEvent } from '../src/runtime/host';

async function servedPack(): Promise<PackSource> {
  const manifest = parsePackManifest(JSON.parse(new TextDecoder().decode(await readLocalAsset('/pack/pack.json'))));
  const urls = Object.fromEntries(manifest.files.map((f) => [f.path, `/pack/${f.path}`]));
  return bundledPackSource(manifest, urls);
}

interface TickRecord {
  readonly held: string[];
  readonly pressed: string[];
  readonly action: string | null;
}

const stage = document.getElementById('game')!;
stage.tabIndex = 0;
stage.setAttribute('aria-label', 'Game screen');
const field = Object.assign(document.createElement('input'), { id: 'field', type: 'text' });
const other = Object.assign(document.createElement('button'), { id: 'other', textContent: 'Other' });
document.body.append(field, other);

const core = createInputCore();
const events: LegacyEvent[] = [];
const ticks: TickRecord[] = [];
const edges: EdgeAction[] = [];
let bindings: KeyBindings = CLASSIC_BINDINGS;
let playing = false;
let paused = false;
let session: LegacySession | null = null;

const record = (frame: InputFrame) => {
  ticks.push({ held: [...frame.held].sort(), pressed: [...frame.pressed].sort(), action: session?.probe()?.action ?? null });
  if (ticks.length > 4000) ticks.splice(0, 1000);
};

attachKeyboard({ surface: stage, core, bindings: () => bindings, active: () => playing && !paused });
core.onEdge((edge) => {
  edges.push(edge);
  if (edge === 'pause') pause();
});
clearInputOnLifecycle(window, document, core, () => pause());

function pause() {
  if (!playing || paused) return;
  paused = true;
  core.suspend('pause');
  session?.pause();
}
function resume() {
  paused = false;
  core.resume();
  session?.resume();
  stage.focus();
}

async function start(level: number) {
  const pack = await preparePack(await servedPack());
  session = await mountLegacySession({
    container: stage,
    pack,
    renderer: 'auto',
    timed: true,
    config: { level, maxHealth: 3, health: null, strength: 100, clockStarted: false, autoStart: true, entryState: 'Game' },
    input: {
      held: (a) => core.held(a),
      consume: (a) => core.consume(a),
      beginTick: () => record(core.beginTick()),
    },
    onEvent: (e) => {
      events.push(e);
      if (e.type === 'levelStarted') playing = true;
    },
  });
  stage.focus();
}

declare global {
  interface Window {
    kb: {
      start: typeof start;
      events: LegacyEvent[];
      ticks: TickRecord[];
      edges: EdgeAction[];
      session: () => LegacySession | null;
      state: () => { playing: boolean; paused: boolean; focused: string };
      resume: typeof resume;
      useWasd(): void;
      bind(action: AdventureAction, slot: number, code: string): void;
      reset(): void;
      clearLog(): void;
    };
  }
}

window.kb = {
  start,
  events,
  ticks,
  edges,
  session: () => session,
  state: () => ({ playing, paused, focused: document.activeElement?.id || document.activeElement?.tagName || '' }),
  resume,
  useWasd: () => void (bindings = withWasd(bindings)),
  bind: (action, slot, code) => void (bindings = assignKey(bindings, action, slot, code).bindings),
  reset: () => void (bindings = CLASSIC_BINDINGS),
  clearLog: () => {
    ticks.length = 0;
    edges.length = 0;
  },
};
document.body.dataset.ready = 'true';
