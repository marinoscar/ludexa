import { isFoundationId, pileIndex } from '../engine/cards';
import type { Card, PileId, SolitaireAction, SolitaireState } from '../engine/types';
import { pileCards } from './classify';

const RANK_NAMES = ['', 'Ace', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Jack', 'Queen', 'King'];
const SUIT_NAMES = { C: 'clubs', D: 'diamonds', H: 'hearts', S: 'spades' } as const;

/** "Seven of hearts": the spoken name the record's announcements use (I2, 5.2). */
export function cardName(card: Pick<Card, 'rank' | 'suit'>): string {
  return `${RANK_NAMES[card.rank]} of ${SUIT_NAMES[card.suit]}`;
}

/** Columns are spoken 1 to 7 (`T0` is "column 1"). */
function columnName(id: PileId): string {
  return `column ${pileIndex(id as 'T0') + 1}`;
}

/**
 * One line for a hint, for screen readers and the hint bar:
 * "Move Seven of hearts onto Eight of clubs in column 4", "Move Ace of spades from the waste to its foundation",
 * "Move King of hearts and 3 cards on it from column 2 to empty column 5", "Draw from the stock",
 * "Turn the waste over into the stock". The UI may prefix "Hint: ".
 */
export function hintText(state: SolitaireState, action: SolitaireAction): string {
  if (action.type === 'draw') return 'Draw from the stock';
  if (action.type === 'recycle') return 'Turn the waste over into the stock';
  if (action.type !== 'move') return '';
  const count = action.count ?? 1;
  const source = pileCards(state, action.from);
  const head = source[source.length - count]!;
  const unit = count > 1 ? `${cardName(head)} and ${count - 1} card${count > 2 ? 's' : ''} on it` : cardName(head);
  const from = action.from === 'waste' ? 'the waste' : isFoundationId(action.from) ? 'its foundation' : columnName(action.from);
  if (isFoundationId(action.to)) return `Move ${unit} from ${from} to its foundation`;
  const dest = pileCards(state, action.to);
  const onto = dest[dest.length - 1];
  if (!onto) return `Move ${unit} from ${from} to empty ${columnName(action.to)}`;
  return `Move ${unit} from ${from} onto ${cardName(onto)} in ${columnName(action.to)}`;
}
