/**
 * #98: one result per campaign, abandonment per the SDK, and statistics and achievements that
 * keep practice, Practice mode and the practice levels apart from a real campaign. Runs on
 * the cleared fixture pack ids only; "personal-fixture" stands in for an imported pack.
 */
import { createGameController, resultIdFor, type GameResultRecord } from '@ludexa/game-sdk';
import { FakeClock, InMemorySaveStore, sequentialIds } from '@ludexa/game-sdk/testing';
import { describe, expect, it } from 'vitest';
import adventureModule from '../src';
import { adventureManifest } from '../src/manifest';
import { campaignAbandonResult, campaignEngine, CLASSIC_TIME_LIMIT_MS, PRACTICE_PACK_ID, rulesFor, type AdventureMode, type CampaignResult, type CampaignState } from '../src/campaign/engine';
import { ACHIEVEMENTS, adventureResultsSummary, adventureStatistics, formatDuration, readResult } from '../src/campaign/statistics';

const PERSONAL = 'personal-fixture';

function setup(mode: AdventureMode = 'classic', store = new InMemorySaveStore()) {
  const clock = new FakeClock();
  const controller = createGameController({
    manifest: adventureManifest,
    engine: campaignEngine,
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

async function bind(controller: ReturnType<typeof setup>['controller'], pack = PERSONAL) {
  await controller.dispatch({ type: 'contentBound', contentPackId: pack, contentVersion: '1.0.0', engineVersion: 'legacy-1' });
  await controller.dispatch({ type: 'levelStarted', level: 1, health: 3, maxHealth: 3 });
  await controller.dispatch({ type: 'clockSynced', elapsedMs: 1000, clockStarted: true });
}

let n = 0;
function record(result: Partial<CampaignResult> & Pick<CampaignResult, 'outcome' | 'mode'>, finishedAt = (n += 1) * 1000, activeMs = 60_000): GameResultRecord {
  const full: CampaignResult = {
    level: 1,
    deaths: 0,
    levelsCompleted: 0,
    levelsSkipped: 0,
    elapsedMs: 60_000,
    rules: rulesFor(result.mode),
    highestLevel: result.level ?? 1,
    contentPackId: PERSONAL,
    ...result,
  };
  return { id: `result:s${n}`, sessionId: `s${n}`, profileId: 'player-a', gameId: 'retro-adventure', gameVersion: '0.1.0', mode: full.mode, seed: 1, result: full, activeMs, finishedAt };
}

const group = (stats: ReturnType<typeof adventureStatistics>, id: string) => {
  const g = stats.groups.find((x) => x.id === id)!;
  return { ...Object.fromEntries(g.figures.map((f) => [f.id, f.value])), played: g.played };
};
const achievement = (stats: ReturnType<typeof adventureStatistics>, id: string) => stats.achievements.find((a) => a.id === id)!;

describe('one result per campaign (#98)', () => {
  it('records a finished campaign once, with its pack and highest level; a level or a death is never a result', async () => {
    const { controller, store } = setup();
    await controller.start({ seed: 1 });
    await bind(controller);
    await controller.dispatch({ type: 'died', level: 1 });
    await controller.dispatch({ type: 'levelStarted', level: 1, health: 3, maxHealth: 3 });
    await controller.dispatch({ type: 'levelCompleted', level: 1, nextLevel: 2, health: 3, maxHealth: 3, skipped: false });
    await controller.flush();
    expect(store.results.size).toBe(0);
    await controller.dispatch({ type: 'levelStarted', level: 2, health: 3, maxHealth: 3 });
    await controller.dispatch({ type: 'campaignCompleted', level: 2 });
    await controller.flush();
    await controller.finish(); // a retry records nothing more
    const results = [...store.results.values()];
    expect(results).toHaveLength(1);
    expect(results[0]!.id).toBe(resultIdFor(results[0]!.sessionId));
    expect(results[0]!.result).toMatchObject({ outcome: 'won', deaths: 1, levelsCompleted: 2, highestLevel: 2, contentPackId: PERSONAL });
  });

  it('records a lost Classic campaign (time ran out) once', async () => {
    const { controller, store } = setup();
    await controller.start({ seed: 1 });
    await bind(controller);
    await controller.dispatch({ type: 'timerExpired', level: 1 });
    await controller.flush();
    expect([...store.results.values()].map((r) => r.result)).toMatchObject([{ outcome: 'lost', elapsedMs: CLASSIC_TIME_LIMIT_MS }]);
  });

  it('records a campaign the player ends after it began as abandoned, once; not one that never began, nor Training', async () => {
    const { controller, store } = setup();
    await controller.start({ seed: 1 });
    expect(campaignAbandonResult(controller.getSnapshot().state as CampaignState)).toBeNull();
    await bind(controller);
    const result = campaignAbandonResult(controller.getSnapshot().state as CampaignState);
    expect(result).toMatchObject({ outcome: 'abandoned', mode: 'classic', level: 1, contentPackId: PERSONAL });
    expect(await controller.abandon({ result })).toEqual({ recorded: true });
    expect(await controller.abandon({ result })).toEqual({ recorded: false });
    expect(store.results.size).toBe(1);

    const training = setup('training');
    await training.controller.start({ seed: 1 });
    await bind(training.controller, PRACTICE_PACK_ID);
    expect(campaignAbandonResult(training.controller.getSnapshot().state as CampaignState)).toBeNull();
    expect(adventureModule.abandonResult).toBe(campaignAbandonResult);
  });
});

describe('statistics (#98, spec §8.3)', () => {
  it('keeps campaigns, Practice mode and the practice levels apart', () => {
    const stats = adventureStatistics(
      [
        record({ outcome: 'won', mode: 'classic', level: 12, levelsCompleted: 12, deaths: 4, elapsedMs: 41 * 60_000 }),
        record({ outcome: 'lost', mode: 'classic', level: 5, levelsCompleted: 4, deaths: 9, elapsedMs: CLASSIC_TIME_LIMIT_MS }),
        record({ outcome: 'abandoned', mode: 'relaxed', level: 3, levelsCompleted: 2, deaths: 1 }),
        record({ outcome: 'won', mode: 'practice', level: 7, levelsCompleted: 1 }),
        record({ outcome: 'won', mode: 'classic', level: 3, levelsCompleted: 3, elapsedMs: 5 * 60_000, contentPackId: PRACTICE_PACK_ID }),
      ],
      null,
    );
    expect(stats.groups.map((g) => g.id)).toEqual(['campaigns', 'classic', 'relaxed', 'practice', 'practice-levels']);
    expect(group(stats, 'campaigns')).toMatchObject({ played: 3, finished: '1', 'best-time': '41:00', 'highest-level': '12', 'levels-completed': '18', deaths: '14', 'play-time': '3:00' });
    expect(group(stats, 'classic')).toMatchObject({ played: 2, finished: '1', 'best-time': '41:00' });
    expect(group(stats, 'relaxed')).toMatchObject({ played: 1, finished: '0', 'best-time': '—', 'highest-level': '3' });
    expect(group(stats, 'practice')).toMatchObject({ played: 1, finished: '1' });
    expect(group(stats, 'practice-levels')).toMatchObject({ played: 1, finished: '1', 'best-time': '5:00' });
  });

  it('counts only results after a reset; achievements keep every result', () => {
    const results = [record({ outcome: 'won', mode: 'classic', level: 12, elapsedMs: 30 * 60_000 }, 1000), record({ outcome: 'lost', mode: 'relaxed', level: 2 }, 5000)];
    const stats = adventureStatistics(results, 2000);
    expect(group(stats, 'campaigns')).toMatchObject({ played: 1, finished: '0' });
    expect(achievement(stats, 'finish-campaign').earnedAt).toBe(1000);
  });

  it('reads results from before #98 (no pack, no highest level) as practice levels, and skips foreign records', () => {
    const old = record({ outcome: 'won', mode: 'classic', level: 3 });
    const legacy = { ...old, result: { ...(old.result as object), contentPackId: undefined, highestLevel: undefined } };
    expect(readResult(legacy)).toMatchObject({ practicePack: true, highestLevel: 3 });
    expect(readResult({ ...old, result: { score: 10 } })).toBeNull();
    expect(readResult({ ...old, result: null })).toBeNull();
    expect(readResult({ ...old, result: { ...(old.result as object), mode: 'training' } })).toBeNull();
  });

  it('is deterministic: the same results in any order give the same numbers and dates', () => {
    const results = [record({ outcome: 'won', mode: 'classic', level: 12 }), record({ outcome: 'won', mode: 'relaxed', level: 12 }), record({ outcome: 'lost', mode: 'classic', level: 6 })];
    expect(adventureStatistics([...results].reverse(), null)).toEqual(adventureStatistics(results, null));
  });
});

describe('achievements (#98)', () => {
  it('has stable, unique ids and no score, duel or ledge achievement it cannot prove', () => {
    const ids = ACHIEVEMENTS.map((a) => a.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toEqual(['practice-levels', 'first-level', 'level-6', 'finish-campaign', 'finish-classic']);
  });

  it('never credits Practice mode or the practice levels with a campaign achievement', () => {
    const stats = adventureStatistics(
      [
        record({ outcome: 'won', mode: 'practice', level: 12, levelsCompleted: 12 }),
        record({ outcome: 'won', mode: 'classic', level: 3, levelsCompleted: 3, elapsedMs: 60_000, contentPackId: PRACTICE_PACK_ID }),
      ],
      null,
    );
    expect(achievement(stats, 'practice-levels')).toMatchObject({ current: 1, earnedAt: expect.any(Number) });
    for (const id of ['first-level', 'level-6', 'finish-campaign', 'finish-classic']) expect(achievement(stats, id)).toMatchObject({ current: 0, earnedAt: null });
  });

  it('earns each on the first result that reaches it, with progress before', () => {
    const stats = adventureStatistics(
      [
        record({ outcome: 'lost', mode: 'classic', level: 4, levelsCompleted: 3 }, 1000),
        record({ outcome: 'won', mode: 'relaxed', level: 12, levelsCompleted: 12 }, 2000),
        record({ outcome: 'lost', mode: 'classic', level: 12, levelsCompleted: 11, elapsedMs: CLASSIC_TIME_LIMIT_MS }, 3000),
      ],
      null,
    );
    expect(achievement(stats, 'first-level').earnedAt).toBe(1000);
    expect(achievement(stats, 'level-6')).toMatchObject({ current: 6, earnedAt: 2000 });
    expect(achievement(stats, 'finish-campaign').earnedAt).toBe(2000);
    // Relaxed has no clock and Classic ran out of time: no "Time to spare" yet.
    expect(achievement(stats, 'finish-classic')).toMatchObject({ current: 0, earnedAt: null });
    const partial = adventureStatistics([record({ outcome: 'abandoned', mode: 'classic', level: 4 })], null);
    expect(achievement(partial, 'level-6')).toMatchObject({ current: 4, target: 6, earnedAt: null });
  });

  it('earns Time to spare only for a Classic win with time left', () => {
    const stats = adventureStatistics([record({ outcome: 'won', mode: 'classic', level: 12, elapsedMs: 59 * 60_000 }, 7000)], null);
    expect(achievement(stats, 'finish-classic').earnedAt).toBe(7000);
  });

  it('an extended Classic win (#205) is a finished campaign, never Time to spare', () => {
    const extended = { ...rulesFor('classic'), timeLimitMs: CLASSIC_TIME_LIMIT_MS + 15 * 60_000 };
    // Finished inside the extra time, and even inside the original 60 minutes after adding time.
    for (const elapsedMs of [70 * 60_000, 50 * 60_000]) {
      const stats = adventureStatistics([record({ outcome: 'won', mode: 'classic', level: 12, elapsedMs, rules: extended }, 7000)], null);
      expect(achievement(stats, 'finish-campaign').earnedAt).toBe(7000);
      expect(achievement(stats, 'finish-classic')).toMatchObject({ current: 0, earnedAt: null });
    }
  });
});

describe('the library line (#98)', () => {
  const settings = (resetAt: number | null = null) => ({ get: <T,>(key: string, fallback: T) => (key === 'stats.resetAt' && resetAt !== null ? (resetAt as T) : fallback) });

  it('says the best Classic time, then campaigns finished, then the highest level, then the practice levels', () => {
    expect(adventureResultsSummary([], settings())).toBeNull();
    expect(adventureResultsSummary([record({ outcome: 'won', mode: 'classic', level: 3, contentPackId: PRACTICE_PACK_ID })], settings())).toBe('Practice levels finished');
    expect(adventureResultsSummary([record({ outcome: 'lost', mode: 'classic', level: 5 })], settings())).toBe('Highest level: 5');
    expect(adventureResultsSummary([record({ outcome: 'won', mode: 'relaxed', level: 12 })], settings())).toBe('Campaigns finished: 1');
    expect(adventureResultsSummary([record({ outcome: 'won', mode: 'classic', level: 12, elapsedMs: 41 * 60_000 + 12_000 })], settings())).toBe('Classic: best 41:12');
  });

  it('an extended Classic win (#205) never shows as the best Classic time', () => {
    const extended = { ...rulesFor('classic'), timeLimitMs: CLASSIC_TIME_LIMIT_MS + 15 * 60_000 };
    expect(adventureResultsSummary([record({ outcome: 'won', mode: 'classic', level: 12, elapsedMs: 70 * 60_000, rules: extended })], settings())).toBe('Campaigns finished: 1');
  });

  it('respects a statistics reset', () => {
    expect(adventureResultsSummary([record({ outcome: 'lost', mode: 'classic', level: 5 }, 1000)], settings(2000))).toBeNull();
  });

  it('formats durations', () => {
    expect(formatDuration(0)).toBe('0:00');
    expect(formatDuration(61_500)).toBe('1:01');
    expect(formatDuration(3_725_000)).toBe('1:02:05');
  });
});
