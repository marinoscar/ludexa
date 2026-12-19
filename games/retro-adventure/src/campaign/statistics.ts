/**
 * Retro Adventure's statistics, achievements and library line (#98, spec §8.3), computed,
 * pure, from the profile's immutable campaign results. One result per campaign (the SDK's
 * `resultIdFor(sessionId)`): a level, a death or a room is never a result of its own.
 *
 * Runs are kept apart honestly:
 * - **Campaigns** are Classic and Relaxed runs on the player's own imported game files;
 * - **Practice mode** (not credited) has its own group;
 * - **Practice levels** are runs of the bundled practice pack, in any mode;
 * - Training records nothing.
 *
 * No score is invented and there is no leaderboard: these are self-reported, offline records.
 * Achievements that need a mid-level milestone (a first ledge grab, a first duel) are not
 * offered: the SDK keeps no durable milestone record, and a result cannot prove them.
 */
import type { AchievementStatus, GameResultRecord, GameSettings, GameStatistics, StatFigure, StatGroup } from '@ludexa/game-sdk';
import { sinceReset, statsResetAt } from '@ludexa/game-sdk';
import { CLASSIC_TIME_LIMIT_MS, PRACTICE_PACK_ID, isAdventureMode, type AdventureMode } from './state';

/** A campaign result as statistics read it; older or damaged records are read defensively. */
export interface ReadResult {
  readonly id: string;
  readonly outcome: 'won' | 'lost' | 'abandoned';
  readonly mode: AdventureMode;
  readonly highestLevel: number;
  readonly levelsCompleted: number;
  readonly deaths: number;
  /** The campaign clock (active play of the campaign). */
  readonly elapsedMs: number;
  readonly activeMs: number;
  readonly finishedAt: number;
  readonly credit: boolean;
  readonly timeLimitMs: number | null;
  /** Played on the bundled practice pack (also every result from before #98, when it was the only pack). */
  readonly practicePack: boolean;
}

const nonNegative = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0);

/** One record read, or null when it is not a Retro Adventure campaign result. */
export function readResult(record: GameResultRecord): ReadResult | null {
  const r = record.result as Record<string, unknown> | null;
  if (typeof r !== 'object' || r === null) return null;
  const outcome = r.outcome;
  if (outcome !== 'won' && outcome !== 'lost' && outcome !== 'abandoned') return null;
  const mode = isAdventureMode(r.mode) ? r.mode : isAdventureMode(record.mode) ? record.mode : null;
  if (mode === null || mode === 'training') return null;
  const rules = (typeof r.rules === 'object' && r.rules !== null ? r.rules : {}) as Record<string, unknown>;
  const level = nonNegative(r.level);
  const pack = typeof r.contentPackId === 'string' ? r.contentPackId : null;
  return {
    id: record.id,
    outcome,
    mode,
    highestLevel: Math.max(level, nonNegative(r.highestLevel)),
    levelsCompleted: nonNegative(r.levelsCompleted),
    deaths: nonNegative(r.deaths),
    elapsedMs: nonNegative(r.elapsedMs),
    activeMs: nonNegative(record.activeMs),
    finishedAt: nonNegative(record.finishedAt),
    credit: typeof rules.credit === 'boolean' ? rules.credit : mode !== 'practice',
    timeLimitMs: typeof rules.timeLimitMs === 'number' ? rules.timeLimitMs : mode === 'classic' ? CLASSIC_TIME_LIMIT_MS : null,
    practicePack: pack === null || pack === PRACTICE_PACK_ID,
  };
}

/** `m:ss`, or `h:mm:ss` from an hour. */
export function formatDuration(ms: number): string {
  const total = Math.floor(ms / 1000);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = String(total % 60).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
}

/** A credited campaign on the player's own game files. */
const isCampaign = (r: ReadResult): boolean => !r.practicePack && r.credit;
/**
 * Finished with time left on the original 60-minute Classic clock. A run the player
 * extended (#205) is a finished campaign, but never this: its limit is over 60 minutes.
 */
const withTimeLeft = (r: ReadResult): boolean => r.mode === 'classic' && r.outcome === 'won' && r.timeLimitMs === CLASSIC_TIME_LIMIT_MS && r.elapsedMs < r.timeLimitMs;

const GROUPS: readonly { id: string; label: string; test: (r: ReadResult) => boolean }[] = [
  { id: 'campaigns', label: 'Campaigns', test: isCampaign },
  { id: 'classic', label: 'Classic', test: (r) => isCampaign(r) && r.mode === 'classic' },
  { id: 'relaxed', label: 'Relaxed', test: (r) => isCampaign(r) && r.mode === 'relaxed' },
  { id: 'practice', label: 'Practice mode (not counted)', test: (r) => !r.practicePack && r.mode === 'practice' },
  { id: 'practice-levels', label: 'Practice levels', test: (r) => r.practicePack },
];

function figures(list: readonly ReadResult[]): StatFigure[] {
  const won = list.filter((r) => r.outcome === 'won');
  const best = won.length ? Math.min(...won.map((r) => r.elapsedMs)) : null;
  const highest = list.length ? Math.max(...list.map((r) => r.highestLevel)) : null;
  const sum = (pick: (r: ReadResult) => number) => list.reduce((t, r) => t + pick(r), 0);
  return [
    { id: 'played', label: 'Played', value: String(list.length) },
    { id: 'finished', label: 'Finished', value: String(won.length) },
    { id: 'best-time', label: 'Best time', value: best === null ? '—' : formatDuration(best) },
    { id: 'highest-level', label: 'Highest level', value: highest === null ? '—' : String(highest) },
    { id: 'levels-completed', label: 'Levels completed', value: String(sum((r) => r.levelsCompleted)) },
    { id: 'deaths', label: 'Deaths', value: String(sum((r) => r.deaths)) },
    { id: 'play-time', label: 'Play time', value: formatDuration(sum((r) => r.activeMs)) },
  ];
}

/** Earliest first: the order achievements are earned in (ties broken by id, so the date is stable). */
const chronological = (a: ReadResult, b: ReadResult): number => a.finishedAt - b.finishedAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

interface AchievementRule {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly target: number;
  /** Progress one result shows towards the target. */
  readonly progress: (r: ReadResult) => number;
}

/** Stable ids, never reused (spec §8.3). */
export const ACHIEVEMENTS: readonly AchievementRule[] = [
  { id: 'practice-levels', title: 'Practice levels', description: 'Finish the practice levels.', target: 1, progress: (r) => (r.practicePack && r.outcome === 'won' ? 1 : 0) },
  { id: 'first-level', title: 'First level', description: 'Complete a level of a Classic or Relaxed campaign on your game files.', target: 1, progress: (r) => (isCampaign(r) ? Math.min(1, r.levelsCompleted) : 0) },
  { id: 'level-6', title: 'Level 6', description: 'Reach level 6 in a Classic or Relaxed campaign on your game files.', target: 6, progress: (r) => (isCampaign(r) ? r.highestLevel : 0) },
  { id: 'finish-campaign', title: 'The end', description: 'Finish a Classic or Relaxed campaign on your game files.', target: 1, progress: (r) => (isCampaign(r) && r.outcome === 'won' ? 1 : 0) },
  { id: 'finish-classic', title: 'Time to spare', description: 'Finish a Classic campaign on your game files within the original 60 minutes, without adding time.', target: 1, progress: (r) => (isCampaign(r) && withTimeLeft(r) ? 1 : 0) },
];

function achievements(all: readonly ReadResult[]): AchievementStatus[] {
  const ordered = [...all].sort(chronological);
  return ACHIEVEMENTS.map((rule) => {
    let current = 0;
    let earnedAt: number | null = null;
    for (const r of ordered) {
      current = Math.max(current, Math.min(rule.target, rule.progress(r)));
      if (earnedAt === null && current >= rule.target) earnedAt = r.finishedAt;
    }
    return { id: rule.id, title: rule.title, description: rule.description, current, target: rule.target, earnedAt };
  });
}

const readAll = (results: readonly GameResultRecord[]): ReadResult[] => results.map(readResult).filter((r): r is ReadResult => r !== null);

/** `GameModule.statistics`: statistics count results after `resetAt`; achievements count every result. */
export function adventureStatistics(results: readonly GameResultRecord[], resetAt: number | null): GameStatistics {
  const all = readAll(results);
  const counted = sinceReset(all, resetAt);
  const groups: StatGroup[] = GROUPS.map((g) => {
    const list = counted.filter(g.test);
    return { id: g.id, label: g.label, played: list.length, figures: figures(list) };
  });
  return { groups, achievements: achievements(all) };
}

/** `GameModule.resultsSummary`: one line for the library card, or null with nothing to say. */
export function adventureResultsSummary(results: readonly GameResultRecord[], settings: Pick<GameSettings, 'get'>): string | null {
  const counted = sinceReset(readAll(results), statsResetAt(settings));
  const campaigns = counted.filter(isCampaign);
  const classicWins = campaigns.filter(withTimeLeft);
  if (classicWins.length) return `Classic: best ${formatDuration(Math.min(...classicWins.map((r) => r.elapsedMs)))}`;
  const finished = campaigns.filter((r) => r.outcome === 'won').length;
  if (finished) return `Campaigns finished: ${finished}`;
  if (campaigns.length) return `Highest level: ${Math.max(...campaigns.map((r) => r.highestLevel))}`;
  if (counted.some((r) => r.practicePack && r.outcome === 'won')) return 'Practice levels finished';
  return null;
}
