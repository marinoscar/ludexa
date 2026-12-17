# @ludexa/game-solitaire

Klondike Solitaire (game id `solitaire`): a pure TypeScript engine. The rules are fixed by the design record [docs/decisions/solitaire.md](../../docs/decisions/solitaire.md) (cited here as R1..R15, D1..D5). The engine uses no React, clock, storage, animation or network: every function is a pure function of its arguments, and states are immutable.

```bash
npm run test:unit --workspace=@ludexa/game-solitaire    # vitest, including the fast-check property tests
npm run check:types --workspace=@ludexa/game-solitaire
```

## Layout

| Path | What |
|---|---|
| `src/engine/types.ts` | Card, state, action, `MoveRecord`, error codes |
| `src/engine/rng.ts` | `mulberry32`, exactly as D3 |
| `src/engine/deal.ts` | `shuffledDeck` (D2 + D4) and `deal` (R2) |
| `src/engine/rules.ts` | `reduce`, `legalMoves`, `isWon`, pass limits |
| `src/engine/save.ts` | `serialize`, `deserialize`, `parseState`, `validate`, `SolitaireSaveError` |
| `src/engine/index.ts` | `create`, `getResult` and the `solitaireEngine` object |
| `src/manifest.ts` | `solitaireManifest` (the SDK `GameManifest`: modes `draw-1`/`draw-3`, category `cards`, offline), `solitaireFelt` (the theme), `optionsForMode` |
| `test/` | rule tests, property tests, save tests, the deal vectors and snapshots, the scripted win (`fixtures/winning-game.json`, found by `helpers/solver.ts`; regenerate with `npx tsx games/solitaire/test/helpers/find-win.ts`) |

## State model

```ts
interface Card { suit: 'C' | 'D' | 'H' | 'S'; rank: 1..13; faceUp: boolean }

interface SolitaireState {
  dealAlgorithm: 1;                 // D5
  seed: number;                     // D1, 0..4294967295
  drawMode: 1 | 3;
  scoring: 'standard' | 'vegas' | 'none';
  timed: boolean;                   // Standard with Timed (section 3.2)
  stock: Card[];                    // face down
  waste: Card[];                    // face up
  wasteFan: number;                 // R10: cards of the latest draw still on the waste (0..drawMode)
  foundations: [Card[], Card[], Card[], Card[]];   // F0..F3
  tableau: [Card[] x 7];            // T0..T6
  pass: number;                     // 1 at the deal, +1 per recycle
  recycles: number;                 // always pass - 1
}
```

Every pile array is bottom first: the **last element is the top**. The next card a draw takes is `stock[stock.length - 1]`; with the deal of R2 that is `deck[28]`. Piles are named by `PileId`: `'stock' | 'waste' | 'F0'..'F3' | 'T0'..'T6'`.

Modes are fixed per game (R14). A state produced by the engine never has a face-down card on top of a column (R8, auto-flip).

## The engine contract

`solitaireEngine` is typed as the game SDK's `GameEngine<SolitaireState, SolitaireAction, SolitaireOptions, SolitaireResult>` (`@ludexa/game-sdk`, its only dependency):

```ts
create(options?: SolitaireOptions, rng?: Pick<Rng, 'state'>): SolitaireState
reduce(state, action): { state; events: GameEvent[] } | { error: SolitaireErrorCode }   // event = { type: record.kind, payload: MoveRecord }
validate(state: unknown): state is SolitaireState
serialize(state): unknown                       // JSON-safe
deserialize(data: unknown, saveSchemaVersion = 1): SolitaireState   // throws SolitaireSaveError (an SDK InvalidStateError)
getResult(state): SolitaireResult | null        // null until won: won, cardsOnFoundations, seed, modes, pass, recycles
isFinished(state): boolean                      // = isWon
```

`SolitaireOptions` is `{ seed?, drawMode? = 1, scoring? = 'standard', timed? = false }`. The deal depends on the seed alone (D3, D4: the engine's own `mulberry32` and Fisher–Yates, never the SDK's RNG). Without `seed`, `create` uses `rng.state()`: the session controller passes a fresh `createRng(seed)`, whose state is the seed, so the deal's seed is the session's seed. The plain `reduce` export returns the `MoveRecord`s themselves; `reduceForSdk` (what `solitaireEngine.reduce` is) wraps each in a `GameEvent`.

The manifest's modes are `draw-1` and `draw-3`; `optionsForMode(mode, { scoring?, timed? })` gives the engine options for a controller. Scoring and Timed are new-game options, not modes (R14). The theme `solitaireFelt` maps the brand's "Solitaire: Felt" onto the SDK roles (ground Felt, surface Deep felt, raised and divider Card back, text Text, muted Muted, primary and accent Token, onPrimary Suit black) and passes `assertThemeContrast`. The game is not registered in `@ludexa/game-registry` yet, and has no view (the board is #22).

Also exported: `legalMoves(state): SolitaireAction[]`, `isWon`, `cardsOnFoundations`, `maxPasses(scoring, drawMode)`, `passesLeft(state)`, `moveError(state, from, to, count?)`, `recycleError(state)`, `fitsFoundation`, `fitsTableau`, `shuffledDeck(seed)`, `deal`, `mulberry32`, `parseState`, `cardCode`, `isRed`, `buildsOn`, `isRun`, the pile id lists and `SAVE_SCHEMA_VERSION`.

## Actions

| Action | Rule | Accepted when |
|---|---|---|
| `{ type: 'draw' }` | R9, R10 | the stock is not empty; moves `min(drawMode, stock)` cards face up, one at a time, so the last drawn is on top; `wasteFan` becomes that number |
| `{ type: 'recycle' }` | R11, R12 | the stock is empty, the waste is not, and a pass is left (Standard and None: unlimited; Vegas draw 1: 1 pass; Vegas draw 3: 3 passes). The next pass draws in the same order |
| `{ type: 'move', from, to, count? }` | R3–R7 | `count` (default 1) cards from the top of `from`. Waste → foundation or tableau (top card only); tableau → foundation (one card); tableau → tableau (a face-up run of any length); foundation → tableau (top card only). Only a King or a King-led run onto an empty column. Foundations Ace-up by suit. A move that exposes a face-down card turns it face up in the same action (R8) |
| `{ type: 'flip', column }` | R8 | the column's top card is face down. The engine never produces that position (auto-flip); the action recovers one built elsewhere |

Playing from the waste lowers `wasteFan` by one (R10: the fan shows the cards of the latest draw still there).

### Error codes

A refused action returns `{ error }` and the state is untouched. Codes: `unknown-action`, `unknown-pile`, `stock-empty`, `stock-not-empty`, `waste-empty`, `no-passes-left`, `same-pile`, `bad-source` (from the stock), `bad-target` (to the stock or the waste), `bad-count`, `source-empty`, `face-down-card`, `not-a-run`, `king-only`, `no-build`, `foundation-mismatch`, `foundation-to-foundation`, `nothing-to-flip`.

`deserialize` throws `SolitaireSaveError`, a subclass of the SDK's `InvalidStateError` (so the controller sets such a save aside and deals a new game), with `reason`: `unsupported-version`, `not-an-object`, `bad-deal-algorithm`, `bad-seed`, `bad-mode`, `bad-pile`, `bad-card`, `card-count`, `duplicate-card`, `face-down-misplaced`, `face-up-misplaced`, `bad-foundation`, `bad-run`, `bad-waste-fan`, `bad-pass`. It checks everything section 10 asks: 52 unique cards, the stock face down, the waste and foundations face up, foundations Ace-up in one suit, face-down tableau cards only below face-up ones, face-up runs valid, `wasteFan` within the draw, `pass` within the mode's limit and `recycles = pass - 1`.

## MoveRecord

Every accepted action returns one record in `events`:

```ts
interface MoveRecord {
  kind: 'draw' | 'recycle' | 'wasteToTableau' | 'wasteToFoundation' | 'tableauToFoundation'
      | 'foundationToTableau' | 'tableauToTableau' | 'flip';
  from: PileId;              // 'stock' for a draw, 'waste' for a recycle
  to: PileId;                // 'waste' for a draw, 'stock' for a recycle
  cards: string[];           // codes like 'QD', '10H', bottom first (a draw: in the order drawn)
  flipped: string | null;    // the card turned face up by this action (auto-flip or flip)
  recycleNumber: number | null;   // recycle only: 1 for the game's first recycle, 2 for the second...
  pass: number;              // the pass in progress after the action
}
```

`kind` is the `Kind` of the record's section 3.5, plus `flip`.

## How the next issues hook in

- **Scoring (#19).** The score is a function of the game's modes and its list of `MoveRecord`s: `standardDelta(record.kind, record.flipped !== null, drawMode, record.recycleNumber)` per section 3.5 (an explicit `flip` scores like an auto-flip, +5), and Vegas is `-52 + 5 * cardsOnFoundations(state)`. The move counter and active time live beside the engine state, not in it.
- **Undo and redo (#20).** States are immutable and every action returns a new one, so a history entry can keep the prior state (or the prior state plus the record and the prior move-score). Undo restores it exactly: piles, face-up state, `wasteFan`, `pass` and `recycles`. `create({ seed, drawMode, scoring, timed })` restarts the same deal.
- **Hints and auto-move (#21).** `legalMoves(state)` lists every legal action (pointless ones included, section 5.1) in a fixed order: flips, draw, recycle, waste moves, tableau moves (each column, deepest unit first), foundation moves. Rank it by section 5.2; `moveError` and `recycleError` explain a refusal, and `passesLeft` drives "no more passes" (R12) and the "drawing cannot help" check of section 5.3.
