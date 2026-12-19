// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { createActiveClock, createHost, limitMinutesOf, type InputReader, type LegacyConfig } from '../src/runtime/host';
import { createScheduler } from '../src/runtime/scheduler';

const config: LegacyConfig = {
  level: 1,
  maxHealth: 3,
  health: null,
  strength: 100,
  clockStarted: false,
  autoStart: true,
  entryState: 'Game',
};

function makeHost(input: Partial<InputReader> = {}) {
  const onEvent = vi.fn();
  const clock = createActiveClock();
  const control = createHost({
    scheduler: createScheduler(),
    clock,
    input: { held: () => false, consume: () => false, ...input },
    config,
    timed: true,
    canvas: () => document.createElement('canvas'),
    container: document.createElement('div'),
    onEvent,
    random: () => 0.5,
  });
  return { ...control, clock, onEvent };
}

describe('the countdown length (#205)', () => {
  it('is the original 60 minutes by default', () => {
    expect(makeHost().host.limitMinutes()).toBe(60);
  });

  it('is read live, in whole minutes, never below one', () => {
    let ms = 75 * 60_000;
    const control = createHost({
      scheduler: createScheduler(),
      clock: createActiveClock(),
      input: { held: () => false, consume: () => false },
      config,
      timed: true,
      timeLimitMs: () => ms,
      canvas: () => document.createElement('canvas'),
      container: document.createElement('div'),
      onEvent: () => undefined,
    });
    expect(control.host.limitMinutes()).toBe(75);
    ms = 90 * 60_000;
    expect(control.host.limitMinutes()).toBe(90);
    expect(limitMinutesOf(30_000)).toBe(1);
    expect(limitMinutesOf(Number.NaN)).toBe(60);
  });
});

describe('active campaign clock', () => {
  it('advances only after it starts and only with simulation ticks', () => {
    const clock = createActiveClock();
    clock.tick(80);
    expect(clock.elapsedMs()).toBe(0);
    clock.start();
    clock.tick(80);
    clock.tick(80);
    expect(clock.elapsedMs()).toBe(160);
  });

  it('stops for good when the campaign ends', () => {
    const clock = createActiveClock(1000, true);
    clock.stop();
    clock.tick(80);
    expect(clock.elapsedMs()).toBe(1000);
    expect(clock.running).toBe(false);
  });

  it('ignores negative, NaN and infinite ticks and starting values', () => {
    const clock = createActiveClock(Number.NaN, true);
    clock.tick(-5);
    clock.tick(Number.NaN);
    clock.tick(Number.POSITIVE_INFINITY);
    expect(clock.elapsedMs()).toBe(0);
  });
});

describe('legacy host', () => {
  it('passes only known held actions and edges to the input reader', () => {
    const held = vi.fn(() => true);
    const consume = vi.fn(() => true);
    const { host } = makeHost({ held, consume });
    expect(host.held('left')).toBe(true);
    expect(host.held('shoot')).toBe(false);
    expect(host.consume('info')).toBe(true);
    expect(host.consume('left')).toBe(false);
    expect(held).toHaveBeenCalledTimes(1);
    expect(consume).toHaveBeenCalledTimes(1);
  });

  it('forwards known events and drops unknown ones', () => {
    const { host, onEvent } = makeHost();
    host.emit('levelCompleted', { level: 1, nextLevel: 2, health: 3, maxHealth: 3, skipped: false });
    host.emit('somethingElse', { level: 1 });
    expect(onEvent).toHaveBeenCalledExactlyOnceWith({ type: 'levelCompleted', level: 1, nextLevel: 2, health: 3, maxHealth: 3, skipped: false });
  });

  it('reports progress as a typed event', () => {
    const { host, onEvent } = makeHost();
    host.progress({ level: 4, maxHealth: 4, strength: 100 });
    expect(onEvent).toHaveBeenCalledWith({ type: 'progress', level: 4, maxHealth: 4, strength: 100 });
  });

  it('hands a queued command to the runtime once', () => {
    const control = makeHost();
    expect(control.host.takeCommand()).toBeNull();
    control.command('restartLevel');
    expect(control.host.takeCommand()).toBe('restartLevel');
    expect(control.host.takeCommand()).toBeNull();
  });

  it('drives the clock from the runtime', () => {
    const { host, clock } = makeHost();
    host.startClock();
    host.tick(80);
    expect(host.elapsedMs()).toBe(80);
    host.stopClock();
    host.tick(80);
    expect(clock.elapsedMs()).toBe(80);
    expect(host.config()).toBe(config);
    expect(host.random()).toBe(0.5);
    expect(host.classicGestures()).toBe(false);
  });
});
