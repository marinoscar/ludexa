/**
 * Klondike types. The rules these types carry are fixed by the design record,
 * `docs/decisions/solitaire.md` (cited below as R1..R15 and D1..D5).
 */

/** Clubs, diamonds, hearts, spades: the deck order of D2. */
export type Suit = 'C' | 'D' | 'H' | 'S';

/** Ace is 1, Jack 11, Queen 12, King 13. */
export type Rank = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12 | 13;

export interface Card {
  readonly suit: Suit;
  readonly rank: Rank;
  readonly faceUp: boolean;
}

export type DrawMode = 1 | 3;

/** Section 3 of the record. Timed is a separate flag that only Standard uses. */
export type ScoringMode = 'standard' | 'vegas' | 'none';

export type FoundationId = 'F0' | 'F1' | 'F2' | 'F3';
export type TableauId = 'T0' | 'T1' | 'T2' | 'T3' | 'T4' | 'T5' | 'T6';
/** The 13 piles of section 1. */
export type PileId = 'stock' | 'waste' | FoundationId | TableauId;

/**
 * The whole game position. Immutable: the engine never mutates a state it is given;
 * every accepted action returns a new object (unchanged piles are shared).
 *
 * Array order: index 0 is the bottom of a pile, the last element is its top.
 * So `stock[stock.length - 1]` is the next card a draw takes, and the top card of
 * column `Tn` is `tableau[n][tableau[n].length - 1]`.
 */
export interface SolitaireState {
  /** D5: the deal algorithm that produced this game. */
  readonly dealAlgorithm: 1;
  /** D1: the 32-bit unsigned seed. */
  readonly seed: number;
  readonly drawMode: DrawMode;
  readonly scoring: ScoringMode;
  /** Section 3.2: Standard with Timed. Stored for every mode, only meaningful for Standard. */
  readonly timed: boolean;
  /** Face down. */
  readonly stock: readonly Card[];
  /** Face up. */
  readonly waste: readonly Card[];
  /**
   * R10: how many cards of the latest draw are still on the waste (0 to `drawMode`).
   * The UI fans this many top waste cards; with 0 it shows the top card only.
   */
  readonly wasteFan: number;
  readonly foundations: readonly [readonly Card[], readonly Card[], readonly Card[], readonly Card[]];
  readonly tableau: readonly [
    readonly Card[],
    readonly Card[],
    readonly Card[],
    readonly Card[],
    readonly Card[],
    readonly Card[],
    readonly Card[],
  ];
  /** Section 1: the current pass through the stock; 1 at the deal, +1 per recycle. */
  readonly pass: number;
  /** Recycles made so far; always `pass - 1`. */
  readonly recycles: number;
}

export interface SolitaireOptions {
  /** D1: a 32-bit unsigned seed. When absent, `create` takes one from the RNG it is given. */
  readonly seed?: number;
  readonly drawMode?: DrawMode;
  readonly scoring?: ScoringMode;
  readonly timed?: boolean;
}

export type SolitaireAction =
  /** R9, R10: draw one or up to three cards from the stock. */
  | { readonly type: 'draw' }
  /** R11, R12: turn the waste over into the stock. */
  | { readonly type: 'recycle' }
  /**
   * Move a unit. `count` (default 1) is the number of cards taken from the top of
   * `from`; more than 1 only from a tableau column to another (R4).
   */
  | { readonly type: 'move'; readonly from: PileId; readonly to: PileId; readonly count?: number }
  /**
   * Turn a face-down top card of a column face up. Auto-flip (R8) means a state the
   * engine produced never needs it; it exists to recover a position built elsewhere.
   */
  | { readonly type: 'flip'; readonly column: TableauId };

/** The `Kind` of the record's section 3.5, plus `flip` for the explicit flip action. */
export type MoveKind =
  | 'draw'
  | 'recycle'
  | 'wasteToTableau'
  | 'wasteToFoundation'
  | 'tableauToFoundation'
  | 'foundationToTableau'
  | 'tableauToTableau'
  | 'flip';

/** A card's short code: rank then suit, as in the record (`10H`, `QD`, `AS`). */
export type CardCode = string;

/**
 * What one accepted action did. Scoring (#19) is a deterministic function of the list
 * of these records and the game's modes; undo (#20) and hints (#21) read them too.
 */
export interface MoveRecord {
  readonly kind: MoveKind;
  /** Source pile (`stock` for a draw, `waste` for a recycle, the column for a flip). */
  readonly from: PileId;
  /** Destination pile (`waste` for a draw, `stock` for a recycle, the column for a flip). */
  readonly to: PileId;
  /** The cards that changed pile, bottom first (for a draw: in the order drawn). Empty for a flip. */
  readonly cards: readonly CardCode[];
  /** R8: the card turned face up by this action (auto-flip, or the explicit flip), else null. */
  readonly flipped: CardCode | null;
  /** For a recycle: 1 for the game's first recycle, 2 for the second... (section 3.5). Else null. */
  readonly recycleNumber: number | null;
  /** The pass in progress after the action. */
  readonly pass: number;
}

/** Stable codes for refused actions. */
export type SolitaireErrorCode =
  | 'unknown-action'
  | 'unknown-pile'
  | 'stock-empty'
  | 'stock-not-empty'
  | 'waste-empty'
  | 'no-passes-left'
  | 'same-pile'
  | 'bad-source'
  | 'bad-target'
  | 'bad-count'
  | 'source-empty'
  | 'face-down-card'
  | 'not-a-run'
  | 'king-only'
  | 'no-build'
  | 'foundation-mismatch'
  | 'foundation-to-foundation'
  | 'nothing-to-flip'
  /** R15: undo with an empty history, redo with an empty redo stack. */
  | 'nothing-to-undo'
  | 'nothing-to-redo';

export type ReduceResult =
  | { readonly state: SolitaireState; readonly events: readonly MoveRecord[] }
  | { readonly error: SolitaireErrorCode };

/** A game's result: the outcome facts the engine knows (the time-dependent score: `scoreResult`). */
export interface SolitaireResult {
  readonly won: boolean;
  readonly cardsOnFoundations: number;
  readonly seed: number;
  readonly dealAlgorithm: 1;
  readonly drawMode: DrawMode;
  readonly scoring: ScoringMode;
  readonly timed: boolean;
  readonly pass: number;
  readonly recycles: number;
  /**
   * `won` at the win (the SDK's `getResult`); `lost` for a played attempt ended without
   * a win (`abandonResult`: new game, restart, deleted save; S4–S6).
   */
  readonly outcome: 'won' | 'lost';
  /** Section 1: actions on the undo stack at the win. */
  readonly moves: number;
  /** The running score at the win (Standard move-score, Vegas score, 0 for None), before any time rule. */
  readonly moveScore: number;
  /** Hints shown in the game (#21). */
  readonly hintsUsed: number;
  /** S9: undos and redos used (achievements only; statistics ignore them). */
  readonly undosUsed: number;
  readonly redosUsed: number;
}
