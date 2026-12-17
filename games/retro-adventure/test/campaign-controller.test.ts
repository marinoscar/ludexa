/**
 * #84: the campaign on the SDK controller. Each runtime checkpoint event is
 * one committed revision; rapid events coalesce into sequential saves; a
 * refused event commits nothing; the state never holds anything but data.
 */
import { createGameController } from '@ludexa/game-sdk';
import { FakeClock, InMemorySaveStore, sequentialIds } from '@ludexa/game-sdk/testing';
import { describe, expect, it } from 'vitest';
import { adventureManifest } from '../src/manifest';
import { campaignEngine, CAMPAIGN_FIELDS, deserializeCampaign, SAVE_SCHEMA_VERSION, type CampaignResult } from '../src/campaign/engine';

function setup(store = new InMemorySaveStore()) {
  const clock = new FakeClock();
  const controller = createGameController({
    manifest: adventureManifest,
    engine: campaignEngine,
    store,
    profileId: 'player-a',
    mode: 'classic',
    options: { mode: 'classic' },
    clock,
    wallClock: clock,
    newSessionId: sequentialIds('campaign'),
  });
  return { controller, store };
}

describe('the campaign on the SDK controller', () => {
  it('commits exactly one revision per checkpoint event', async () => {
    const { controller, store } = setup();
    await controller.start({ seed: 1 });
    expect(store.writes).toHaveLength(1);
    await controller.dispatch({ type: 'levelStarted', level: 1, health: 3, maxHealth: 3 });
    await controller.flush();
    expect(store.writes).toHaveLength(2);
    await controller.dispatch({ type: 'levelCompleted', level: 1, nextLevel: 2, health: 2, maxHealth: 3, skipped: false });
    await controller.flush();
    expect(store.writes).toHaveLength(3);
    const saved = store.saves.get('campaign-1')!;
    expect(saved.revision).toBe(3);
    expect(deserializeCampaign(saved.state, saved.saveSchemaVersion)).toMatchObject({ level: 2, health: 2, levelsCompleted: 1 });
  });

  it('commits nothing for a refused event', async () => {
    const { controller, store } = setup();
    await controller.start({ seed: 1 });
    expect(await controller.dispatch({ type: 'levelCompleted', level: 7, nextLevel: 8, health: 3, maxHealth: 3, skipped: false })).toEqual({ ok: false, error: 'bad_level' });
    await controller.flush();
    expect(store.writes).toHaveLength(1);
  });

  it('keeps saves sequential when events arrive faster than the store writes', async () => {
    const { controller, store } = setup();
    store.saveDelayMs = 5;
    await controller.start({ seed: 1 });
    await Promise.all([
      controller.dispatch({ type: 'levelStarted', level: 1, health: 3, maxHealth: 3 }),
      controller.dispatch({ type: 'died', level: 1 }),
      controller.dispatch({ type: 'levelStarted', level: 1, health: 3, maxHealth: 3 }),
      controller.dispatch({ type: 'died', level: 1 }),
    ]);
    await controller.flush();
    expect(store.writes.map((w) => w.revision)).toEqual(store.writes.map((_, i) => i + 1));
    expect(store.writes.length).toBeLessThanOrEqual(5);
    expect(deserializeCampaign(store.saves.get('campaign-1')!.state, SAVE_SCHEMA_VERSION)).toMatchObject({ deaths: 2, moves: 4 });
  });

  it('records the result once when the campaign ends', async () => {
    const { controller, store } = setup();
    await controller.start({ seed: 1 });
    await controller.dispatch({ type: 'campaignCompleted', level: 1 });
    await controller.flush();
    const results = [...store.results.values()];
    expect(results).toHaveLength(1);
    expect(results[0]!.result as CampaignResult).toMatchObject({ outcome: 'won', mode: 'classic', levelsCompleted: 1 });
  });

  it('resumes the saved campaign at its level', async () => {
    const first = setup();
    await first.controller.start({ seed: 1 });
    await first.controller.dispatch({ type: 'levelCompleted', level: 1, nextLevel: 2, health: 1, maxHealth: 3, skipped: false });
    await first.controller.flush();
    const second = setup(first.store);
    const started = await second.controller.start();
    expect(started.resumed).toBe(true);
    expect(second.controller.getState()).toMatchObject({ level: 2, health: 1 });
  });
});

describe('campaign state holds data only', () => {
  const valid = campaignEngine.create({}, { next: () => 0 } as never);
  it('refuses unknown fields, functions, objects and class instances', () => {
    expect(campaignEngine.validate(valid)).toBe(true);
    expect(Object.keys(valid).sort()).toEqual([...CAMPAIGN_FIELDS].sort());
    expect(campaignEngine.validate({ ...valid, game: {} })).toBe(false);
    expect(campaignEngine.validate({ ...valid, level: () => 1 })).toBe(false);
    expect(campaignEngine.validate(Object.assign(Object.create({ x: 1 }), valid))).toBe(false);
    expect(campaignEngine.validate([valid])).toBe(false);
    const { deaths: _deaths, ...missing } = valid;
    expect(campaignEngine.validate(missing)).toBe(false);
  });

  it('is deterministic: the same events give the same state', () => {
    const events = [
      { type: 'levelStarted', level: 1, health: 3, maxHealth: 3 },
      { type: 'died', level: 1 },
      { type: 'levelCompleted', level: 1, nextLevel: 2, health: 2, maxHealth: 3, skipped: false },
    ] as const;
    const run = () => events.reduce((s, e) => ('state' in campaignEngine.reduce(s, e) ? (campaignEngine.reduce(s, e) as { state: typeof s }).state : s), valid);
    expect(run()).toEqual(run());
    expect(JSON.parse(JSON.stringify(run()))).toEqual(run());
  });
});
