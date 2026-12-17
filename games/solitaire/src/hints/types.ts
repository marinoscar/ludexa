import type { PileId, SolitaireAction } from '../engine/types';

/** The tiers of section 5.2 of the design record, best first. */
export type HintRank = 'H1' | 'H2' | 'H3' | 'H4' | 'H5' | 'H6' | 'H7' | 'H8';

/** The rules of section 5.1 that make a legal move pointless. */
export type PointlessReason = 'P1' | 'P2' | 'P3' | 'P4' | 'P5';

/** One suggestion. A hint never plays its action: the controller does, only on the player's own input. */
export interface Hint {
  /** The action the hint suggests; `reduce(state, hint.action)` accepts it. */
  readonly action: SolitaireAction;
  readonly rank: HintRank;
  /**
   * What to ring: the pile, and the index (bottom first) of the unit's head card in it.
   * A draw points at the stock's top card; a recycle at the waste's bottom card (index 0).
   */
  readonly source: { readonly pile: PileId; readonly index: number };
  /** What to outline: the destination pile (the waste for a draw, the stock for a recycle). */
  readonly target: { readonly pile: PileId };
  /** One line for screen readers, e.g. "Move Seven of hearts onto Eight of clubs in column 4". */
  readonly text: string;
}

export interface HintOptions {
  /**
   * The previous accepted action, for P3 ("the exact reverse of the previous action").
   * Pass the action the controller last accepted (after an undo: the action before it, or none).
   */
  readonly previous?: SolitaireAction;
}
