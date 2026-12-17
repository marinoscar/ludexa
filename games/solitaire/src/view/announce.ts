/**
 * What the live region says after a change of the game (design record A7, issue #23).
 * Pure: it compares the game before and after, so a move, an undo or a redo is announced
 * the same way whichever input made it (tap, drag, keyboard, a button).
 *
 * "Seven of hearts to the hearts foundation. Score 35."  ·  "Drew Queen of diamonds"
 * "Stock refilled, pass 2"  ·  "Undo: Seven of hearts back to column 2"
 */
import type { SolitaireGame } from '../engine/game';
import type { CardCode, MoveRecord, PileId, Rank, Suit } from '../engine/types';
import { cardName } from '../hints/text';

const RANK_OF: Record<string, Rank> = { A: 1, J: 11, Q: 12, K: 13 };
const SUIT_PLURAL: Record<Suit, string> = { C: 'clubs', D: 'diamonds', H: 'hearts', S: 'spades' };

/** "QD" → "Queen of diamonds". */
export function codeName(code: CardCode): string {
  const suit = code.slice(-1) as Suit;
  const r = code.slice(0, -1);
  return cardName({ suit, rank: RANK_OF[r] ?? (Number(r) as Rank) });
}

function list(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? '';
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

/** "column 4", "the waste", "the stock", "the hearts foundation". */
export function placeName(pile: PileId, suitOnIt?: Suit): string {
  if (pile === 'stock') return 'the stock';
  if (pile === 'waste') return 'the waste';
  if (pile.startsWith('F')) return suitOnIt ? `the ${SUIT_PLURAL[suitOnIt]} foundation` : 'the foundation';
  return `column ${Number(pile.slice(1)) + 1}`;
}

function unitName(cards: readonly CardCode[]): string {
  const head = codeName(cards[0]!);
  return cards.length > 1 ? `${head} and ${cards.length - 1} card${cards.length > 2 ? 's' : ''}` : head;
}

/** One record, as done: "Seven of hearts to column 4. Turned up Nine of spades." */
export function describeRecord(record: MoveRecord): string {
  switch (record.kind) {
    case 'draw':
      return `Drew ${list(record.cards.map(codeName))}`;
    case 'recycle':
      return `Stock refilled, pass ${record.pass}`;
    case 'flip':
      return `Turned up ${record.flipped ? codeName(record.flipped) : 'a card'}`;
    default: {
      const suit = record.cards[0]?.slice(-1) as Suit | undefined;
      const text = `${unitName(record.cards)} to ${placeName(record.to, suit)}`;
      return record.flipped ? `${text}. Turned up ${codeName(record.flipped)}` : text;
    }
  }
}

/** One record, taken back: "Seven of hearts back to column 2". */
export function describeUndo(record: MoveRecord): string {
  switch (record.kind) {
    case 'draw':
      return `${list(record.cards.map(codeName))} back to the stock`;
    case 'recycle':
      return `waste restored, pass ${record.pass - 1}`;
    case 'flip':
      return `${record.flipped ? codeName(record.flipped) : 'card'} turned back down`;
    default: {
      const suit = record.cards[0]?.slice(-1) as Suit | undefined;
      return `${unitName(record.cards)} back to ${placeName(record.from, suit)}`;
    }
  }
}

/**
 * The announcement for the change from `before` to `after`, or null when the board did
 * not change (a hint, a refused input). `score` is the score text to append ("35"), or
 * empty when the mode shows none.
 */
export function describeChange(before: SolitaireGame, after: SolitaireGame, score = ''): string | null {
  if (before === after || before.board === after.board) return null;
  const tail = score !== '' ? ` Score ${score}.` : '';
  const b = before.history.length;
  const a = after.history.length;
  if (a < b) {
    const undone = before.history.slice(a).reverse();
    return `Undo: ${undone.map((e) => describeUndo(e.record)).join('. ')}.${tail}`;
  }
  if (a > b && after.history[b - 1] === before.history[b - 1]) {
    const done = after.history.slice(b).map((e) => describeRecord(e.record)).join('. ');
    const next = before.redo.at(-1);
    const redone = next !== undefined && after.redo.length === before.redo.length - 1 && JSON.stringify(next.action) === JSON.stringify(after.history[b]!.action);
    return `${redone ? 'Redo: ' : ''}${done}.${tail}`;
  }
  return null; // a different game (new deal, restart): the shell says so
}
