/**
 * Solitaire achievements (issue #27). Local, earned only from recorded results, never
 * gated on the network and never announced by a prompt: the results screen lists what a
 * game earned, the statistics page lists all of them with progress.
 *
 * Deterministic and idempotent: the results are read once per session (S3) in end-time
 * order (S7), and an achievement is earned by the first result that meets it, so its
 * earned date is that result's end time however often, and on however many devices, the
 * same results are read. Hints and undo never change a statistic (S9); only the "without
 * undo" and "without hints" achievements read them. A statistics reset does not take an
 * achievement away (achievements read every result).
 */
import type { AchievementStatus } from '@ludexa/game-sdk';
import { byEnd, type SolitaireResultEntry } from './results';

/** Under five minutes of active time. */
export const QUICK_WIN_MS = 5 * 60 * 1000;

interface Definition {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly target: number;
  /** Progress after `entry` (a win), given the combined win streak including it. */
  readonly progress: (entry: SolitaireResultEntry, streak: number) => number;
}

const winIf = (test: (e: SolitaireResultEntry) => boolean) => (e: SolitaireResultEntry) => (e.won && test(e) ? 1 : 0);

/** The achievements, in the order they are listed. An id is permanent once shipped. */
export const SOLITAIRE_ACHIEVEMENTS: readonly Definition[] = [
  { id: 'first-win', title: 'First win', description: 'Win a game.', target: 1, progress: winIf(() => true) },
  { id: 'draw-3-win', title: 'Three at a time', description: 'Win a game in Draw 3.', target: 1, progress: winIf((e) => e.drawMode === 3) },
  { id: 'no-undo-win', title: 'No going back', description: 'Win a game without using undo.', target: 1, progress: winIf((e) => e.undosUsed === 0) },
  { id: 'no-hint-win', title: 'On your own', description: 'Win a game without a hint.', target: 1, progress: winIf((e) => e.hintsUsed === 0) },
  { id: 'quick-win', title: 'Quick hands', description: 'Win a game in under five minutes.', target: 1, progress: winIf((e) => e.activeTimeMs < QUICK_WIN_MS) },
  { id: 'streak-3', title: 'Hat trick', description: 'Win 3 games in a row.', target: 3, progress: (_e, streak) => streak },
  { id: 'streak-5', title: 'On a roll', description: 'Win 5 games in a row.', target: 5, progress: (_e, streak) => streak },
  { id: 'streak-10', title: 'Unstoppable', description: 'Win 10 games in a row.', target: 10, progress: (_e, streak) => streak },
];

/** An achievement's status, with the session whose result earned it. */
export interface SolitaireAchievementStatus extends AchievementStatus {
  /** The session of the result that earned it, or null while not earned. */
  readonly earnedBy: string | null;
}

/**
 * Every achievement's status from the profile's results (any order; one per session is
 * read). Streak achievements follow the combined streak (S7: every result in end-time
 * order, a loss resets it); their progress is the best streak so far.
 */
export function solitaireAchievements(entries: readonly SolitaireResultEntry[]): SolitaireAchievementStatus[] {
  const seen = new Set<string>();
  const ordered = [...entries].sort(byEnd).filter((e) => (seen.has(e.sessionId) ? false : (seen.add(e.sessionId), true)));
  const current = new Map<string, number>();
  const earned = new Map<string, SolitaireResultEntry>();
  let streak = 0;
  for (const e of ordered) {
    streak = e.won ? streak + 1 : 0;
    if (!e.won) continue;
    for (const a of SOLITAIRE_ACHIEVEMENTS) {
      const value = Math.min(a.target, Math.max(current.get(a.id) ?? 0, a.progress(e, streak)));
      current.set(a.id, value);
      if (value >= a.target && !earned.has(a.id)) earned.set(a.id, e);
    }
  }
  return SOLITAIRE_ACHIEVEMENTS.map((a) => {
    const by = earned.get(a.id) ?? null;
    return {
      id: a.id,
      title: a.title,
      description: a.description,
      current: current.get(a.id) ?? 0,
      target: a.target,
      earnedAt: by?.finishedAt ?? null,
      earnedBy: by?.sessionId ?? null,
    };
  });
}

/** The titles of the achievements `sessionId`'s result earned (the results screen's list). */
export function achievementsEarnedBy(entries: readonly SolitaireResultEntry[], sessionId: string): string[] {
  return solitaireAchievements(entries)
    .filter((a) => a.earnedBy === sessionId)
    .map((a) => a.title);
}
