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
| `src/engine/game.ts` | the game (board + history + score + counters): `createGame`, `play`, `moveCount`, `displayScore`, `gameResult`, `scoreResult`, undo/redo, `restartDeal`, `needsConfirmation`, `abandonResult`, save schema v3 and the v1/v2 migrations |
| `src/engine/index.ts` | `create` (a board), `getResult`, `serialize`, `deserialize` and the `solitaireEngine` object |
| `src/persistence.ts` | save and resume (#25): `readSave`, `summarizeSave` / `summarizeGame` (the library's "Resume" card), `newGameOptions`, `SAVE_SET_ASIDE_MESSAGE` |
| `src/settings.ts` | the player's preferences (#26): `PREFERENCE_KEYS`, `readPreferences`, `preferredMode` / `preferredOptions` (the SDK's `defaultMode` / `defaultOptions`), `pendingChanges`, `finishPolicy` |
| `src/format.ts` | `formatScore`, `formatTime` for the top bar |
| `src/engine/finish.ts` | auto-finish (#24): `canAutoFinish`, `autoFinishAction`, `autoFinishActions`, `finishFrames`, `finishGame` |
| `src/results.ts` | a finished game's data (#24, for #27): `readResultRecord`, `scoreBreakdown`, `bucketOf`, `currentStreak`, `bestScore`, `recapResult` |
| `src/view/` | the board (#22): `layout.ts` (pure geometry), `Card.tsx` (card art), `Board.tsx` (the piles), `SolitaireView.tsx` (bars, hint, menu, Finish), `TableMenu.tsx` (the settings sheet), `Results.tsx` (the celebration and the results screen, #24), `SettingsView.tsx` (the sheet on the game's page), `controls.tsx`, `appearance.ts` (tables, backs, four-colour deck), `labels.ts` (screen-reader labels) |
| `src/manifest.ts` | `solitaireManifest` (the SDK `GameManifest`: modes `draw-1`/`draw-3`, category `cards`, offline), `solitaireFelt` (the theme), `optionsForMode` |
| `test/save-resume.test.ts` | save and resume on the real IndexedDB store (fake-indexeddb) through the SDK controller: OFF-03, a save after every action, a kill mid-animation, v1/v2 migrations across relaunches, the corrupt-save recovery, one game per mode, the library card (`helpers/local-save-store.ts` is the shell's save mapping, for tests) |
| `test/` | scoring tables and the record's vectors, the save v3 and v1/v2-migration tests (`fixtures/save-v1.json`, `fixtures/save-v2.json`), active time, undo/redo, new game and restart through the SDK controller, rule tests, property tests, save tests, the deal vectors and snapshots, the scripted win (`fixtures/winning-game.json`, found by `helpers/solver.ts`; regenerate with `npx tsx games/solitaire/test/helpers/find-win.ts`) |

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
  history: { action; record: MoveRecord; scoreBefore: number }[];   // the undo stack, oldest first; its length is the move count
  redo: HistoryEntry[];             // the redo stack, next to redo last; a new action clears it
  score: number;                    // running score: Standard move-score (floored at 0), Vegas score, 0 for None
  everActed: boolean;               // S2: stays true after undoing back to the deal
  hintsUsed: number;                // + 1 per { type: 'hint' } (each hint shown, #23)
  undosUsed: number;                // S9, achievements only
  redosUsed: number;
}
```

`play(game, action)` runs the board's `reduce`, appends the entry and applies `nextScore`; a refused action returns `{ error }` and changes nothing. The score is a fold of the records (`scoreOf`), so a property test checks `game.score === scoreOf(scoring, drawMode, records)` after every action, and Vegas equals `-52 + 5 * cardsOnFoundations`. An explicit `flip` scores +5 in Standard, 0 in Vegas (the design record, 3.1).

**Undo and redo (R15).** `{ type: 'undo' }` and `{ type: 'redo' }` go through the same `play` / SDK `reduce` as every action, so the controller saves after each one. Undo is unlimited: it moves the last history entry to the redo stack, rebuilds the board by replaying the rest of the history from `start` (exact: piles, face-up state, waste fan, pass, recycles) and restores `score` to that entry's `scoreBefore` (no penalty, section 3.1). Redo replays the last undone action. A new action clears the redo stack. Refusals: `nothing-to-undo`, `nothing-to-redo`. Undo and redo are not actions: they never enter the history, and only `undosUsed`/`redosUsed` count them. As SDK events, an undo is `{ type: 'undo', payload: <undone record> }`, a redo is `{ type: 'redo', payload: <record> }` followed by the record's own event. `lastAction(game)` is the last action still on the undo stack (after an undo, the one before the undone one): hints' "previous action" (P3) reads it. `canUndo`, `canRedo` drive the buttons.

**New game and restart this deal (S2, S4–S6).** Pure helpers: `newGame(options)` (= `createGame`), `restartDeal(game)` (the same seed and modes, nothing carried over), `gameOptions(game)`, `needsConfirmation(game)` (= `everActed`: ask only when an action was ever accepted, even if undone), `attemptOutcomeOnAbandon(game)` (`'lost'` for a played game that is not won, else `null`), `abandonResult(game)` (the `outcome: 'lost'` result, or null). The UI does it through the SDK controller:

1. If `needsConfirmation(game)`, ask ("This game counts as a loss"); otherwise go on at once.
2. If `abandonResult(game)` is not null, record it with the store port: `store.recordResult({ id: resultIdFor(sessionId), sessionId, profileId, gameId, gameVersion, mode, seed, result, activeMs: controller.activeMs(), finishedAt })` (the SDK's `abandon()` records no result).
3. `await controller.abandon()`.
4. Open a controller for the chosen mode (keep the draw mode, or change it: `draw-1` / `draw-3`) and `start({ seed })`: the same seed (`gameOptions(game).seed`) to restart, a new one (`randomSeed()`) for a new game.

`test/undo-controller.test.ts` runs exactly this. Keyboard shortcuts (Z, Ctrl+Z, Y, Ctrl+Y, Shift+Z, N) and the placement of Undo, Redo, New and Restart are the UI's (#22, #23; see "Input and motion" below).

**A hint shown (5.2).** `{ type: 'hint' }` goes through `play` / the SDK `reduce` like undo: it is not an action (no history entry, no move, the redo stack, score and `everActed` unchanged, and the board object is the same one) and only adds 1 to `hintsUsed`, which the save (v3 already has the field) and the result carry. As an SDK event: `{ type: 'hint', payload: { hintsUsed } }`. The view dispatches it each time it shows a hint (`test/hint-action.test.ts`).

**Time.** The engine never reads a clock. Active time is the SDK controller's (`ActiveClock`: from the first action, foreground and unpaused only, saved as `activeMs`). The score to show is `displayScore(game, activeMs)` (Standard Timed: penalty, and the bonus on a win; Vegas as is; None `null`). The engine's result holds the running score (`moveScore`), `moves`, `hintsUsed`, `undosUsed`, `redosUsed`, `outcome` (`won` from `getResult`, `lost` from `abandonResult`), seed and modes; the SDK's `GameResultRecord` keeps `activeMs` beside it, and `scoreResult(result, activeMs)` adds `activeTimeMs`, `seconds` and the final `score`. Formatters: `formatScore(mode, score)` (`"35"`, `"−52 points"`, `"+208 points"`, `""` for None) and `formatTime(ms)` (`m:ss`, `h:mm:ss`).

**Saves.** See also "Save and resume" below. `SAVE_SCHEMA_VERSION` is 3: `serializeGame` writes `{ board, start, history, redo, score, everActed, hintsUsed, undosUsed, redosUsed }`. `deserializeGame` replays the history from `start` and refuses the save unless every action is legal, every stored record and `scoreBefore` equals the replay's, the replay ends on `board` and the score matches; then it replays the redo stack from `board` (next entry first) with the same checks. A v2 save (no redo stack) migrates with an empty redo stack and both counters 0. A v1 save (a bare board) is migrated by `migrateGame` (the SDK's `migrate`): it becomes `start` and `board` with an empty history, the position's score (Standard 0, Vegas from its foundations), and `everActed` unless it is still the plain deal. A label newer than 3 is refused; a label older than the payload's shape (`saveShapeVersion`: v3 has `redo`, v2 `history` without it, v1 is a bare board) is raised to the shape, never lowered, so a migrated save written back in v3 by a store that kept its old label still loads (and keeps its redo stack).

## The engine contract

`solitaireEngine` is typed as the game SDK's `GameEngine<SolitaireGame, SolitaireGameAction, SolitaireOptions, SolitaireResult>` (`@ludexa/game-sdk`, its only dependency):

```ts
create(options?: SolitaireOptions, rng?: Pick<Rng, 'state'>): SolitaireGame       // createGame
reduce(game, action | undo | redo | hint): { state: SolitaireGame; events: GameEvent[] } | { error }   // event = { type: record.kind, payload: MoveRecord }
validate(value: unknown): value is SolitaireGame                                   // validateGame
serialize(game): unknown                                                           // save schema v3
deserialize(data: unknown, saveSchemaVersion = 3): SolitaireGame                   // v1 and v2 are migrated; throws SolitaireSaveError (an SDK InvalidStateError)
getResult(game): SolitaireResult | null                                            // null until won
isFinished(game): boolean
migrate(data, fromVersion): unknown                                                // v1 or v2 -> v3
```

`SolitaireOptions` is `{ seed?, drawMode? = 1, scoring? = 'standard', timed? = false }`. The deal depends on the seed alone (D3, D4: the engine's own `mulberry32` and Fisher–Yates, never the SDK's RNG). Without `seed`, `create` uses `rng.state()`: the session controller passes a fresh `createRng(seed)`, whose state is the seed, so the deal's seed is the session's seed. The board-level `reduce` export returns the `MoveRecord`s themselves; `play` works on the game; `reduceForSdk` (what `solitaireEngine.reduce` is) wraps each record in a `GameEvent`. `create(options)` still returns a bare board, for rule code and tests.

The manifest's modes are `draw-1` and `draw-3`; `optionsForMode(mode, { scoring?, timed? })` gives the engine options for a controller. Scoring and Timed are new-game options, not modes (R14). The theme `solitaireFelt` maps the brand's "Solitaire: Felt" onto the SDK roles (ground Felt, surface Deep felt, raised and divider Card back, text Text, muted Muted, primary and accent Token, onPrimary Suit black) and passes `assertThemeContrast`. The module (`solitaireModule`, the default export) is registered in `@ludexa/game-registry`; its view (the board, #22) loads lazily from `src/view/`. See "The board" below.

Also exported: `legalMoves(state): SolitaireAction[]`, `isWon`, `cardsOnFoundations`, `maxPasses(scoring, drawMode)`, `passesLeft(state)`, `moveError(state, from, to, count?)`, `recycleError(state)`, `fitsFoundation`, `fitsTableau`, `shuffledDeck(seed)`, `deal`, `mulberry32`, `parseState`, `cardCode`, `isRed`, `buildsOn`, `isRun`, the pile id lists, `SAVE_SCHEMA_VERSION` (3) and `BOARD_SCHEMA_VERSION` (1).

## Actions

| Action | Rule | Accepted when |
|---|---|---|
| `{ type: 'draw' }` | R9, R10 | the stock is not empty; moves `min(drawMode, stock)` cards face up, one at a time, so the last drawn is on top; `wasteFan` becomes that number |
| `{ type: 'recycle' }` | R11, R12 | the stock is empty, the waste is not, and a pass is left (Standard and None: unlimited; Vegas draw 1: 1 pass; Vegas draw 3: 3 passes). The next pass draws in the same order |
| `{ type: 'move', from, to, count? }` | R3–R7 | `count` (default 1) cards from the top of `from`. Waste → foundation or tableau (top card only); tableau → foundation (one card); tableau → tableau (a face-up run of any length); foundation → tableau (top card only). Only a King or a King-led run onto an empty column. Foundations Ace-up by suit. A move that exposes a face-down card turns it face up in the same action (R8) |
| `{ type: 'flip', column }` | R8 | the column's top card is face down. The engine never produces that position (auto-flip); the action recovers one built elsewhere |

Playing from the waste lowers `wasteFan` by one (R10: the fan shows the cards of the latest draw still there).

### Error codes

A refused action returns `{ error }` and the state is untouched. Codes: `unknown-action`, `unknown-pile`, `stock-empty`, `stock-not-empty`, `waste-empty`, `no-passes-left`, `same-pile`, `bad-source` (from the stock), `bad-target` (to the stock or the waste), `bad-count`, `source-empty`, `face-down-card`, `not-a-run`, `king-only`, `no-build`, `foundation-mismatch`, `foundation-to-foundation`, `nothing-to-flip`; for the game: `nothing-to-undo`, `nothing-to-redo`.

`deserialize` throws `SolitaireSaveError`, a subclass of the SDK's `InvalidStateError` (so the controller sets such a save aside and deals a new game), with `reason`: `unsupported-version`, `not-an-object`, `bad-deal-algorithm`, `bad-seed`, `bad-mode`, `bad-pile`, `bad-card`, `card-count`, `duplicate-card`, `face-down-misplaced`, `face-up-misplaced`, `bad-foundation`, `bad-run`, `bad-waste-fan`, `bad-pass`, and for the game `bad-history`, `bad-score`, `bad-counter`. It checks everything section 10 asks: 52 unique cards, the stock face down, the waste and foundations face up, foundations Ace-up in one suit, face-down tableau cards only below face-up ones, face-up runs valid, `wasteFan` within the draw, `pass` within the mode's limit and `recycles = pass - 1`.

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
- **Undo and redo, new game and restart (#20)** are done: see "The game" above.
- **Hints and auto-move (#21).** `legalMoves(state)` lists every legal action (pointless ones included, section 5.1) in a fixed order: flips, draw, recycle, waste moves, tableau moves (each column, deepest unit first), foundation moves. Rank it by section 5.2; `moveError` and `recycleError` explain a refusal, and `passesLeft` drives "no more passes" (R12) and the "drawing cannot help" check of section 5.3.

## Hints

Section 5 of the design record (issue #21), in `src/hints/` and exported from the package root. Pure and local: no AI, no network, no randomness, no clock; no function changes the state it is given, and none plays a move.

```ts
type HintRank = 'H1' | 'H2' | 'H3' | 'H4' | 'H5' | 'H6' | 'H7' | 'H8';
interface Hint {
  action: SolitaireAction;                 // reduce(state, hint.action) accepts it
  rank: HintRank;
  source: { pile: PileId; index: number }; // ring: the unit's head card (index bottom first)
  target: { pile: PileId };                // outline: the destination pile
  text: string;                            // one line: "Move Seven of hearts from column 1 onto Eight of clubs in column 4"
}
interface HintOptions { previous?: SolitaireAction }  // the last accepted action, for P3

rankHints(state, options?): Hint[]                       // 5.2, best first; [] when "no more useful moves" holds
noUsefulMoves(state, options?): boolean                  // 5.3; never true for a won game
isPointless(state, action, previous?): boolean           // 5.1
pointlessReason(state, action, previous?): 'P1'..'P5' | null
drawingCanHelp(state): boolean                           // 5.3 condition 2, negated: the draw/recycle simulation
nextHintIndex(current, count): number                    // cycling: -1 → 0 → 1 → … → 0; -1 when count is 0
hintText(state, action): string; cardName(card): string  // "Seven of hearts"
```

**Ranking.** Every legal move of `legalMoves` is sorted into a tier (H1 tableau → foundation revealing a card; H2 tableau → tableau revealing a card; H3 waste → foundation; H4 tableau → foundation revealing nothing; H5 a run split whose exposed card then fits a foundation; H6 emptying a column a King (face up, not at a column bottom, or the waste top) can fill; H7 waste → tableau; H8 draw, or recycle with a pass left) or a pointless rule (P1..P5), then ordered by: inside H2, the source column with the most face-down cards; source waste before tableau; lowest source column; destination foundation before tableau; non-empty before empty destination; lowest destination index; last, the longer unit (so the order is total). A property test shows that inside a tier all sources are of one kind and all destinations of one kind, so "waste before tableau" and "foundation before tableau" never decide on their own: the tiers already do.

Decisions the record leaves open:
- **Equivalent destinations collapse** to the lowest index, as tap-to-move does (4.2): an Ace with several empty foundations, or a King-led unit with several empty columns, gives one hint, not one per pile.
- **A tableau move that reveals nothing and is not H5 or H6 is P1**, including emptying a column no King can fill now. Section 5.3 equates "non-pointless" with "in a tier H1..H7", and this move is in none.
- **A `flip`** (never needed in an engine-made state, R8) is neither hinted nor counted.
- **When no H1..H7 move exists, a draw or recycle is hinted only if drawing can help**; otherwise the list is empty, and the UI shows the "No more useful moves" bar (5.3: "Hint, while this holds, shows the same bar").
- **The draw simulation** steps `reduce` with draws and at most one recycle (only if a pass is left). After drain, recycle and drain, the waste is exactly what it was after the first drain, so more passes show no new waste top: this is the record's "one full cycle" for unlimited passes and the same answer as simulating every pass left.

**The controller's part.** `rankHints` after each accepted action (or on the Hint press), passing the action just accepted as `previous` (after an undo, the action before the undone one, or none). Hint press: `index = nextHintIndex(index, hints.length)`; show `hints[index]` (ring on `source`, outline on `target`, `text` announced, prefixed "Hint: "), and **each hint shown adds 1 to `hintsUsed`** on the game's result (the field arrives with scoring #19 and statistics #24). Any action, Esc or a tap elsewhere clears the hint and resets `index` to -1. With `index === -1` after a press, or `noUsefulMoves` true after an action, show the "No more useful moves" bar with Undo, Restart this deal and New game; never call the deal unwinnable. The hints setting (off hides the Hint button and the bar's hint use) is a UI setting.

**Tests.** `test/hints.test.ts`: a fixture per tier H1..H8 (including recycle and the waste-top King of H6), the tie-breaks (H2 face-down count, lowest source column, lowest destination index, equivalent empty destinations), P1..P5, the only-pointless position (`noUsefulMoves` true, no hint), P3 as the only move, limited passes with and without a recycle left, a won game, cycling and text. Fixtures are written as compact text (`test/helpers/board.ts`: one pile per line, `QD` face up, `qd` face down). `test/hints-properties.test.ts` (fast-check, random seeds and legal walks): every hint is legal and not pointless, hints never change a frozen state, the list is deterministic and tier-ordered, and an empty list means exactly "no more useful moves" or a win.

**Performance.** `test/hints-bench.test.ts` times `rankHints` plus `noUsefulMoves` on 200 random mid-game positions (20 to 120 random legal actions from a random deal) and asserts a median under 5 ms and a maximum under 50 ms. On the development container (Intel Xeon 2.10 GHz, 4 cores, Node 24), three runs gave a median of 0.11 to 0.12 ms, p95 0.22 to 0.24 ms and a maximum of 0.56 to 0.80 ms. A mid-range phone is commonly 4 to 8 times slower than this machine on JavaScript, which keeps the worst case in single milliseconds; that is an estimate, and the issue's "under 50 ms on a mid-range phone" is measured again on the APK.

## Save and resume

Issue #25; design record section 10; VISION §6.1, §7.1 (OFF-03). Never lose a game: every accepted action is saved and the game comes back at the exact position.

**Where it happens.** The SDK session controller (`createGameController`) saves: a new deal at once, then after every accepted action (draw, recycle, move, flip, undo, redo) and on `pause()` / `background()` (the active time). The app gives it a `SaveStorePort` over `@ludexa/local-storage` (the shell's `createSaveStore`, #6). What is saved is `serializeGame` (schema v3): the deal seed, every pile with face state, the waste fan, pass and recycle counts, the undo and redo stacks, the score, the counters; the SDK keeps the active milliseconds, the mode and the seed beside it. The engine never reads storage or a clock.

**Rules the board (#22, #23) and the shell follow.**

- Dispatch first, animate after. `controller.dispatch(action)` changes the state synchronously and queues its save; an animation only shows a state that already holds the move. Closing the app mid-animation resumes with the move applied exactly once (saved) or not at all (the write never committed; IndexedDB writes are atomic), never twice or half. Never replay an action after a resume.
- Call `background()` on `visibilitychange` hidden and Android `onPause`, and `flush()` on `pagehide`, so the time since the last action is saved before a force-stop.
- One game in progress per profile and draw mode: open the controller with `mode` `draw-1` or `draw-3` and `options: newGameOptions(mode, { scoring, timed })`. The options only deal a new game; a resumed game keeps its own seed, draw mode, scoring and Timed (R14).
- A save that cannot be read is never used and never deleted: the controller marks it `abandoned` (kept as it was), emits `save-discarded`, returns `discardedInvalidSave: true` and deals a new game; show `SAVE_SET_ASIDE_MESSAGE` calmly, outside the board. A session whose stored text is unreadable is skipped by local storage and quarantined by the shell (`corrupt`, kept). Nothing else (the other mode, other profiles, results) is touched.
- The store must record the new `saveSchemaVersion` when the controller writes a migrated save back (`LocalStore.saveSession(..., { saveSchemaVersion })`); the engine reads a stale label correctly anyway (above).

```ts
readSave(data: unknown, saveSchemaVersion = 3):
  { ok: true; game: SolitaireGame; migrated: boolean } | { ok: false; reason: SaveErrorCode | 'unreadable'; message: string }   // never throws
summarizeSave(save: { state; saveSchemaVersion; mode; activeMs }): SolitaireSaveSummary | null   // the SDK's GameModule.summarizeSave; a StoredSave fits
summarizeGame(game: SolitaireGame, activeMs: number): SolitaireSaveSummary
interface SolitaireSaveSummary {   // extends the SDK's SaveSummary
  mode: 'draw-1' | 'draw-3'; modeLabel: 'Draw 1' | 'Draw 3'; scoring; timed; scoringLabel;   // "Standard, timed", "Vegas", "No score"
  moves: number; activeMs: number; time: string;            // formatTime
  score: number | null; scoreText: string;                  // displayScore, formatScore
  seed: number; deal: string;                               // "Deal 123456789"
  canUndo: boolean; canRedo: boolean;
  text: string;                                             // "Draw 3 · 24 moves · 3:05"
}
newGameOptions(mode: string, prefs?: { scoring?; timed? }): SolitaireOptions   // the SDK's GameModule.defaultOptions
modeOfGame(game): SolitaireModeId; isSolitaireMode(mode): boolean
saveShapeVersion(data): 1 | 2 | 3 | null
SAVE_SET_ASIDE_MESSAGE   // "Your saved game could not be opened. It was kept aside, and a new game has started."
```

The library card ("Resume") reads the profile's active sessions and shows `summarizeSave(...).text` (mode, moves, time); null means the save cannot be read and is set aside.

**Codec fixtures.** `test/fixtures/save-v1.json`, `save-v2.json` (earlier versions, migrated) and `save-v3.json` (frozen: written once by the v3 codec; a test checks it re-serialises byte for byte, so a format change without a new version fails). A new schema version adds a migration step, keeps every older fixture and freezes a fixture of the version it replaces.

**Tests.** `test/save-resume.test.ts` runs on `@ludexa/local-storage`'s IndexedDB store over fake-indexeddb; a "force-stop" closes the database without a flush and a relaunch opens a new store, port and controller on it. A Playwright reload test in headful Chromium belongs with the board (#22): play, reload, compare the board and the top bar.

## The board (#22)

`src/view/`, React, loaded lazily by the registry (`loadView: () => import('./view')`). The elements carry `data-pile` (a `PileId`), `data-card` (`10H`, or `back`) and `data-index` (the card's index in its pile, bottom first); input and motion are in "Input and motion" below.

**Card art.** Ludexa's own, in CSS and inline SVG; no image file, no third-party art, no font glyph for suits (an emoji font could colour ♥). Rank and suit side by side in the top strip (what a stacked card shows), a large suit on the face, court cards framed; suits are four distinct shapes (A1). The back is a lattice and the mono Ludexa mark, with the 1.5 px Card face outline so it stands out on every table (section 9). `CardView({ card, metrics, back, fourColor, indexCorner? })`; `indexCorner: 'right'` for cards covered from the left (the left-handed waste fan).

**Layout** (`computeLayout(size, { leftHanded? }): BoardLayout`, pure). The card's width is the largest (28 to 120 px, height `round(w × 1.4)`, never stretched) for which every pile fits the container and so does the longest possible column, six face-down cards under a 13-card run, with face-up strips of at least `upMin` (24 px or the index height) and face-down strips of at least 4 px (A4, A5). At 360 px wide: 45 × 63, margins 8, gaps 4, rank 16 px, suit 14 px, both in the top 22 px. Two arrangements: `top` (stock, waste, a gap, F0..F3 above the columns) and `side` (stock and waste in a column at one side, foundations at the other), for short, wide containers; `top` wins unless `side` gives a card at least 1.25 times wider. When no card of at least 40 px fits with the minimum strips (a landscape phone), the strips may go down to `upFloor`, the index's own height. Each column then stacks with `columnOffsets(card, faceDown, faceUp, available)`: comfortable strips while they fit, then face-down strips shrink first, then face-up strips. Left-handed (4.4) mirrors the top row only (foundations left, waste, stock far right; the draw-3 fan grows leftwards); in `side`, foundations go left and stock right. `placeCards(state, layout)` gives every card's position (the e2e and tests read it).

**Chrome.** `SolitaireView` measures its own root (ResizeObserver), so rotating, folding or resizing only recomputes the layout; the game state is the controller's and nothing is saved by a resize. Portrait (`stacked`): a 32 px status strip (Score, Time, Moves; Score hidden in None, Time hidden when the host passes no `activeMs`) and a 56 px action bar (Undo, Hint, Menu; mirrored for left-handed). Short, wide containers (`rail`: wider than 1.2 × the height and under 600 px tall): one 76 px rail at the side (left for left-handed). The shell's header holds Back and New game. Every button is at least 48 × 48.

**Hint.** The Hint button shows `rankHints(...)` one at a time (`nextHintIndex`), as the amber ring on the unit and a dashed amber outline on the destination, with the text in a bar and a polite live region ("Hint: …"). Any change of the game, Close or Esc clears it. With no hint, or whenever `noUsefulMoves` holds, the bar says "No more useful moves." with Undo. A hint never plays a move; each hint shown dispatches `{ type: 'hint' }` (`hintsUsed` + 1). A hint lasts while the board is the same object, so counting it does not clear it.

**Appearance** (Menu → Solitaire settings → Table and cards, under `game.solitaire.`): `tableColor` (`felt` default, `ocean`, `wine`, `slate`), `cardBack` (`felt` default, `navy`, `ruby`, `amber`), `fourColorDeck` (A3, off), `leftHanded` (4.4, off). `readAppearance(settings)` falls back to the default for a missing or unknown value. Every table keeps Text and Muted at 4.5:1 on the table and its bar, and Token and the Card face outline at 3:1 on the table (`test/view/appearance.test.ts`).

**Screen readers** (A7). Each pile is a group named by `pileLabel(state, pile)`: "Column 3: 2 face-down cards, face up Nine of spades, Eight of hearts", "Stock, 18 cards", "Stock, empty, no more passes", "Waste, 5 cards, top Queen of diamonds", "Hearts foundation, up to Four". Every move, undo and redo is announced (#23, below).

**Tests.** `test/view/layout.test.ts` (A4 sizes at 360 px; the longest column, `test/helpers/longest.ts`, at 16 sizes; piles inside and apart, left-handed; compression order; fast-check over containers from 280 × 330 up), `appearance.test.ts`, `labels.test.ts`, `render.test.tsx` (server-rendered card art, board and view). The web app's `src/__tests__/solitairePlay.test.tsx` plays it from the library and resizes it; `apps/web/e2e/solitaire-board.e2e.mjs` is the headful screenshot and baseline run (`apps/web/README.md`).

## Input and motion (#23)

Design record 4.1–4.3, I1–I7, A5–A8. `src/view/Table.tsx` turns input into engine actions; `Board` shows the result and animates it. Every rule an input follows is a pure function, tested without a DOM:

```ts
// src/view/moves.ts
unitAt(state, pile, index): Unit | null                  // the unit a card heads (R4); null: face down, covered, the stock
tapTarget(state, unit): SolitaireAction | null           // 4.2: foundation; reveal (non-empty first); non-empty column; King to empty (not from a column's bottom); lowest index
tapAction(state, pile, index): SolitaireAction | null    // I1: the stock draws/recycles, a face-up card goes by 4.2
foundationAction(state, pile) / stockAction(state) / noPassesLeft(state)
moveTo(state, unit, to) / legalTargets(state, unit): PileId[]
hitRegion(layout, placed, pile): Rect                    // I6: a column is its width + half the gap each side, down to the board's bottom
dropTarget(layout, placed, targets, draggedRect): PileId | null   // I4: the legal pile overlapped most (regions grown by a quarter card)
cardAt(layout, placed, x, y) / pileAt(layout, placed, x, y)       // hit testing from the committed position, never from a card in flight
// src/view/focus.ts
moveFocus(state, focus, arrowKey, leftHanded?): Focus    // 4.3 roving focus; focusedIndex, normalizeFocus, topRowSlots
// src/view/announce.ts
describeChange(before, after, scoreText?): string | null // A7: "Seven of hearts to the hearts foundation. Score 35.", "Undo: …", "Redo: …"
describeRecord(record), describeUndo(record), codeName(code)
// src/view/motion.ts
Motion (travel, refuse, finishAll), usePrefersReducedMotion(), readInteraction(settings), INTERACTION_KEYS
```

**Touch and mouse.** A tap (or click) on a face-up card sends its unit by 4.2 at once; with no target the card shakes and "No move for Seven of hearts" is announced (I2). The stock draws, or recycles; with no pass left a tap says "No more passes". A second tap on the same pile within 300 ms of a tap that moved is ignored (I5), so a double-tap never moves the card the first exposed. Long-press (500 ms) or right-click picks a unit up (I3): its legal piles get the dashed Muted outline, a tap on one places it, anything else puts it back. A drag starts after 8 px (I4): the unit follows the pointer, legal piles are outlined, and on release it goes to the legal pile its head card overlaps most, or travels back. With `tapToMove` off a tap picks up and a double-tap sends the card to its foundation. Hit testing reads the committed position (`placeCards`), so a tap during an animation goes to the pile the player sees settling, never to a card in flight. The board has `touch-action: none` and no text selection.

**Keyboard (4.3).** The table is one tab stop: the piles have a roving `tabIndex` (the focused one 0); arrows move through the top row, down to the columns and through a column's face-up cards (the focused card is raised and ringed, A6). Enter or Space draws on the stock, picks up the focused unit, or places a held one ("Cannot place there" when illegal); Shift+Enter is tap-to-move; F sends the top card to its foundation; D draws; Z / Ctrl+Z undo; Y / Ctrl+Y / Shift+Z / Ctrl+Shift+Z redo; H shows the next hint; N asks the host for a new game (`GameViewProps.onNewGame`; the view first asks in its bar when the game would count as a loss); Esc puts a held unit back or closes the hint. Single-letter keys act only with focus on the table and can be switched off (`letterShortcuts`).

**Screen readers (A7).** The focused pile's label is read as the focus moves (a deeper card in a column adds "Focused: Nine of spades", and is announced). Every move, undo and redo is described in a polite log region (`[data-announce]`) from the game before and after (`describeChange`), with the score; a pick-up says how many piles can take the unit.

**Motion (A8, I7).** A card that changed place travels 200 ms ease-out from where it was (a dropped card from where it was dropped); a resize never animates. With reduced motion, the OS's `prefers-reduced-motion` or the game's `reducedMotion` switch, a card fades in at its new place for 120 ms instead, and a refused card flashes its outline twice instead of shaking: no card travels. Animations are the Web Animations API on the card elements; the state is committed before one starts, a new change finishes every running one at once, and no input waits for one.

**Settings** (`INTERACTION_KEYS`, under `game.solitaire.`; the settings sheet below shows them all): `tapToMove` (on), `reducedMotion` (off), `sound` (off), `haptics` (off), `letterShortcuts` (on). Sound and vibration call the SDK's `services.playSound('solitaire.move' | 'solitaire.undo' | 'solitaire.refuse')` and `services.vibrate(...)`, which also respect the app's own switches; nothing is fetched.

**Tests.** `test/view/moves.test.ts` (4.2 tiers and ties, units, the stock, drop targets and hit regions), `test/view/focus-announce.test.ts` (4.3 focus, left-handed, announcements), `test/view/interaction.test.tsx` (jsdom: reduced motion, OS and setting, fades and never travels, the refusal flash; the keyboard picks up and places, shortcuts, letter keys off; taps by 4.2, the ignored second tap, 30 fast stock taps), `test/hint-action.test.ts`. `apps/web/e2e/solitaire-play.e2e.mjs` is the headful run (`apps/web/README.md`).

## Auto-flip, auto-finish, the win and the results (#24)

Design record R8, R13, 5.4, S3–S9, A7, A8.

**Auto-flip (R8)** is the engine's: a move that leaves a face-down card on top of a column turns it up in the same action (+5 in Standard), and undo turns it back. The board flips it in place (150 ms `scaleX`; a fade with reduced motion, `Motion.flip`).

**Auto-finish (5.4).** Pure, in `src/engine/finish.ts`:

```ts
canAutoFinish(state): boolean                     // stock and waste empty, every tableau card face up, not won
autoFinishAction(state): move | null              // the lowest-ranked top card to its foundation (tie: lowest column; an Ace to the lowest empty foundation)
autoFinishActions(state): SolitaireAction[]       // every move to the win, in playback order
finishFrames(game): { actions; frames }           // the game after each move; frames.at(-1) is won
finishGame(game): SolitaireGame                   // = the last frame
```

Only the strict rule is used, so a position where Finish is offered is always won, in every mode (a Vegas game with cards in the stock and no pass left is never offered it). `test/finish.test.ts` proves it with fast-check over every all-face-up endgame built backwards from the won position (all modes) and along random legal walks, and checks that the score is the same played one by one or at once (Standard, Timed, Vegas, None).

The view offers **Finish** in place of Hint (announced with the move that made it possible: "… You can finish automatically."). The preference `autoFinish` (#26, `src/settings.ts`, under `game.solitaire.`; the settings sheet edits it) decides through `finishPolicy(prefs, canAutoFinish(board))`: `ask` (default) gives `offer` (the Finish button), `always` gives `auto` (finishes by itself as soon as it can), `off` gives `none` (hidden). **Finish dispatches every move at once**, one action per card, so the game is won, the SDK controller's clock stopped and the result recorded before anything moves; the board then plays `frames` back, one card every 80 ms (`AUTO_FINISH_STEP_MS`; fades with reduced motion). A tap on the table, Skip, Enter, Space or Esc shows the last frame. Because the state reached the win at the press, the final state, active time and score never depend on the animation.

**The win.** The controller records the result at the winning action (the SDK's `finish`, idempotent by session), before the celebration, so closing the app during it loses nothing and records nothing twice; on the next launch the session is no longer active and a new deal starts. The view says "You won! Score 605. 116 moves in 1:23." in an assertive live region, then shows a 1.6 s celebration (the headline rises, suit shapes float; a tap, Enter, Space, Esc or Skip ends it; never shown with reduced motion), then the results dialog. A game opened already won goes straight to the results.

**The results screen** (`Results.tsx`, a modal dialog over the table, focus on its heading, scrolling inside the table at 360 px): "You won", the deal and modes, the score with its breakdown (`scoreBreakdown`), time, moves, hints used, undos used, personal best (with "New best (was 650)" when beaten), the current win streak, achievements earned (`SolitaireRecap.achievements`, the titles `achievementsEarnedBy` gives for this game, #27), time and moves flagged when they beat the bucket's fastest win or fewest moves (#27), and New game, Restart this deal (`onRestart({ seed, options: gameOptions(game) })`), Back to library (`onExit`). Best and streak need the host's `pastResults()`; without it they are not shown.

**A lost or abandoned game.** A played game ended by New game or a restart is recorded once as `outcome: 'lost'` (`abandonResult`, which the module exports for the shell; the shell passes it to `controller.abandon({ result })`), and the shell says so in one neutral line. An unplayed deal records nothing.

**Result data for statistics (#27).** Every recorded result (local storage `GameResult`, mapped to the SDK's `GameResultRecord` by the web app's `toResultRecord`) is read with:

```ts
readResultRecord({ sessionId, result, activeMs, finishedAt }): SolitaireResultEntry | null   // null: not a Solitaire result
interface SolitaireResultEntry extends SolitaireScoredResult {   // = SolitaireResult + activeTimeMs, seconds, score (null for None)
  sessionId: string; finishedAt: number;                          // epoch ms, the S7 order
}
// SolitaireResult: won, outcome 'won' | 'lost', moves, moveScore, hintsUsed, undosUsed, redosUsed,
//                  drawMode, scoring, timed, seed, dealAlgorithm, pass, recycles, cardsOnFoundations
bucketOf(result): 'draw-1/standard' | 'draw-1/standard-timed' | 'draw-1/vegas' | 'draw-1/none' | 'draw-3/…'   // S1
currentStreak(entries): number          // S7, by finishedAt; a loss resets
bestScore(entries): number | null       // S8, won games only
scoreBreakdown(scored): ScoreLine[]     // { label, value, text }; the values add up to the score
recapResult(current, past, achievements?): SolitaireRecap   // { result, bucket, breakdown, previousBest, newBest, streak,
                                                            //   previousFastestMs, newFastest, previousFewestMoves, newFewestMoves, achievements }
```

The SDK also emits `{ type: 'finished', result, recorded }` to the controller's `onEvent`. Note that local storage's own `score` column stays empty for Solitaire (the engine's result holds `moveScore`; the final score needs the active time): read the score from `readResultRecord(...).score`.

**Tests.** `test/finish.test.ts` (the offer, the order, the never-lost property, the same score skipped or watched, auto-flip), `test/results.test.ts` (reading a record, breakdowns, buckets, streaks, bests, recaps), `test/view/results.test.tsx` (jsdom: Finish only when certain, one action per card dispatched at once, the playback, skip equals watch, off and always, the announcements, the celebration and its skip, reduced motion, the results dialog's rows and actions). The shell's `apps/web/src/__tests__/solitaireResults.test.tsx` runs it on the real play route over fake-indexeddb (recorded once, also when the app is closed during the celebration; restart; a lost game recorded once with its line), and `apps/web/e2e/solitaire-play.e2e.mjs` headful at 360, 390 and 1440 px.

## Settings (#26)

Design record R14, 3.2, 4.4, 5.2, 5.4, A3, A8; VISION §6.1. Defaults need no setup. One sheet, `TableMenu` (`src/view/TableMenu.tsx`): the game's **Menu** opens it over the table, and the game's page opens the same sheet in a modal (`solitaireModule.loadSettingsView`, `SolitaireSettingsView`). Every value is a setting of the profile under `game.solitaire.<key>` in local storage (the game scope of `@ludexa/local-storage`), so it survives a relaunch, belongs to one profile, and goes into the profile's export and backup sync like any setting. A missing or unknown value reads as the default; nothing is fetched.

| Group | Setting | Key | Values (default first) | What it changes |
|---|---|---|---|---|
| New games | Draw | `drawMode` | `draw-1`, `draw-3` | The mode a new game opens in (the library's Play; `defaultMode`) |
| | Scoring | `scoring` | `standard`, `vegas`, `none` | The next deal's scoring (`defaultOptions`) |
| | Timed scoring | `timed` | `false`, `true` | The next Standard deal is Timed (3.2); ignored with Vegas and None |
| Play | Show timer | `showTimer` | `true`, `false` | The Time in the status strip (active time and Timed scoring still count) |
| | Tap to move | `tapToMove` | `true`, `false` | I1 / I5 |
| | Hints | `hints` | `true`, `false` | The Hint button and the H key |
| | Letter shortcuts | `letterShortcuts` | `true`, `false` | 4.3 single-letter keys |
| | Auto-finish | `autoFinish` | `ask`, `always`, `off` | 5.4: `finishPolicy(prefs, finishable)` is `offer`, `auto` or `none` |
| Table and cards | Table colour, Card back, Four-colour deck, Left-handed layout | `tableColor`, `cardBack`, `fourColorDeck`, `leftHanded` | see "The board" | |
| Sound and motion | Sound, Vibration, Reduce motion | `sound`, `haptics`, `reducedMotion` | `false` | see "Input and motion" |

**A new deal, never the game in progress (R14).** Draw, Scoring and Timed apply when a game is dealt: the host calls the SDK's `newGameSetup(solitaireModule, settings, requestedMode)`, which uses `preferredMode` and `preferredOptions`. A resumed game keeps its own. Changed in a game's menu, the sheet compares them with the game on the table (`pendingChanges`) and says the change applies to the next game, with one button: **Play Draw 3 now** for another draw mode (the host opens that mode; this game stays saved, one game in progress per draw mode) or **Start a new game now** for scoring (this game ends, counted as a loss after an action, and the sheet says so first). Changing a choice back leaves nothing pending.

**Keyboard and 360 px.** Every control is a native radio (a group per choice: Tab between groups, arrows inside) or checkbox (Space), at least 48 px tall, with a Token focus ring; focus starts on Close, Esc closes, and focus goes back to Menu (or to the page's button). The sheet wraps and scrolls inside 360 px.

```ts
// src/settings.ts
PREFERENCE_KEYS = { drawMode, scoring, timed, showTimer, hints, autoFinish }
readPreferences(settings): Preferences          // DEFAULT_PREFERENCES for a missing or unknown value
preferredMode(settings): 'draw-1' | 'draw-3'      // GameModule.defaultMode
preferredOptions(mode, settings): SolitaireOptions // GameModule.defaultOptions
nextGame(prefs): { drawMode: 1 | 3; scoring; timed }
pendingChanges(current: NextGame, prefs): { drawMode: boolean; scoring: boolean }
finishPolicy(prefs, finishable: boolean): 'offer' | 'auto' | 'none'   // for the Finish offer (#24)
// src/view/TableMenu.tsx
TableMenu({ appearance, interaction?, preferences?, current?, loss?, onNewGame?, onChange(key, value), onClose, placement? })
settingStoreKey(key: MenuSettingKey): string
```

**Tests.** `test/settings.test.ts` (defaults; unknown values; draw mode, scoring, Timed into a new deal; auto-finish; pending changes), `test/view/settings.test.tsx` (jsdom: each setting changed through the sheet, then the behaviour it names on the table, one test each; draw and scoring leave the game alone and the sheet's button asks the host; the keyboard; the page sheet), the web app's `src/__tests__/solitaireSettings.test.tsx` (the game page's sheet, the next game, a relaunch, two profiles, mid-game changes) and `apps/web/e2e/solitaire-settings.e2e.mjs` (headful, 360 px, keyboard only; `apps/web/README.md`).

## Statistics, streaks, bests and achievements (#27)

Design record section 6 (S1–S13). Everything is **derived from the immutable result records** (S10): nothing is added up and stored, so the numbers are the same after a relaunch, an import or a backup sync, and importing the same results again changes nothing (one result per session is read, S3). All local, per profile; no network, no account, no prompt.

```ts
// src/statistics.ts
SOLITAIRE_BUCKETS: SolitaireBucket[]                    // the eight S1 buckets, in page order
bucketLabel(filter: SolitaireBucket | 'all'): string    // "All modes", "Draw 3 · Standard, timed"
readEntries(records): SolitaireResultEntry[]            // Solitaire results only, one per session, by end time
solitaireStats(entries, filter = 'all'): SolitaireStats // { played, won, lost, winRate, currentStreak, bestStreak,
                                                        //   bestScore, fastestWinMs, fewestMoves, averageMs, totalMs }
winRatePercent(won, played): number | null              // whole percent, rounded half up
solitaireStatistics(records, resetAt): GameStatistics   // GameModule.statistics: groups (combined, then 8 buckets) + achievements
solitaireResultsSummary(records, settings): string|null // GameModule.resultsSummary: "Draw 1 · Standard: best 650 · streak 2"
// src/achievements.ts
SOLITAIRE_ACHIEVEMENTS                                  // id, title, description, target
solitaireAchievements(entries): SolitaireAchievementStatus[]   // + current, earnedAt, earnedBy (session)
achievementsEarnedBy(entries, sessionId): string[]      // titles this session's result earned (the results screen)
```

**Numbers (S8, S11).** Per bucket: played, won, lost, win rate, current and best streak, best score (not with None; Vegas the highest), fastest win (fewest whole seconds), fewest moves to win, average time (mean active time of the played games), total play time. Combined: the same without best score. Text: `—` for none yet, times as `m:ss`.

**Streaks (S7).** By end time (ties by session id, compared by code units so every device orders them alike). A loss, including an abandoned played game and a restarted deal (S4–S6), resets to 0; an abandoned game with no action records nothing and changes nothing (S5).

**Achievements (S13).** First win; Three at a time (a Draw 3 win); No going back (a win without undo); On your own (a win without a hint); Quick hands (a win in under five minutes of active time); Hat trick, On a roll, Unstoppable (3, 5, 10 wins in a row, the combined streak). An achievement is earned by the first result, in end-time order, that meets it, and its date is that result's end time: deterministic and idempotent. The host stores each earned one once (`unlockAchievement`, unique per profile, game and achievement), dated by that result. Ids are permanent.

**Reset (S12).** The game setting `stats.resetAt` (the SDK's `STATS_RESET_KEY`, epoch ms, per profile) makes statistics count only later results. No result, save, achievement or other profile's data is deleted. The results screen's best and streak follow it; achievements do not (a reset never takes one away).

**Personal bests on the results screen.** Score ("New best (was 650)"), time ("1:35 · new best (was 2:05)") and moves ("40 · new best (was 100)") are flagged when they beat the bucket's earlier results since the reset.

**Tests.** `test/statistics.test.ts` (a hand-checked fixture: every figure per bucket and combined; win-rate rounding; duplicates and imports; a reset; streaks after a win, a loss, an abandoned game with and without an action, a restarted deal; each achievement once with its date; the results screen's flags; the card line) and `test/view/results.test.tsx` (the flags, the reset, the achievements earned). The web app's `src/__tests__/solitaireStats.test.tsx` and `e2e/solitaire-stats.e2e.mjs` cover the page, the reset, the card and the stored unlocks.
