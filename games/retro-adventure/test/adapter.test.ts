import { describe, expect, it, vi } from 'vitest';
import { createAdventureRuntime, type StartOptions } from '../src/runtime/adapter';
import type { LegacyEvent } from '../src/runtime/host';
import type { LegacySession, MountOptions } from '../src/runtime/legacy-runtime';
import type { PreparedPack } from '../src/runtime/pack';
import type { RuntimeEvent } from '../src/runtime/runtime-events';

interface FakeSession extends LegacySession {
  readonly options: MountOptions;
  fire(event: LegacyEvent): void;
  destroyCalls: number;
}

function fakeMount() {
  const sessions: FakeSession[] = [];
  const gates: Array<() => void> = [];
  let hold = false;
  const mount = vi.fn(async (options: MountOptions): Promise<LegacySession> => {
    if (hold) await new Promise<void>((r) => gates.push(r));
    let paused = false;
    let destroyed = false;
    const s: FakeSession = {
      options,
      destroyCalls: 0,
      clock: { elapsedMs: () => 1234, running: true, started: true, start() {}, stop() {}, tick() {} },
      get paused() {
        return paused;
      },
      get destroyed() {
        return destroyed;
      },
      pause: () => (paused = true),
      resume: () => (paused = false),
      restartLevel: vi.fn(),
      setAudio: vi.fn(),
      unlockAudio: vi.fn(),
      audioState: () => 'running' as const,
      renderer: () => 'webgl' as const,
      destroy() {
        s.destroyCalls += 1;
        destroyed = true;
      },
      stats: () => ({ pendingTimers: 0, booted: true }),
      probe: () => null,
      fire: (e) => options.onEvent(e),
    };
    sessions.push(s);
    return s;
  });
  return { mount, sessions, holdMounts: (on: boolean) => (hold = on), release: () => gates.splice(0).forEach((g) => g()) };
}

const PACK = { id: 'p', version: '1' } as PreparedPack;
const START: StartOptions = { timed: true, checkpoint: { level: 2, health: 2, maxHealth: 3, elapsedMs: 5000, clockStarted: true } };

function setup() {
  const fake = fakeMount();
  const loadPack = vi.fn(async () => PACK);
  const runtime = createAdventureRuntime({ container: {} as HTMLElement, loadPack, mount: fake.mount, sessionId: 'test' });
  const events: RuntimeEvent[] = [];
  runtime.subscribe((e) => events.push(e));
  return { ...fake, loadPack, runtime, events };
}

describe('adventure runtime adapter', () => {
  it('starts at the checkpoint, tags events and emits a checkpoint at each level start', async () => {
    const { runtime, sessions, events } = setup();
    await runtime.start(START);
    expect(sessions[0]!.options.config).toMatchObject({ level: 2, health: 2, maxHealth: 3, clockStarted: true, entryState: 'Game' });
    expect(sessions[0]!.options.elapsedMs).toBe(5000);
    sessions[0]!.fire({ type: 'levelStarted', level: 2, health: 2, maxHealth: 3 });
    expect(events.map((e) => e.type)).toEqual(['ready', 'levelStarted', 'checkpoint']);
    expect(events.every((e) => e.sessionId === 'test' && e.generation === 1)).toBe(true);
    expect(events[2]).toMatchObject({ checkpoint: { level: 2, health: 2, maxHealth: 3, elapsedMs: 1234, clockStarted: true } });
  });

  it('drops events of an older generation after a restart', async () => {
    const { runtime, sessions, events } = setup();
    await runtime.start(START);
    await runtime.start({ ...START, checkpoint: { ...START.checkpoint, level: 1 } });
    expect(sessions[0]!.destroyed).toBe(true);
    events.length = 0;
    sessions[0]!.fire({ type: 'died', level: 2 });
    sessions[1]!.fire({ type: 'died', level: 1 });
    expect(events).toEqual([{ type: 'died', level: 1, sessionId: 'test', generation: 2 }]);
  });

  it('is safe to destroy twice and drops everything afterwards', async () => {
    const { runtime, sessions, events } = setup();
    await runtime.start(START);
    runtime.destroy();
    runtime.destroy();
    expect(sessions[0]!.destroyCalls).toBe(1);
    events.length = 0;
    sessions[0]!.fire({ type: 'died', level: 2 });
    expect(events).toEqual([]);
    expect(runtime.snapshot()).toBeNull();
    await runtime.start(START);
    expect(sessions).toHaveLength(1);
  });

  it('destroys a session that finishes mounting after the view left (StrictMode, fast exit)', async () => {
    const { runtime, sessions, holdMounts, release, events } = setup();
    holdMounts(true);
    const started = runtime.start(START);
    await Promise.resolve();
    runtime.destroy();
    release();
    await started;
    expect(sessions[0]!.destroyed).toBe(true);
    expect(events).toEqual([]);
  });

  it('keeps only the last of two overlapping starts', async () => {
    const { runtime, sessions, holdMounts, release, events } = setup();
    holdMounts(true);
    const a = runtime.start(START);
    await Promise.resolve();
    const b = runtime.start(START);
    await Promise.resolve();
    await Promise.resolve();
    release();
    await Promise.all([a, b]);
    expect(sessions).toHaveLength(2);
    expect(sessions[0]!.destroyed).toBe(true);
    expect(sessions[1]!.destroyed).toBe(false);
    expect(events.filter((e) => e.type === 'ready').map((e) => e.generation)).toEqual([2]);
  });

  it('applies pause requested before the session runs, and resumes', async () => {
    const { runtime, sessions } = setup();
    runtime.pause();
    await runtime.start(START);
    expect(sessions[0]!.paused).toBe(true);
    runtime.resume();
    expect(runtime.snapshot()).toMatchObject({ paused: false, elapsedMs: 1234, generation: 1 });
  });

  it('reads input from the reader set last, without remounting', async () => {
    const { runtime, sessions, mount } = setup();
    await runtime.start(START);
    const reader = sessions[0]!.options.input;
    expect(reader.held('left')).toBe(false);
    runtime.setInput({ held: (a) => a === 'left', consume: (a) => a === 'pause' });
    expect(reader.held('left')).toBe(true);
    expect(reader.consume('pause')).toBe(true);
    runtime.destroy();
    expect(reader.held('left')).toBe(false);
    expect(mount).toHaveBeenCalledTimes(1);
  });

  it('reports a missing asset as recoverable and a failed pack or mount as fatal, and can retry', async () => {
    const { runtime, sessions, events, loadPack, mount } = setup();
    loadPack.mockRejectedValueOnce(new Error('pack gone'));
    await runtime.start(START);
    expect(events.at(-1)).toMatchObject({ type: 'fatalError', code: 'pack_failed', detail: 'pack gone' });
    mount.mockRejectedValueOnce(new Error('no webgl'));
    await runtime.start(START);
    expect(events.at(-1)).toMatchObject({ type: 'fatalError', code: 'mount_failed' });
    await runtime.start(START);
    expect(events.at(-1)).toMatchObject({ type: 'ready', generation: 3 });
    sessions[0]!.fire({ type: 'assetMissing', path: 'assets/x.png' });
    expect(events.at(-1)).toMatchObject({ type: 'recoverableError', code: 'asset_missing', detail: 'assets/x.png' });
    expect(loadPack).toHaveBeenCalledTimes(2);
  });

  it('keeps a throwing listener away from the runtime and the other listeners', async () => {
    const { runtime, events } = setup();
    runtime.subscribe(() => {
      throw new Error('listener bug');
    });
    await expect(runtime.start(START)).resolves.toBeUndefined();
    expect(events.map((e) => e.type)).toEqual(['ready']);
  });

  it('remembers the viewport and audio the view set', async () => {
    const { runtime } = setup();
    await runtime.start(START);
    runtime.setViewport({ width: 800, height: 500 });
    runtime.setAudio({ muted: true, music: 3, effects: -1 });
    expect(runtime.snapshot()).toMatchObject({ viewport: { width: 800, height: 500 }, audio: { muted: true, music: 1, effects: 0 } });
  });
});

describe('sound, flashing and restart (#93)', () => {
  it('passes the mix and the live flashing switch to each new session, and forwards a change and a restart', async () => {
    const { runtime, sessions } = setup();
    runtime.setAudio({ muted: false, music: 0.25, effects: 0.5 });
    runtime.setReducedFlashing(true);
    await runtime.start(START);
    const s = sessions[0]!;
    expect(s.options.audio).toEqual({ muted: false, music: 0.25, effects: 0.5 });
    expect(s.options.reducedFlashing?.()).toBe(true);
    runtime.setReducedFlashing(false);
    expect(s.options.reducedFlashing?.()).toBe(false);
    runtime.setAudio({ muted: true, music: 1, effects: 1 });
    expect(s.setAudio).toHaveBeenLastCalledWith({ muted: true, music: 1, effects: 1 });
    runtime.restartLevel();
    expect(s.restartLevel).toHaveBeenCalledTimes(1);
    runtime.destroy();
    runtime.restartLevel();
    expect(s.restartLevel).toHaveBeenCalledTimes(1);
  });
});

describe('classic gestures (#88)', () => {
  it('off by default; the switch is read live by the mounted session, also across a new generation', async () => {
    const { runtime, sessions } = setup();
    await runtime.start(START);
    const read = () => sessions.at(-1)!.options.classicGestures?.();
    expect(read()).toBe(false);
    runtime.setClassicGestures(true);
    expect(read()).toBe(true);
    await runtime.start(START);
    expect(sessions).toHaveLength(2);
    expect(read()).toBe(true);
    runtime.setClassicGestures(false);
    expect(read()).toBe(false);
  });

  it('passes the countdown length live: a start sets it and setTimeLimit changes it in the running session (#205)', async () => {
    const { runtime, sessions } = setup();
    await runtime.start(START);
    expect(sessions[0]!.options.timeLimitMs?.()).toBe(60 * 60_000);
    runtime.setTimeLimit(75 * 60_000);
    expect(sessions[0]!.options.timeLimitMs?.()).toBe(75 * 60_000);
    runtime.setTimeLimit(Number.NaN);
    runtime.setTimeLimit(0);
    expect(sessions[0]!.options.timeLimitMs?.()).toBe(75 * 60_000);
    await runtime.start({ ...START, timeLimitMs: 90 * 60_000 });
    expect(sessions[1]!.options.timeLimitMs?.()).toBe(90 * 60_000);
  });
});
