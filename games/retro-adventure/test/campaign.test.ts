import { describe, expect, it } from 'vitest';
import { createRng } from '@ludexa/game-sdk';
import { campaignEngine as engine, SAVE_SCHEMA_VERSION, type CampaignState } from '../src/campaign/engine';
import adventureModule, { adventureAvailability } from '../src/index';
import { toCampaignAction } from '../src/campaign/actions';
import type { RuntimeEvent } from '../src/runtime/runtime-events';

const tag = { sessionId: 's', generation: 1 } as const;
const ev = (e: object) => ({ ...tag, ...e }) as RuntimeEvent;

const rng = createRng(1);
const play = (state: CampaignState, ...actions: Parameters<typeof engine.reduce>[1][]) =>
  actions.reduce((s, a) => {
    const r = engine.reduce(s, a);
    if ('error' in r) throw new Error(r.error);
    return r.state;
  }, state);

describe('campaign engine', () => {
  it('starts at level 1 with full health in the chosen mode', () => {
    expect(engine.create({ mode: 'relaxed' }, rng)).toMatchObject({ mode: 'relaxed', level: 1, health: null, status: 'playing' });
    expect(() => engine.create({ mode: 'speedrun' as never }, rng)).toThrow(RangeError);
    expect(() => engine.create({ startLevel: 0 }, rng)).toThrow(RangeError);
  });

  it('moves to the next level carrying health, counts deaths and finishes', () => {
    let s = engine.create({}, rng);
    s = play(s, { type: 'levelStarted', level: 1, health: 3, maxHealth: 3 }, { type: 'died', level: 1 });
    expect(s.deaths).toBe(1);
    s = play(s, { type: 'levelCompleted', level: 1, nextLevel: 2, health: 2, maxHealth: 4, skipped: false });
    expect(s).toMatchObject({ level: 2, health: 2, maxHealth: 4, levelsCompleted: 1 });
    s = play(s, { type: 'campaignCompleted', level: 2 });
    expect(engine.isFinished(s)).toBe(true);
    expect(engine.getResult(s)).toMatchObject({ outcome: 'won', deaths: 1, levelsCompleted: 2 });
    expect(engine.reduce(s, { type: 'died', level: 2 })).toEqual({ error: 'game_over' });
  });

  it('refuses a completion for another level and a timeout in an untimed mode', () => {
    const s = engine.create({ mode: 'relaxed' }, rng);
    expect(engine.reduce(s, { type: 'levelCompleted', level: 5, nextLevel: 6, health: 3, maxHealth: 3, skipped: false })).toEqual({ error: 'bad_level' });
    expect(engine.reduce(s, { type: 'timerExpired', level: 1 })).toEqual({ error: 'untimed_mode' });
    const classic = engine.reduce(engine.create({}, rng), { type: 'timerExpired', level: 1 });
    expect('state' in classic && classic.state.status).toBe('lost');
  });

  it('round-trips through serialize and refuses a broken or newer save', () => {
    const s = play(engine.create({}, rng), { type: 'levelCompleted', level: 1, nextLevel: 2, health: 1, maxHealth: 3, skipped: true });
    expect(engine.deserialize(JSON.parse(JSON.stringify(engine.serialize(s))), SAVE_SCHEMA_VERSION)).toEqual(s);
    expect(() => engine.deserialize({ ...s, level: 0 }, SAVE_SCHEMA_VERSION)).toThrow(/not a valid state/);
    expect(() => engine.deserialize({ ...s, health: 9 }, SAVE_SCHEMA_VERSION)).toThrow(/not a valid state/);
    expect(() => engine.deserialize(s, SAVE_SCHEMA_VERSION + 1)).toThrow(/newer/);
  });
});

describe('runtime events to campaign actions', () => {
  it('keeps campaign events, drops the rest and ends the campaign past the last level', () => {
    expect(toCampaignAction(ev({ type: 'died', level: 2 }), 3)).toEqual({ type: 'died', level: 2 });
    expect(toCampaignAction(ev({ type: 'recoverableError', code: 'asset_missing', detail: 'x' }), 3)).toBeNull();
    expect(toCampaignAction(ev({ type: 'checkpoint', checkpoint: { level: 1, health: null, maxHealth: 3, elapsedMs: 0, clockStarted: false } }), 3)).toBeNull();
    const done = ev({ type: 'levelCompleted', level: 3, nextLevel: 4, health: 3, maxHealth: 3, skipped: false });
    expect(toCampaignAction(done, 3)).toEqual({ type: 'campaignCompleted', level: 3 });
    expect(toCampaignAction({ ...done, level: 2, nextLevel: 3 } as RuntimeEvent, 3)).toMatchObject({ type: 'levelCompleted', nextLevel: 3 });
  });
});

describe('the game module', () => {
  it('declares an offline manifest with the four modes (Training since #95) and a lazy view', () => {
    expect(adventureModule.manifest).toMatchObject({ id: 'retro-adventure', offline: true, category: 'adventure' });
    expect(adventureModule.manifest.modes.map((m) => m.id)).toEqual(['classic', 'relaxed', 'practice', 'training']);
    const none = { get: <T,>(_key: string, fallback: T) => fallback, set: () => undefined };
    expect(adventureModule.defaultOptions?.('practice', none)).toEqual({ mode: 'practice', startLevel: 1 });
    expect(adventureModule.defaultOptions?.('relaxed', none)).toEqual({ mode: 'relaxed', guardStrength: 75 });
    expect(adventureModule.defaultOptions?.('nope', none)).toEqual({ mode: 'classic' });
    expect(typeof adventureModule.loadView).toBe('function');
  });

  it('never says ready without the player\u2019s files', async () => {
    expect(await adventureModule.availability!()).toEqual({ label: 'Practice levels included · Game files not imported', ready: false, action: { label: 'Import your game files' } });
    expect(await adventureAvailability(async () => true)).toEqual({ label: 'Ready offline · your game files are on this device', ready: true });
    expect(await adventureAvailability(async () => Promise.reject(new Error('locked')))).toMatchObject({ ready: false });
    // #145: an imported pack's own title names the card on this device.
    expect(await adventureAvailability(async () => 'Prince of Persia')).toEqual({ label: 'Prince of Persia · Ready offline on this device', ready: true });
    expect(await adventureAvailability(async () => null)).toMatchObject({ ready: false, action: { label: 'Import your game files' } });
  });
});
