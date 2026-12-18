/**
 * Page harness for e2e/touch.e2e.mjs (IN-02, #87): one legacy session on the
 * practice pack inside the real on-screen controller (the same wiring as the
 * game view), so the test can touch it with several fingers at once. Every
 * tick's held set and the hero's action are recorded.
 */
import { createRoot } from 'react-dom/client';
import { createInputCore } from '../src/input/core';
import { controlsMetrics, TouchController } from '../src/input/touch-controller';
import { DEFAULT_TOUCH_LAYOUT } from '../src/input/touch-layout';
import { useControlsPlacement } from '../src/view/useControlsPlacement';
import { stageBelowPx, STAGE_RESERVED_PX } from '../src/view/stage';
import { adventureTheme } from '../src/manifest';
import { STAGE_CSS, stageBoxStyle } from '../src/view/stage';
import { mountLegacySession, type LegacySession } from '../src/runtime/legacy-runtime';
import { preparePack, type PackSource } from '../src/runtime/pack';
import { bundledPackSource } from '../src/runtime/assets';
import { readLocalAsset } from '../src/runtime/local-asset';
import { parsePackManifest } from '../src/content/manifest';
import type { LegacyEvent } from '../src/runtime/host';

async function servedPack(): Promise<PackSource> {
  const manifest = parsePackManifest(JSON.parse(new TextDecoder().decode(await readLocalAsset('/pack/pack.json'))));
  const urls = Object.fromEntries(manifest.files.map((f) => [f.path, `/pack/${f.path}`]));
  return bundledPackSource(manifest, urls);
}

interface TickRecord {
  readonly held: string[];
  readonly action: string | null;
}

const core = createInputCore();
const events: LegacyEvent[] = [];
const ticks: TickRecord[] = [];
const edges: string[] = [];
let session: LegacySession | null = null;
let enabled = true;
core.onEdge((e) => edges.push(e));

const mount = document.getElementById('game')!;
mount.style.cssText = 'width:100%;';
const root = createRoot(mount);
const stageRef: { current: HTMLDivElement | null } = { current: null };
/** The controller with the game view's own placement (#188): beside or below, whichever leaves the larger picture. */
function Harness({ live }: { live: boolean }) {
  const placement = useControlsPlacement(true, controlsMetrics(DEFAULT_TOUCH_LAYOUT, true), STAGE_RESERVED_PX - 56 + stageBelowPx(true));
  return (
    <TouchController core={core} theme={adventureTheme} enabled={live} placement={placement}>
      <div style={stageBoxStyle}>
        <style>{STAGE_CSS}</style>
        <div ref={(el) => void (stageRef.current = el)} data-adventure-stage style={{ width: '100%', aspectRatio: '8 / 5', background: '#000' }} />
      </div>
    </TouchController>
  );
}
const draw = () => root.render(<Harness live={enabled} />);
draw();

async function start(level: number) {
  await new Promise((r) => requestAnimationFrame(r));
  const pack = await preparePack(await servedPack());
  session = await mountLegacySession({
    container: stageRef.current!,
    pack,
    renderer: 'auto',
    timed: true,
    config: { level, maxHealth: 3, health: null, strength: 100, clockStarted: false, autoStart: true, entryState: 'Game' },
    input: {
      held: (a) => core.held(a),
      consume: (a) => core.consume(a),
      beginTick: () => {
        const frame = core.beginTick();
        ticks.push({ held: [...frame.held].sort(), action: session?.probe()?.action ?? null });
      },
    },
    onEvent: (e) => events.push(e),
  });
}

declare global {
  interface Window {
    tc: {
      start: typeof start;
      events: LegacyEvent[];
      ticks: TickRecord[];
      edges: string[];
      session: () => LegacySession | null;
      clearLog(): void;
      setEnabled(on: boolean): void;
    };
  }
}

window.tc = {
  start,
  events,
  ticks,
  edges,
  session: () => session,
  clearLog: () => {
    ticks.length = 0;
    edges.length = 0;
  },
  setEnabled: (on) => {
    enabled = on;
    draw();
  },
};
document.body.dataset.ready = 'true';
