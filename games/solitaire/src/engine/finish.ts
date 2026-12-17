/**
 * Auto-finish, section 5.4 of the design record (issue #24). Pure.
 *
 * Offered only when the stock and the waste are empty and every tableau card is face up
 * (the strict rule): then each column is one valid run, the lowest-ranked card not yet
 * on a foundation is always a column's top card and its foundation holds exactly its
 * predecessor, so one card can always go up until all 52 are there. The rule holds in
 * every scoring mode, limited Vegas passes included, so a position where auto-finish is
 * offered can never be lost.
 */
import { FOUNDATION_IDS, TABLEAU_IDS } from './cards';
import { play, type SolitaireGame } from './game';
import { fitsFoundation, isWon, reduce } from './rules';
import type { FoundationId, SolitaireAction, SolitaireState, TableauId } from './types';

/** Section 5.4: the stock and the waste are empty, every tableau card is face up, and the game is not won yet. */
export function canAutoFinish(state: SolitaireState): boolean {
  if (isWon(state)) return false;
  if (state.stock.length > 0 || state.waste.length > 0) return false;
  return state.tableau.every((column) => column.every((card) => card.faceUp));
}

/**
 * The next auto-finish move: the lowest-ranked top card of a column to its foundation
 * (tie: the lowest column index); an Ace goes to the lowest empty foundation. Null when
 * auto-finish is not offered (`canAutoFinish` is false).
 */
export function autoFinishAction(state: SolitaireState): (SolitaireAction & { type: 'move' }) | null {
  if (!canAutoFinish(state)) return null;
  let best: { from: TableauId; to: FoundationId; rank: number } | null = null;
  state.tableau.forEach((column, i) => {
    const card = column.at(-1);
    if (!card || (best && card.rank >= best.rank)) return;
    const f = state.foundations.findIndex((foundation) => fitsFoundation(card, foundation));
    if (f >= 0) best = { from: TABLEAU_IDS[i]!, to: FOUNDATION_IDS[f]!, rank: card.rank };
  });
  const found = best as { from: TableauId; to: FoundationId } | null;
  return found ? { type: 'move', from: found.from, to: found.to } : null;
}

/** Every auto-finish move from `state`, in playback order; empty when auto-finish is not offered. */
export function autoFinishActions(state: SolitaireState): SolitaireAction[] {
  const actions: SolitaireAction[] = [];
  let board = state;
  for (let action = autoFinishAction(board); action; action = autoFinishAction(board)) {
    const r = reduce(board, action);
    if ('error' in r) throw new Error(`auto-finish produced an illegal move (${r.error})`);
    actions.push(action);
    board = r.state;
  }
  return actions;
}

/**
 * Play every auto-finish move on `game` (each card is one action, section 5.4) and
 * return the game after each one: `frames[frames.length - 1]` is the won game. The
 * view dispatches the same `actions` at once and shows `frames` one by one; skipping
 * the animation shows the last frame, so the final state and score never depend on
 * the animation. Empty when auto-finish is not offered.
 */
export function finishFrames(game: SolitaireGame): { readonly actions: readonly SolitaireAction[]; readonly frames: readonly SolitaireGame[] } {
  const actions = autoFinishActions(game.board);
  const frames: SolitaireGame[] = [];
  let current = game;
  for (const action of actions) {
    const r = play(current, action);
    if ('error' in r) throw new Error(`auto-finish produced an illegal move (${r.error})`);
    current = r.game;
    frames.push(current);
  }
  return { actions, frames };
}

/** The game after auto-finish (the same as playing `finishFrames(game).actions` one by one). */
export function finishGame(game: SolitaireGame): SolitaireGame {
  return finishFrames(game).frames.at(-1) ?? game;
}
