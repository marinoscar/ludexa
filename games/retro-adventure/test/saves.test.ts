/**
 * #91 (SAVE-01, SAVE-02, SAVE-03): the campaign's level-start checkpoint on the
 * SDK controller. Versioned fixtures for every schema the game wrote; a newer
 * or broken save is set aside, never deleted; the content binding; coalescing
 * under rapid events; a storage failure is reported and retried, never hidden.
 */
import { readFileSync } from 'node:fs';
import { createGameController, InvalidStateError, type StoredSave } from '@ludexa/game-sdk';
import { FakeClock, InMemorySaveStore, sequentialIds } from '@ludexa/game-sdk/testing';
import { describe, expect, it } from 'vitest';
import { campaignEngine as engine, CAMPAIGN_FIELDS, SAVE_SCHEMA_VERSION, type CampaignState } from '../src/campaign/engine';
import { campaignResumeLine, formatCampaignTime } from '../src/campaign/resume-line';
import { rulesFor, type AdventureMode } from '../src/campaign/state';
import { adventureManifest } from '../src/manifest';
import { ENGINE_VERSION, UPSTREAM_COMMIT } from '../src/runtime/engine-version';
import adventureModule from '../src/index';

const fixture = (name: string) => JSON.parse(readFileSync(new URL(`./fixtures/saves/${name}.json`, import.meta.url), 'utf8')) as { saveSchemaVersion: number; state: unknown };

function stored(state: unknown, saveSchemaVersion: number, id = 'old'): StoredSave {
  return {
    id,
    profileId: 'player-a',
    gameId: adventureManifest.id,
    gameVersion: adventureManifest.version,
    saveSchemaVersion,
    mode: 'classic',
    seed: 1,
    state,
    revision: 0,
    status: 'active',
    activeMs: 0,
    startedAt: 0,
    updatedAt: 0,
  };
}

function setup(store = new InMemorySaveStore(), mode: 'classic' | 'relaxed' | 'practice' = 'classic') {
  const clock = new FakeClock();
  const controller = createGameController({
    manifest: adventureManifest,
    engine,
    store,
    profileId: 'player-a',
    mode,
    options: { mode },
    clock,
    wallClock: clock,
    newSessionId: sequentialIds('campaign'),
  });
  return { controller, store };
}

const bind = { type: 'contentBound', contentPackId: 'ludexa-practice', contentVersion: '1.0.0', engineVersion: ENGINE_VERSION } as const;

describe('versioned save fixtures (SAVE-02)', () => {
  it('reads every version the game wrote, upgraded to the current one', () => {
    expect(SAVE_SCHEMA_VERSION).toBe(3);
    const v1 = engine.deserialize(fixture('v1-classic').state, 1);
    expect(v1).toMatchObject({ mode: 'classic', level: 2, health: 2, elapsedMs: 0, clockStarted: true, contentPackId: null, checkpointKind: 'level-start', highestLevel: 2 });
    const v2 = engine.deserialize(fixture('v2-relaxed').state, 2);
    expect(v2).toMatchObject({ mode: 'relaxed', level: 3, elapsedMs: 754_320, rules: { guardStrength: 50 }, contentPackId: null, highestLevel: 3 });
    const v3 = engine.deserialize(fixture('v3-practice').state, 3);
    expect(v3).toMatchObject({ mode: 'practice', contentPackId: 'ludexa-practice', engineVersion: ENGINE_VERSION });
    for (const s of [v1, v2, v3]) expect(Object.keys(s).sort()).toEqual([...CAMPAIGN_FIELDS].sort());
  });

  it('refuses a newer and a broken save rather than guessing', () => {
    const newer = fixture('v9-newer');
    expect(() => engine.deserialize(newer.state, newer.saveSchemaVersion)).toThrow(/newer/);
    const broken = fixture('corrupt');
    expect(() => engine.deserialize(broken.state, broken.saveSchemaVersion)).toThrow(InvalidStateError);
    // Unknown checkpoint kinds, out-of-range levels and bad content tags are all refused.
    const good = engine.deserialize(fixture('v3-practice').state, 3);
    for (const bad of [{ checkpointKind: 'exact' }, { highestLevel: 1 }, { contentPackId: '../x' }, { contentVersion: null }, { engineVersion: '' }]) {
      expect(() => engine.deserialize({ ...good, ...bad }, 3)).toThrow(InvalidStateError);
    }
  });
});

describe('the campaign on the device (SAVE-01, SAVE-02)', () => {
  it('resumes an older save and rewrites it in the current version (one record, no duplicate)', async () => {
    const store = new InMemorySaveStore();
    await store.save(stored(fixture('v1-classic').state, 1));
    const { controller } = setup(store);
    expect(await controller.start({ seed: 2 })).toMatchObject({ resumed: true, discardedInvalidSave: false, sessionId: 'old' });
    expect(store.saves.size).toBe(1);
    expect(store.saves.get('old')).toMatchObject({ saveSchemaVersion: 3, status: 'active' });
    expect((store.saves.get('old')!.state as CampaignState).level).toBe(2);
  });

  it('sets a newer or broken save aside, keeps it, and starts a new campaign', async () => {
    for (const name of ['v9-newer', 'corrupt']) {
      const store = new InMemorySaveStore();
      const f = fixture(name);
      await store.save(stored(f.state, f.saveSchemaVersion));
      const { controller } = setup(store);
      expect(await controller.start({ seed: 2 })).toMatchObject({ resumed: false, discardedInvalidSave: true });
      // Set aside, never deleted: the record is still there with its bytes.
      expect(store.saves.get('old')).toMatchObject({ status: 'abandoned', state: f.state });
    }
  });

  it('binds the campaign to the content it starts with, once', () => {
    let s = engine.create({}, undefined as never);
    const bound = engine.reduce(s, bind);
    if ('error' in bound) throw new Error(bound.error);
    s = bound.state;
    expect(s).toMatchObject({ contentPackId: 'ludexa-practice', contentVersion: '1.0.0', engineVersion: ENGINE_VERSION, moves: 0 });
    expect(engine.reduce(s, bind)).toEqual({ error: 'unchanged' });
    // Other files never continue it; the state is untouched (the view says which files it needs).
    expect(engine.reduce(s, { ...bind, contentPackId: 'my-pack' })).toEqual({ error: 'content_mismatch' });
    expect(engine.reduce(s, { ...bind, contentVersion: '2.0.0' })).toEqual({ error: 'content_mismatch' });
    // A newer engine build on the same files is recorded: a level start does not depend on it.
    const upgraded = engine.reduce(s, { ...bind, engineVersion: 'princejs@ea1a97a+ludexa.2' });
    expect('state' in upgraded && upgraded.state.engineVersion).toBe('princejs@ea1a97a+ludexa.2');
    expect(engine.reduce(s, { ...bind, contentPackId: 'a b' })).toEqual({ error: 'bad_content' });
  });

  it('tracks the highest level reached', () => {
    let s = engine.create({}, undefined as never);
    for (const a of [
      { type: 'levelStarted', level: 1, health: 3, maxHealth: 3 },
      { type: 'levelCompleted', level: 1, nextLevel: 2, health: 3, maxHealth: 3, skipped: false },
      { type: 'died', level: 2 },
    ] as const) {
      const r = engine.reduce(s, a);
      if ('error' in r) throw new Error(r.error);
      s = r.state;
    }
    expect(s).toMatchObject({ level: 2, highestLevel: 2, checkpointKind: 'level-start' });
  });

  it('a storage failure is reported, never a false success, and is retried', async () => {
    const { controller, store } = setup();
    await controller.start({ seed: 1 });
    store.failNextSave = new Error('quota');
    await controller.dispatch({ type: 'levelStarted', level: 1, health: 3, maxHealth: 3 });
    expect(controller.getSnapshot().saveStatus).toBe('failed');
    expect((store.saves.get('campaign-1')!.state as CampaignState).moves).toBe(0);
    expect(await controller.save()).toBe(true);
    expect((store.saves.get('campaign-1')!.state as CampaignState).moves).toBe(1);
  });
});

describe('no per-frame writes (SAVE-03)', () => {
  it('coalesces a burst of clock readings and events into a few sequential saves, keeping the last', async () => {
    const { controller, store } = setup();
    store.saveDelayMs = 5;
    await controller.start({ seed: 1 });
    const burst = [];
    for (let i = 1; i <= 60; i += 1) burst.push(controller.dispatch({ type: 'clockSynced', elapsedMs: i * 80, clockStarted: true }));
    burst.push(controller.dispatch({ type: 'levelStarted', level: 1, health: 3, maxHealth: 3 }));
    await Promise.all(burst);
    await controller.flush();
    expect(store.writes.length).toBeLessThan(10);
    expect(store.writes.map((w) => w.revision)).toEqual(store.writes.map((_, i) => i + 1));
    expect(store.saves.get('campaign-1')!.state).toMatchObject({ elapsedMs: 4_800, moves: 1 });
  });
});

describe('what Continue says', () => {
  it('names the mode, level, campaign time and the start of the level', () => {
    const f = fixture('v2-relaxed');
    expect(campaignResumeLine(f)).toBe('Relaxed · Level 3 · 12:34 · Resume from start of level');
    expect(adventureModule.resumeLine?.({ ...f, mode: 'relaxed' })).toBe('Relaxed · Level 3 · 12:34 · Resume from start of level');
    expect(campaignResumeLine(fixture('corrupt'))).toBeNull();
    expect(campaignResumeLine(fixture('v9-newer'))).toBeNull();
    expect(formatCampaignTime(3_725_000)).toBe('1:02:05');
  });

  it('says "Practice levels" for a campaign on the bundled practice levels, never for training (#187)', () => {
    const f = fixture('v3-practice');
    const base = f.state as Record<string, unknown>;
    const on = (contentPackId: string | null, mode = 'classic') =>
      campaignResumeLine({ ...f, state: { ...base, mode, rules: { ...rulesFor(mode as AdventureMode) }, contentPackId, ...(contentPackId === null ? { contentVersion: null, engineVersion: null } : {}) } });
    expect(on('ludexa-practice')).toBe('Practice levels · Classic · Level 2 · 1:01 · Resume from start of level');
    expect(on('prince-of-persia')).toBe('Classic · Level 2 · 1:01 · Resume from start of level');
    expect(on(null)).toBe('Classic · Level 2 · 1:01 · Resume from start of level');
    expect(on('ludexa-practice', 'training')).not.toMatch(/^Practice levels/);
  });

  it('records the pinned engine build', () => {
    const vendor = JSON.parse(readFileSync(new URL('../vendor/princejs/vendor-manifest.json', import.meta.url), 'utf8')) as { upstream: { commit: string } };
    expect(vendor.upstream.commit.startsWith(UPSTREAM_COMMIT)).toBe(true);
  });
});
