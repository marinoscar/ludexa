/**
 * How the table looks (issue #22): table colours, card backs, the four-colour deck and
 * the left-handed layout, read from the game's settings (`game.solitaire.<key>`, per
 * profile, stored locally). The settings sheet (#26) edits the same keys.
 *
 * Every table keeps the record's contrast rules (section 9, A6): Text and Muted on the
 * table and on its bars at least 4.5:1, the hint ring (Token) and the focus ring (Text)
 * at least 3:1 on the table, and the Card face outline of backs and empty piles at
 * least 3:1 on the table. `test/appearance.test.ts` checks every one.
 */
import type { GameSettings } from '@ludexa/game-sdk';
import type { Suit } from '../engine/types';

/** The brand's "Solitaire: Felt" tokens (docs/brand/README.md, design record section 9). */
export const FELT = {
  felt: '#0F5B4A',
  deepFelt: '#0B4638',
  cardFace: '#FBFCF8',
  cardBack: '#12715C',
  suitRed: '#C92A3A',
  suitBlack: '#10201B',
  token: '#FFC53D',
  text: '#F4FBF8',
  muted: '#BFE9DB',
} as const;

/** A3: the four-colour deck's additions. */
export const FOUR_COLOR = { S: FELT.suitBlack, H: FELT.suitRed, D: '#1D4ED8', C: '#1E7A34' } as const;

export interface TableColor {
  readonly id: string;
  readonly label: string;
  /** The table. */
  readonly table: string;
  /** Top bar, hint bar, bottom bar. */
  readonly bar: string;
}

const FELT_TABLE: TableColor = { id: 'felt', label: 'Felt green', table: FELT.felt, bar: FELT.deepFelt };

export const TABLE_COLORS: readonly TableColor[] = [
  FELT_TABLE,
  { id: 'ocean', label: 'Ocean blue', table: '#16476A', bar: '#0F3652' },
  { id: 'wine', label: 'Wine red', table: '#5C1E33', bar: '#471727' },
  { id: 'slate', label: 'Slate grey', table: '#2F3B42', bar: '#232D33' },
];

export interface CardBackStyle {
  readonly id: string;
  readonly label: string;
  /** The back's ground. */
  readonly base: string;
  /** The lattice lines and the Ludexa mark (one colour, the mono mark). */
  readonly ink: string;
}

/** The default is the record's: Card back with the mark in Deep felt. */
const FELT_BACK: CardBackStyle = { id: 'felt', label: 'Green', base: FELT.cardBack, ink: FELT.deepFelt };

export const CARD_BACKS: readonly CardBackStyle[] = [
  FELT_BACK,
  { id: 'navy', label: 'Navy', base: '#2B4A86', ink: '#1A2F5A' },
  { id: 'ruby', label: 'Ruby', base: '#A33148', ink: '#6E1C2E' },
  { id: 'amber', label: 'Amber', base: '#B07A10', ink: '#6B4806' },
];

export interface Appearance {
  readonly table: TableColor;
  readonly back: CardBackStyle;
  /** A3, off by default. */
  readonly fourColor: boolean;
  /** 4.4, off by default. */
  readonly leftHanded: boolean;
}

/** The settings keys (under `game.solitaire.`). #26's sheet uses the same ones. */
export const APPEARANCE_KEYS = {
  table: 'tableColor',
  back: 'cardBack',
  fourColor: 'fourColorDeck',
  leftHanded: 'leftHanded',
} as const;

export const DEFAULT_APPEARANCE: Appearance = {
  table: FELT_TABLE,
  back: FELT_BACK,
  fourColor: false,
  leftHanded: false,
};

function byId<T extends { id: string }>(list: readonly T[], id: unknown, fallback: T): T {
  return list.find((item) => item.id === id) ?? fallback;
}

/** The appearance from settings; an unknown or missing value falls back to the default. */
export function readAppearance(settings: Pick<GameSettings, 'get'>): Appearance {
  return {
    table: byId(TABLE_COLORS, settings.get<unknown>(APPEARANCE_KEYS.table, undefined), DEFAULT_APPEARANCE.table),
    back: byId(CARD_BACKS, settings.get<unknown>(APPEARANCE_KEYS.back, undefined), DEFAULT_APPEARANCE.back),
    fourColor: settings.get<unknown>(APPEARANCE_KEYS.fourColor, false) === true,
    leftHanded: settings.get<unknown>(APPEARANCE_KEYS.leftHanded, false) === true,
  };
}

/** The ink of a suit: red and black (A2), or the four-colour deck (A3). */
export function suitColor(suit: Suit, fourColor: boolean): string {
  if (fourColor) return FOUR_COLOR[suit];
  return suit === 'H' || suit === 'D' ? FELT.suitRed : FELT.suitBlack;
}
