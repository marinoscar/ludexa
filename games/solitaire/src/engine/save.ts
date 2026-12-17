import { InvalidStateError } from '@ludexa/game-sdk';
import { RANKS, SUITS, cardIndex, isRun } from './cards';
import { isValidSeed } from './deal';
import { maxPasses } from './rules';
import type { Card, SolitaireState } from './types';

/** The save format version this engine writes and reads. */
export const SAVE_SCHEMA_VERSION = 1;

export type SaveErrorCode =
  | 'unsupported-version'
  | 'not-an-object'
  | 'bad-deal-algorithm'
  | 'bad-seed'
  | 'bad-mode'
  | 'bad-pile'
  | 'bad-card'
  | 'card-count'
  | 'duplicate-card'
  | 'face-down-misplaced'
  | 'face-up-misplaced'
  | 'bad-foundation'
  | 'bad-run'
  | 'bad-waste-fan'
  | 'bad-pass';

/**
 * Thrown by `deserialize` for a payload that is not a valid Solitaire save. It is the
 * SDK's `InvalidStateError` (`code: 'invalid_state'`), so the session controller sets
 * the save aside; `reason` says what is wrong.
 */
export class SolitaireSaveError extends InvalidStateError {
  readonly reason: SaveErrorCode;
  constructor(reason: SaveErrorCode, detail: string) {
    super(`Invalid Solitaire save (${reason}): ${detail}`, 'solitaire');
    this.name = 'SolitaireSaveError';
    this.reason = reason;
  }
}

function fail(code: SaveErrorCode, detail: string): never {
  throw new SolitaireSaveError(code, detail);
}

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function readCard(v: unknown, where: string): Card {
  if (!isObject(v)) fail('bad-card', `${where} is not a card`);
  const { suit, rank, faceUp } = v;
  if (typeof suit !== 'string' || !(SUITS as readonly string[]).includes(suit)) fail('bad-card', `${where} has a bad suit`);
  if (typeof rank !== 'number' || !(RANKS as readonly number[]).includes(rank)) fail('bad-card', `${where} has a bad rank`);
  if (typeof faceUp !== 'boolean') fail('bad-card', `${where} has a bad faceUp`);
  return { suit: suit as Card['suit'], rank: rank as Card['rank'], faceUp };
}

function readPile(v: unknown, where: string): Card[] {
  if (!Array.isArray(v)) fail('bad-pile', `${where} is not an array`);
  return v.map((c, i) => readCard(c, `${where}[${i}]`));
}

function readPiles(v: unknown, n: number, where: string): Card[][] {
  if (!Array.isArray(v) || v.length !== n) fail('bad-pile', `${where} must hold ${n} piles`);
  return v.map((p, i) => readPile(p, `${where}[${i}]`));
}

/**
 * Parse and fully check a state (section 10 of the record): modes, 52 unique cards,
 * stock face down, waste and foundations face up, foundations Ace-up by suit,
 * face-down tableau cards only below face-up ones, face-up runs valid, the waste fan
 * and the pass count within the mode's limits. Returns a fresh state with only known
 * fields; throws `SolitaireSaveError` otherwise.
 */
export function parseState(data: unknown): SolitaireState {
  if (!isObject(data)) fail('not-an-object', 'the state is not an object');
  if (data.dealAlgorithm !== 1) fail('bad-deal-algorithm', 'dealAlgorithm must be 1');
  if (!isValidSeed(data.seed)) fail('bad-seed', 'seed must be an integer from 0 to 4294967295');
  const { drawMode, scoring, timed } = data;
  if (drawMode !== 1 && drawMode !== 3) fail('bad-mode', 'drawMode must be 1 or 3');
  if (scoring !== 'standard' && scoring !== 'vegas' && scoring !== 'none') fail('bad-mode', 'unknown scoring mode');
  if (typeof timed !== 'boolean') fail('bad-mode', 'timed must be a boolean');

  const stock = readPile(data.stock, 'stock');
  const waste = readPile(data.waste, 'waste');
  const foundations = readPiles(data.foundations, 4, 'foundations');
  const tableau = readPiles(data.tableau, 7, 'tableau');

  const all = [stock, waste, ...foundations, ...tableau].flat();
  if (all.length !== 52) fail('card-count', `found ${all.length} cards, expected 52`);
  const seen = new Set<number>();
  for (const c of all) {
    const i = cardIndex(c);
    if (seen.has(i)) fail('duplicate-card', `a card appears twice`);
    seen.add(i);
  }

  if (stock.some((c) => c.faceUp)) fail('face-up-misplaced', 'stock cards must be face down');
  if (waste.some((c) => !c.faceUp)) fail('face-down-misplaced', 'waste cards must be face up');
  foundations.forEach((f, fi) => {
    f.forEach((c, i) => {
      if (!c.faceUp) fail('face-down-misplaced', `foundation ${fi} holds a face-down card`);
      if (c.rank !== i + 1 || c.suit !== f[0].suit) fail('bad-foundation', `foundation ${fi} is not Ace-up in one suit`);
    });
  });
  tableau.forEach((col, ci) => {
    const firstUp = col.findIndex((c) => c.faceUp);
    if (firstUp === -1) return; // all face down (or empty): a top face-down card can be flipped
    const up = col.slice(firstUp);
    if (up.some((c) => !c.faceUp)) fail('face-down-misplaced', `column ${ci} has a face-down card above a face-up one`);
    if (!isRun(up)) fail('bad-run', `column ${ci} face-up cards are not a descending alternating run`);
  });

  const { wasteFan, pass, recycles } = data;
  if (typeof wasteFan !== 'number' || !Number.isInteger(wasteFan) || wasteFan < 0 || wasteFan > Math.min(drawMode, waste.length)) {
    fail('bad-waste-fan', 'wasteFan must be an integer from 0 to min(drawMode, waste size)');
  }
  if (typeof pass !== 'number' || !Number.isInteger(pass) || pass < 1 || pass > maxPasses(scoring, drawMode)) {
    fail('bad-pass', 'pass must be an integer from 1 to the mode limit');
  }
  if (recycles !== pass - 1) fail('bad-pass', 'recycles must equal pass - 1');

  return {
    dealAlgorithm: 1,
    seed: data.seed,
    drawMode,
    scoring,
    timed,
    stock,
    waste,
    wasteFan,
    foundations: foundations as unknown as SolitaireState['foundations'],
    tableau: tableau as unknown as SolitaireState['tableau'],
    pass,
    recycles: pass - 1,
  };
}

/** A type guard over `parseState`. */
export function validate(state: unknown): state is SolitaireState {
  try {
    parseState(state);
    return true;
  } catch (e) {
    if (e instanceof SolitaireSaveError) return false;
    throw e;
  }
}

/** A JSON-safe deep copy of the state (plain objects, arrays, numbers, strings, booleans). */
export function serialize(state: SolitaireState): unknown {
  return JSON.parse(JSON.stringify(state)) as unknown;
}

/** Rebuild a state from `serialize`'s output; throws `SolitaireSaveError` on anything invalid. */
export function deserialize(data: unknown, saveSchemaVersion: number = SAVE_SCHEMA_VERSION): SolitaireState {
  if (saveSchemaVersion !== SAVE_SCHEMA_VERSION) {
    fail('unsupported-version', `save schema version ${String(saveSchemaVersion)} is not supported`);
  }
  return parseState(data);
}
