// @vitest-environment jsdom
/**
 * #90: the active campaign clock in the save, and the three modes' rules.
 * The clock here is a fake: nothing reads a wall clock.
 */
import { describe, expect, it } from 'vitest';
import { createRng, InvalidStateError } from '@ludexa/game-sdk';
import {
  campaignEngine as engine,
  CLASSIC_TIME_LIMIT_MS,
  MAX_TIME_EXTENSIONS,
  migrateCampaign,
  TIME_EXTENSION_MS,
  rulesFor,
  SAVE_SCHEMA_VERSION,
  type CampaignAction,
  type CampaignState,
} from '../src/campaign/engine';
import { campaignOptions, HIGHEST_LEVEL_SETTING, PRACTICE_LEVEL_SETTING, RELAXED_STRENGTH_SETTING } from '../src/campaign/mode-settings';
import { createActiveClock, WORLD_STEP_MS } from '../src/runtime/clock';

const rng = createRng(1);
const apply = (state: CampaignState, action: CampaignAction) => {
  const r = engine.reduce(state, action);
  if ('error' in r) throw new Error(r.error);
  return r.state;
};
const settingsOf = (values: Record<string, unknown>) => ({
  get: <T,>(key: string, fallback: T) => (key in values ? (values[key] as T) : fallback),
  set: () => undefined,
});

describe('the active clock (TIME-01)', () => {
  it('pays at most one world step per tick: a long frame or a return from the background is no large delta', () => {
    const clock = createActiveClock(0, true);
    clock.tick(WORLD_STEP_MS);
    clock.tick(5_000);
    expect(clock.elapsedMs()).toBe(2 * WORLD_STEP_MS);
  });

  it('continues from a saved value and never goes back', () => {
    const clock = createActiveClock(90_000.7, true);
    expect(clock.elapsedMs()).toBe(90_000);
    clock.tick(80);
    expect(clock.elapsedMs()).toBe(90_080);
  });
});

describe('the campaign clock in the save', () => {
  it('starts at zero, not started, and syncs forward without counting a move', () => {
    let s = engine.create({}, rng);
    expect(s).toMatchObject({ elapsedMs: 0, clockStarted: false, rules: rulesFor('classic') });
    s = apply(s, { type: 'clockSynced', elapsedMs: 12_000, clockStarted: true });
    expect(s).toMatchObject({ elapsedMs: 12_000, clockStarted: true, moves: 0 });
  });

  it('never refills: an older reading (a restarted or stale runtime) keeps the larger time', () => {
    let s = apply(engine.create({}, rng), { type: 'clockSynced', elapsedMs: 600_000, clockStarted: true });
    // A runtime restarted from an older value reports less: the campaign keeps its time.
    expect(engine.reduce(s, { type: 'clockSynced', elapsedMs: 1_000, clockStarted: true })).toEqual({ error: 'unchanged' });
    s = apply(s, { type: 'clockSynced', elapsedMs: 600_080, clockStarted: false });
    expect(s).toMatchObject({ elapsedMs: 600_080, clockStarted: true });
  });

  it('refuses a broken reading and a reading after the campaign ended', () => {
    const s = engine.create({}, rng);
    expect(engine.reduce(s, { type: 'clockSynced', elapsedMs: -1, clockStarted: true })).toEqual({ error: 'bad_clock' });
    expect(engine.reduce(s, { type: 'clockSynced', elapsedMs: 1.5, clockStarted: true })).toEqual({ error: 'bad_clock' });
    expect(engine.reduce(s, { type: 'clockSynced', elapsedMs: Number.NaN, clockStarted: true })).toEqual({ error: 'bad_clock' });
    const lost = apply(s, { type: 'timerExpired', level: 1 });
    expect(engine.reduce(lost, { type: 'clockSynced', elapsedMs: 5, clockStarted: true })).toEqual({ error: 'game_over' });
  });

  it('records the full countdown when Classic runs out, and the time in the result', () => {
    let s = apply(engine.create({}, rng), { type: 'clockSynced', elapsedMs: CLASSIC_TIME_LIMIT_MS - 40, clockStarted: true });
    s = apply(s, { type: 'timerExpired', level: 1 });
    expect(engine.getResult(s)).toMatchObject({ outcome: 'lost', mode: 'classic', elapsedMs: CLASSIC_TIME_LIMIT_MS, rules: { credit: true, guardStrength: 100 } });
  });

  it('survives a save and reload with the clock and the rules', () => {
    const s = apply(engine.create({ mode: 'relaxed', guardStrength: 50 }, rng), { type: 'clockSynced', elapsedMs: 4_240, clockStarted: true });
    const back = engine.deserialize(JSON.parse(JSON.stringify(engine.serialize(s))), SAVE_SCHEMA_VERSION);
    expect(back).toEqual(s);
    expect(() => engine.deserialize({ ...s, elapsedMs: -5 }, SAVE_SCHEMA_VERSION)).toThrow(InvalidStateError);
    expect(() => engine.deserialize({ ...s, rules: { ...s.rules, extra: 1 } }, SAVE_SCHEMA_VERSION)).toThrow(InvalidStateError);
    // A save cannot claim Classic with an easier rule set.
    expect(() => engine.deserialize({ ...s, mode: 'classic' }, SAVE_SCHEMA_VERSION)).toThrow(InvalidStateError);
  });

  it('upgrades a version 1 save: no time was kept, the mode keeps its default rules', () => {
    const v1 = { mode: 'classic', level: 2, health: 2, maxHealth: 3, status: 'playing', deaths: 1, levelsCompleted: 1, levelsSkipped: 0, moves: 4 };
    const s = engine.deserialize(v1, 1);
    expect(s).toMatchObject({ ...v1, elapsedMs: 0, clockStarted: true, rules: rulesFor('classic') });
    expect(engine.deserialize({ ...v1, moves: 0 }, 1).clockStarted).toBe(false);
    expect(() => engine.deserialize({ ...v1, level: 0 }, 1)).toThrow(InvalidStateError);
    expect(() => migrateCampaign(v1, 7)).toThrow(InvalidStateError);
    expect(() => migrateCampaign(v1, SAVE_SCHEMA_VERSION)).toThrow(InvalidStateError);
  });
});

describe('adding time to a Classic campaign (#205)', () => {
  const add: CampaignAction = { type: 'timeAdded', ms: TIME_EXTENSION_MS };

  it('adds 15 minutes to the limit, without counting a move or touching the clock', () => {
    let s = apply(engine.create({}, rng), { type: 'clockSynced', elapsedMs: 50 * 60_000, clockStarted: true });
    s = apply(s, add);
    expect(s).toMatchObject({ elapsedMs: 50 * 60_000, moves: 0, rules: { timeLimitMs: CLASSIC_TIME_LIMIT_MS + TIME_EXTENSION_MS, guardStrength: 100, credit: true } });
    s = apply(s, add);
    expect(s.rules.timeLimitMs).toBe(90 * 60_000);
  });

  it('a run past 60 minutes goes on, and running out records the extended limit', () => {
    let s = apply(engine.create({}, rng), add);
    s = apply(s, { type: 'clockSynced', elapsedMs: 70 * 60_000, clockStarted: true });
    expect(s.status).toBe('playing');
    s = apply(s, { type: 'timerExpired', level: 3 });
    expect(engine.getResult(s)).toMatchObject({ outcome: 'lost', elapsedMs: 75 * 60_000, rules: { timeLimitMs: 75 * 60_000 } });
  });

  it('is refused in an untimed mode, in a finished campaign, with another amount and past the bound', () => {
    for (const mode of ['relaxed', 'practice', 'training'] as const) expect(engine.reduce(engine.create({ mode }, rng), add)).toEqual({ error: 'untimed_mode' });
    const lost = apply(engine.create({}, rng), { type: 'timerExpired', level: 1 });
    expect(engine.reduce(lost, add)).toEqual({ error: 'game_over' });
    expect(engine.reduce(engine.create({}, rng), { type: 'timeAdded', ms: 60 * 60_000 })).toEqual({ error: 'bad_extension' });
    let s = engine.create({}, rng);
    for (let i = 0; i < MAX_TIME_EXTENSIONS; i += 1) s = apply(s, add);
    expect(s.rules.timeLimitMs).toBe(CLASSIC_TIME_LIMIT_MS + MAX_TIME_EXTENSIONS * TIME_EXTENSION_MS);
    expect(engine.reduce(s, add)).toEqual({ error: 'extension_limit' });
  });

  it('an extended save round-trips; a save cannot claim an odd or oversized Classic limit', () => {
    const s = apply(apply(engine.create({}, rng), { type: 'clockSynced', elapsedMs: 61 * 60_000, clockStarted: true }), add);
    expect(engine.deserialize(JSON.parse(JSON.stringify(engine.serialize(s))), SAVE_SCHEMA_VERSION)).toEqual(s);
    const odd = { ...s, rules: { ...s.rules, timeLimitMs: CLASSIC_TIME_LIMIT_MS + 60_000 } };
    expect(() => engine.deserialize(odd, SAVE_SCHEMA_VERSION)).toThrow(InvalidStateError);
    const short = { ...s, rules: { ...s.rules, timeLimitMs: CLASSIC_TIME_LIMIT_MS - TIME_EXTENSION_MS } };
    expect(() => engine.deserialize(short, SAVE_SCHEMA_VERSION)).toThrow(InvalidStateError);
    const huge = { ...s, rules: { ...s.rules, timeLimitMs: CLASSIC_TIME_LIMIT_MS + (MAX_TIME_EXTENSIONS + 1) * TIME_EXTENSION_MS } };
    expect(() => engine.deserialize(huge, SAVE_SCHEMA_VERSION)).toThrow(InvalidStateError);
  });
});

describe('the modes', () => {
  it('Classic: 60 minutes, original guards, counts; always starts at level 1', () => {
    expect(rulesFor('classic')).toEqual({ timeLimitMs: CLASSIC_TIME_LIMIT_MS, guardStrength: 100, credit: true });
    expect(() => engine.create({ mode: 'classic', startLevel: 3 }, rng)).toThrow(RangeError);
  });

  it('Relaxed: no countdown, the chosen guard strength, counts', () => {
    const s = engine.create({ mode: 'relaxed', guardStrength: 25 }, rng);
    expect(s.rules).toEqual({ timeLimitMs: null, guardStrength: 25, credit: true });
    expect(engine.reduce(s, { type: 'timerExpired', level: 1 })).toEqual({ error: 'untimed_mode' });
    expect(engine.create({ mode: 'relaxed', guardStrength: 400 }, rng).rules.guardStrength).toBe(75);
  });

  it('Practice: any reached level, no countdown, no completion credit', () => {
    let s = engine.create({ mode: 'practice', startLevel: 3 }, rng);
    expect(s).toMatchObject({ level: 3, rules: { timeLimitMs: null, credit: false } });
    s = apply(s, { type: 'campaignCompleted', level: 3 });
    expect(engine.getResult(s)).toMatchObject({ outcome: 'won', rules: { credit: false } });
  });

  it('takes the next campaign\u2019s rules from the profile\u2019s settings at that moment', () => {
    expect(campaignOptions('relaxed', settingsOf({ [RELAXED_STRENGTH_SETTING]: 50 }))).toEqual({ mode: 'relaxed', guardStrength: 50 });
    expect(campaignOptions('relaxed', settingsOf({ [RELAXED_STRENGTH_SETTING]: 33 }))).toEqual({ mode: 'relaxed', guardStrength: 75 });
    // Practice cannot start past the highest level reached in a campaign that counts.
    expect(campaignOptions('practice', settingsOf({ [PRACTICE_LEVEL_SETTING]: 5, [HIGHEST_LEVEL_SETTING]: 3 }))).toEqual({ mode: 'practice', startLevel: 3 });
    expect(campaignOptions('practice', settingsOf({ [PRACTICE_LEVEL_SETTING]: 2, [HIGHEST_LEVEL_SETTING]: 3 }))).toEqual({ mode: 'practice', startLevel: 2 });
    expect(campaignOptions('practice', settingsOf({ [PRACTICE_LEVEL_SETTING]: 'x' }))).toEqual({ mode: 'practice', startLevel: 1 });
    expect(campaignOptions('classic', settingsOf({ [RELAXED_STRENGTH_SETTING]: 25 }))).toEqual({ mode: 'classic' });
  });
});

describe('the modes\u2019 settings', () => {
  it('stores Relaxed\u2019s strength and offers only reached levels for Practice', async () => {
    const { render, screen, fireEvent } = await import('@testing-library/react');
    const { ModeSettings } = await import('../src/view/ModeSettings');
    const { adventureTheme } = await import('../src/manifest');
    const stored: Record<string, unknown> = { [HIGHEST_LEVEL_SETTING]: 2 };
    const settings = { get: <T,>(k: string, f: T) => (k in stored ? (stored[k] as T) : f), set: (k: string, v: unknown) => void (stored[k] = v) };
    render(<ModeSettings settings={settings} theme={adventureTheme} />);
    fireEvent.change(screen.getByLabelText('Relaxed: guard strength'), { target: { value: '50' } });
    expect(stored[RELAXED_STRENGTH_SETTING]).toBe(50);
    const practice = screen.getByLabelText('Practice: start on level');
    expect([...practice.querySelectorAll('option')].map((o) => o.textContent)).toEqual(['Level 1', 'Level 2']);
    fireEvent.change(practice, { target: { value: '2' } });
    expect(stored[PRACTICE_LEVEL_SETTING]).toBe(2);
  });
});
