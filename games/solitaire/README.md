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
| `src/engine/save.ts` | the board's format: `serializeBoard`, `deserializeBoard`, `parseState`, `validate`, `SolitaireSaveError` |
| `src/engine/scoring.ts` | section 3: `standardDelta`, `vegasDelta`, `nextScore`, `scoreOf`, the time rules, `scoreToShow` |
| `src/engine/game.ts` | the game (board + history + score + counters): `createGame`, `play`, `moveCount`, `displayScore`, `gameResult`, `scoreResult`, save schema v2 and the v1 migration |
| `src/engine/index.ts` | `create` (a board), `getResult`, `serialize`, `deserialize` and the `solitaireEngine` object |
| `src/format.ts` | `formatScore`, `formatTime` for the top bar |
| `src/manifest.ts` | `solitaireManifest` (the SDK `GameManifest`: modes `draw-1`/`draw-3`, category `cards`, offline), `solitaireFelt` (the theme), `optionsForMode` |
| `test/` | scoring tables and the record's vectors, the save v2 and v1-migration tests (`fixtures/save-v1.json`), active time through the SDK controller, rule tests, property tests, save tests, the deal vectors and snapshots, the scripted win (`fixtures/winning-game.json`, found by `helpers/solver.ts`; regenerate with `npx tsx games/solitaire/test/helpers/find-win.ts`) |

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

## The game (what the SDK runs)

```ts
interface SolitaireGame {
  board: SolitaireState;            // the position
  start: SolitaireState;            // where the history starts: the deal (or a migrated v1 board)
  history: { action; record: MoveRecord; scoreBefore: number }[];   // oldest first; its length is the move count
  score: number;                    // running score: Standard move-score (floored at 0), Vegas score, 0 for None
  everActed: boolean;               // S2
  hintsUsed: number;                // #21 increments it
}
```

`play(game, action)` runs the board's `reduce`, appends the entry and applies `nextScore`; a refused action returns `{ error }` and changes nothing. The score is a fold of the records (`scoreOf`), so a property test checks `game.score === scoreOf(scoring, drawMode, records)` after every action, and Vegas equals `-52 + 5 * cardsOnFoundations`. An explicit `flip` scores +5 in Standard, 0 in Vegas (the design record, 3.1).

**Time.** The engine never reads a clock. Active time is the SDK controller's (`ActiveClock`: from the first action, foreground and unpaused only, saved as `activeMs`). The score to show is `displayScore(game, activeMs)` (Standard Timed: penalty, and the bonus on a win; Vegas as is; None `null`). The engine's result holds the running score (`moveScore`), `moves`, `hintsUsed`, `outcome: 'won'`, seed and modes; the SDK's `GameResultRecord` keeps `activeMs` beside it, and `scoreResult(result, activeMs)` adds `activeTimeMs`, `seconds` and the final `score`. Formatters: `formatScore(mode, score)` (`"35"`, `"−52 points"`, `"+208 points"`, `""` for None) and `formatTime(ms)` (`m:ss`, `h:mm:ss`).

**Saves.** `SAVE_SCHEMA_VERSION` is 2: `serializeGame` writes `{ board, start, history, score, everActed, hintsUsed }`. `deserializeGame` replays the history from `start` and refuses the save unless every action is legal, every stored record and `scoreBefore` equals the replay's, the replay ends on `board` and the score matches. A v1 save (a bare board) is migrated by `migrateGame` (the SDK's `migrate`): it becomes `start` and `board` with an empty history, the position's score (Standard 0, Vegas from its foundations), and `everActed` unless it is still the plain deal.

## The engine contract

`solitaireEngine` is typed as the game SDK's `GameEngine<SolitaireGame, SolitaireAction, SolitaireOptions, SolitaireResult>` (`@ludexa/game-sdk`, its only dependency):

```ts
create(options?: SolitaireOptions, rng?: Pick<Rng, 'state'>): SolitaireGame       // createGame
reduce(game, action): { state: SolitaireGame; events: GameEvent[] } | { error }    // event = { type: record.kind, payload: MoveRecord }
validate(value: unknown): value is SolitaireGame                                   // validateGame
serialize(game): unknown                                                           // save schema v2
deserialize(data: unknown, saveSchemaVersion = 2): SolitaireGame                   // v1 is migrated; throws SolitaireSaveError (an SDK InvalidStateError)
getResult(game): SolitaireResult | null                                            // null until won
isFinished(game): boolean
migrate(data, fromVersion): unknown                                                // v1 -> v2
```

`SolitaireOptions` is `{ seed?, drawMode? = 1, scoring? = 'standard', timed? = false }`. The deal depends on the seed alone (D3, D4: the engine's own `mulberry32` and Fisher–Yates, never the SDK's RNG). Without `seed`, `create` uses `rng.state()`: the session controller passes a fresh `createRng(seed)`, whose state is the seed, so the deal's seed is the session's seed. The board-level `reduce` export returns the `MoveRecord`s themselves; `play` works on the game; `reduceForSdk` (what `solitaireEngine.reduce` is) wraps each record in a `GameEvent`. `create(options)` still returns a bare board, for rule code and tests.

The manifest's modes are `draw-1` and `draw-3`; `optionsForMode(mode, { scoring?, timed? })` gives the engine options for a controller. Scoring and Timed are new-game options, not modes (R14). The theme `solitaireFelt` maps the brand's "Solitaire: Felt" onto the SDK roles (ground Felt, surface Deep felt, raised and divider Card back, text Text, muted Muted, primary and accent Token, onPrimary Suit black) and passes `assertThemeContrast`. The game is not registered in `@ludexa/game-registry` yet, and has no view (the board is #22).

Also exported: `legalMoves(state): SolitaireAction[]`, `isWon`, `cardsOnFoundations`, `maxPasses(scoring, drawMode)`, `passesLeft(state)`, `moveError(state, from, to, count?)`, `recycleError(state)`, `fitsFoundation`, `fitsTableau`, `shuffledDeck(seed)`, `deal`, `mulberry32`, `parseState`, `cardCode`, `isRed`, `buildsOn`, `isRun`, the pile id lists, `SAVE_SCHEMA_VERSION` (2) and `BOARD_SCHEMA_VERSION` (1).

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

- **Scoring (#19)** is done: see "The game" above. The "readable at 360 px" top bar is the board UI's (#22); it calls `displayScore`, `formatScore` and `formatTime`.
- **Undo and redo (#20).** The history is the undo stack: undo can drop the last entry and replay the rest from `start` (or keep prior boards), restoring the board, `wasteFan`, `pass`, `recycles` and `score` (`scoreBefore`) exactly. The redo stack and `undosUsed`/`redosUsed` are #20's to add (a schema v3 with a migration). `createGame({ seed, drawMode, scoring, timed })` restarts the same deal.
- **Hints and auto-move (#21).** `legalMoves(state)` lists every legal action (pointless ones included, section 5.1) in a fixed order: flips, draw, recycle, waste moves, tableau moves (each column, deepest unit first), foundation moves. Rank it by section 5.2; `moveError` and `recycleError` explain a refusal, and `passesLeft` drives "no more passes" (R12) and the "drawing cannot help" check of section 5.3.
