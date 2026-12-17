# Solitaire (Klondike): design record

Status: accepted. Issue #17 (E01.15), epic #2. VISION §6.1.

This record fixes the rules, scoring, interaction, assistance, statistics, deals, accessibility and theme of Ludexa's Klondike. The engine, scoring, hint, undo, statistics and UI work (E01.16 to E01.25) cites it. Every decision gives the choice, the reason and the source. Where sources differ, the record says which one it follows and why.

## Open questions for the owner

None. Every point below is decided. A change to a decision is a change to this file, in its own PR.

## Sources

| Key | Source |
|---|---|
| [WP] | Wikipedia, "Klondike (solitaire)": rules, deal, stock variants, the Windows scoring table and time bonus. https://en.wikipedia.org/wiki/Klondike_(solitaire) |
| [WIN] | Microsoft Windows Solitaire, documented standard and Vegas scoring (the Windows 95/XP help file `sol.hlp`, summarised in [WP] and in "Game cheats for Solitaire in Windows 7", For Dummies). https://www.dummies.com/article/technology/computers/operating-systems/windows/windows-10/game-cheats-for-solitaire-in-windows-7-195330 |
| [BIC] | Bicycle Cards, "Solitaire" rules: the deal and the king-only empty column. https://bicyclecards.com/how-to-play/solitaire |
| [STA] | "The Winnability of Klondike Solitaire and Many Other Patience Games", University of St Andrews, arXiv:1906.12314 v5 (2024): 81.945 % ± 0.084 % of deals winnable when every card is known. https://arxiv.org/abs/1906.12314 |
| [WCAG] | W3C, Web Content Accessibility Guidelines 2.2. https://www.w3.org/TR/WCAG22/ |
| [MD] | Material Design, touch targets of at least 48 × 48 dp. https://m3.material.io/foundations/designing/structure |
| [BRAND] | Ludexa brand, "Solitaire: Felt". [docs/brand/README.md](../brand/README.md#solitaire-felt) |
| [V] | Ludexa [VISION.MD](../../VISION.MD) §4.1, §4.3, §6.1 |

No art, card design, sound or branding of another product is used. Ludexa's cards and table follow [BRAND] only.

## 1. Terms

| Term | Meaning |
|---|---|
| Pile | One of 13: the stock, the waste, four foundations `F0..F3`, seven tableau columns `T0..T6`. |
| Unit | The cards a move carries: one card, or a tableau run headed by the chosen card. |
| Action | An accepted change of state: a draw, a recycle, or a card move (with its auto-flip). Every action is one undo step. |
| Move count | The number of actions on the undo stack (undo subtracts one, redo adds one). |
| Pass | One run through the stock. Pass 1 starts at the deal. Each recycle starts the next pass. |
| Active time | Milliseconds while the game screen is visible, the app is in the foreground and the game is not paused, from the first action to the win. `seconds = floor(activeMs / 1000)`. |

## 2. Rules

| # | Decision | Reason | Source |
|---|---|---|---|
| R1 | One 52-card deck. Seven tableau columns, one stock, one waste, four foundations. | The standard Klondike layout. | [WP], [BIC], [V] §6.1 |
| R2 | **Deal.** Deal by rows, left to right: row `r` (0 to 6) puts one card on each column `T r..T6`; the card on `T r` is face up, the others face down. Column `Tn` ends with `n + 1` cards, the top one face up. Cards are taken in deck order (`deck[0]` first). The remaining 24 cards form the stock face down; the first card drawn is `deck[28]`, then `deck[29]`, and so on. | This is the classic deal order; fixing it makes a seed reproduce one exact layout. | [BIC] ("starting from left to right … until pile seven has one card facing up on top of a pile of six cards facing down"), [WP] |
| R3 | **Tableau building.** A unit goes onto a face-up tableau card one rank higher and of the opposite colour (red: hearts, diamonds; black: spades, clubs). | Standard rule. | [WP], [V] §6.1 |
| R4 | **Runs.** Any face-up card in a column can be chosen with all cards on top of it, if those cards form a valid descending, alternating-colour run. The unit moves as a whole, in one action. Face-up cards in a column always form such a run, because every card arrived by a legal move. | Standard rule; "multi-card stack moves" is a VISION requirement. No limit on run length (no free cells exist in Klondike). | [WP], [V] §6.1 |
| R5 | **Empty column.** Only a King, or a run headed by a King, may go to an empty column. | Standard rule and a VISION requirement. | [WP] ("filled with a King, or a pile of cards with a King"), [BIC], [V] §6.1 |
| R6 | **Foundations.** Built up by suit from Ace to King. An Ace may start any empty foundation; that Ace fixes the foundation's suit until it is empty again. Only one card moves to a foundation at a time: the top card of a tableau column or the top card of the waste. | Standard rule. A single card per move keeps foundation moves unambiguous. | [WP], [BIC] |
| R7 | **From a foundation.** Only the top card of a foundation may move, and only to a tableau column (by R3; a King to an empty column by R5). Foundation to foundation is not allowed. Standard scoring charges −15 and Vegas −5 for it (section 3). | Allowed in the classic Windows game, with a cost; it can unblock a position. Foundation to foundation never helps (only an Ace could move, from one empty-based slot to another). | [WIN] (the −15 entry), [WP] |
| R8 | **Auto-flip.** When a move leaves a face-down card on top of a tableau column, it turns face up as part of the same action. Its +5 is credited to that action; undo reverts both together. | VISION asks for auto-flip. Turning the card is never a choice that matters, so a separate tap adds nothing. | [V] §6.1, [WIN] (+5 for turning) |
| R9 | **Draw 1.** A draw moves the top stock card face up onto the waste. Only the top waste card is playable. | Standard. | [WP] |
| R10 | **Draw 3.** A draw moves `min(3, stock size)` cards one at a time onto the waste, so the third card drawn is on top. The waste shows the cards of the latest draw that are still there (1 to 3, fanned, top card rightmost; leftmost in the left-handed layout); when all of them are played, it shows the waste's top card only. Only the top waste card is playable. | Standard draw-three; the fan is a display choice that makes the next playable card obvious. | [WP] |
| R11 | **Recycle.** When the stock is empty and the waste is not, tapping the stock turns the whole waste over into the stock, face down, so the next pass draws the cards in the same order as the last. This is one action. With an empty stock and an empty waste, the stock does nothing. | Standard; keeping the order is what every documented Klondike does. | [WP] |
| R12 | **Pass limits.** Standard and None scoring: unlimited passes. Vegas draw 1: 1 pass (no recycle). Vegas draw 3: 3 passes (at most 2 recycles). With no pass left, the empty stock shows a "no more passes" mark (a crossed circle, not colour alone) and a tap announces "No more passes". | [WP] lists "one card at a time with a single pass" and "three cards at a time with three passes" as the classic limited forms; [WIN] uses them for Vegas. | [WP], [WIN] |
| R13 | **Win.** The game is won when all 52 cards are on the foundations. There is no automatic loss (section 6). | Standard. | [WP] |
| R14 | **Modes are fixed per game.** Draw mode, scoring mode and Timed are chosen before a deal. Changing them in settings applies to the next new game; a game in progress keeps its own. | A score or statistic is only comparable within one mode. | Ludexa decision; [V] §6.1 ("restore … scoring mode") |
| R15 | **Undo and redo.** Unlimited undo back to the deal, covering draws, recycles and card moves. Undo restores the exact prior state: cards, face-up state, waste fan, pass count, move-score and move count. Redo replays the undone action; any new action clears the redo stack. Undo and redo are themselves not actions. | VISION: "Undo must restore prior state, score and relevant move history consistently." | [V] §6.1 |

## 3. Scoring

Three scoring modes: **Standard** (default), **Vegas**, **None**. Standard has an option **Timed** (off by default).

### 3.1 Standard: deltas per action

| Action | Delta |
|---|---|
| Waste → tableau | +5 |
| Waste → foundation | +10 |
| Tableau → foundation | +10 |
| Tableau card turned face up (auto-flip) | +5, added to the action that caused it |
| Explicit flip (the engine's recovery action, never needed after its own moves) | +5, like an auto-flip; it is an action and counts as a move |
| Foundation → tableau | −15 |
| Tableau → tableau | 0 |
| Draw | 0 |
| Recycle, draw 1 | −100 (every recycle) |
| Recycle, draw 3 | 0 for recycles 1 and 2 (passes 2 and 3); −20 for recycle 3 and each later one (pass 4 onward) |
| Undo, redo | none of their own: undo restores the stored prior move-score exactly; redo re-applies the action |

Reason: these are the documented Windows standard values, the most widely known Klondike scoring. Source: [WIN], [WP] (the table, "−100 … recycling the waste when playing by ones, minimum score of 0"). For draw 3, [WP] lists no penalty; the Windows help file and [WIN] give −20 for each pass after the third. Ludexa follows the help file because it is the primary documentation and it stops unlimited free cycling.

**Floor.** The move-score never goes below 0: after each action, `moveScore = max(0, moveScore + delta)`. Each history entry stores the move-score before its action, so undo is exact even when the floor clipped. Source: [WIN], [WP] ("minimum score of 0").

**Undo costs nothing.** Reason: Ludexa is casual and offline (VISION §4.1); a penalty punishes learning. Undo does not erase its use: the result records `undosUsed` for achievements (section 6). The undone points do come off, so undo cannot farm points (for example: flip a card for +5, undo, the +5 is gone).

### 3.2 Standard with Timed

Timed is off by default. When on:

- Time penalty: `timePenalty = 2 × floor(seconds / 10)` (−2 for each full 10 seconds). Source: [WP] ("2 points are deducted every 10 seconds").
- Time bonus, only on a win: `bonus = seconds >= 30 ? floor(700000 / seconds) : 0`. Source: [WP] ("700,000 ÷ seconds … if the game takes at least 30 seconds"). Rounding down keeps the score an integer.
- `seconds` is active time (section 1), so pausing, a phone call or a closed app never costs points.

Off by default because a running penalty works against relaxed play (VISION §4.1). Active time is still tracked for statistics in every mode.

### 3.3 Vegas

- Score = `−52 + 5 × (cards on foundations)`. Each card to a foundation +5; each card from a foundation to the tableau −5. No floor; the range is −52 to +208. Nothing else scores (no flip, waste, recycle or time points).
- Shown as points, for example "−52 points", "+208 points". Never a currency sign, the word "money", a bet or a wager. Cumulative Vegas (carrying the score into the next game) is not in this epic.
- Pass limits from R12.

Reason: [WIN] and [WP] describe Vegas as paying 52 to start and 5 per foundation card, with one pass in draw 1 and three in draw 3; the −5 back keeps the score a pure function of the foundations, so undo and save restore it trivially. VISION §6.1 asks for a non-monetary mode.

### 3.4 None

No score is shown or stored. Moves and active time are still tracked.

### 3.5 Pseudo-code

```ts
type Kind = 'wasteToTableau' | 'wasteToFoundation' | 'tableauToFoundation'
          | 'foundationToTableau' | 'tableauToTableau' | 'draw' | 'recycle';

// Standard: delta for one action. `flipped` is true when the action turned a tableau card face up.
// `recycleNumber` is 1 for the first recycle of the game, 2 for the second, and so on.
function standardDelta(kind: Kind, flipped: boolean, draw: 1 | 3, recycleNumber: number): number {
  const base = {
    wasteToTableau: 5, wasteToFoundation: 10, tableauToFoundation: 10,
    foundationToTableau: -15, tableauToTableau: 0, draw: 0,
    recycle: draw === 1 ? -100 : (recycleNumber >= 3 ? -20 : 0),
  }[kind];
  return base + (flipped ? 5 : 0);
}

// Applied on each action; the previous value is stored on the history entry for undo.
moveScore = Math.max(0, moveScore + standardDelta(...));

function standardDisplay(moveScore: number, timed: boolean, seconds: number, won: boolean): number {
  if (!timed) return moveScore;
  const penalised = Math.max(0, moveScore - 2 * Math.floor(seconds / 10));
  const bonus = won && seconds >= 30 ? Math.floor(700000 / seconds) : 0;
  return penalised + bonus;
}

function vegasScore(cardsOnFoundations: number): number {
  return -52 + 5 * cardsOnFoundations;
}
```

### 3.6 Where the score lives

The running score (Standard's floored move-score, Vegas's score, 0 for None) is a fold of the actions' move records and is kept in the saved game with each history entry's score before it. The time rules of 3.2 are never stored: the score shown is a pure function of the game and the active milliseconds (`displayScore(game, activeMs)`), and a result stores the running score while the session runtime stores `activeMs` beside it; the final score is `scoreResult(result, activeMs)`. So the same game and active time always give the same score, after a save, a resume or a rebuild of the statistics. An explicit flip scores nothing in Vegas (no card reaches or leaves a foundation). Source: Ludexa decision (#19).

### 3.7 Worked examples (test vectors)

| Case | Expected |
|---|---|
| Waste → foundation (Ace) | 0 → 10 |
| Tableau → foundation that flips a card | +15 |
| Tableau → tableau that flips a card | +5 |
| Score 40, foundation → tableau | 25 |
| Score 10, foundation → tableau | 0 (floor) |
| Undo of that move | 10 (stored prior score) |
| Draw 1, score 150, first recycle | 50 |
| Draw 1, score 60, recycle | 0 (floor) |
| Draw 3, recycles 1, 2, 3, 4 from score 100 | 100, 100, 80, 60 |
| Timed, moveScore 500, 95 s, not won | 500 − 18 = 482 |
| Timed, moveScore 20, 200 s, not won | 0 |
| Timed win, moveScore 600, 125 s | 600 − 24 + floor(700000/125) = 576 + 5600 = 6176 |
| Timed win, moveScore 600, 29 s | 600 − 4 + 0 = 596 |
| Timed win at exactly 30 s, moveScore 600 | 600 − 6 + 23333 = 23927 |
| Vegas, new deal | −52 |
| Vegas, 10 cards up, one comes back | −52 + 45 = −7 |
| Vegas, win | +208 |

## 4. Interaction

### 4.1 Inputs

| # | Decision | Reason | Source |
|---|---|---|---|
| I1 | **Tap to move** is the primary input on phones and the default for mouse clicks. A tap on a face-up card moves the unit it heads to the best destination (4.2) at once, with no wait. A tap on the stock draws or recycles. A tap on a face-down card, an empty pile or the foundations' empty slots does nothing. | Dragging small cards on a 360 px screen is slow and error-prone; VISION asks for a tap alternative to drag. | [V] §4.3, §6.1 |
| I2 | **No legal destination:** the card stays, a short shake (reduced motion: two outline flashes) and the announcement "No move for Seven of hearts". | A visible, non-blocking failure path. | [WCAG] 4.1.3 Status messages |
| I3 | **Choose another destination:** long-press (500 ms) or a mouse right-click on a face-up card selects its unit without moving it. Legal destinations get the drop-target outline. Tapping a legal destination places the unit; tapping anything else, or Esc, cancels. | Tap-to-move picks one destination; this gives full choice without drag. | Ludexa decision; [WCAG] 2.5.7 Dragging movements (a single-pointer alternative to drag) |
| I4 | **Drag and drop** is the second input. A drag starts after 8 px of movement (shorter is a tap). The unit follows the pointer; legal destinations get the drop-target outline. On release the unit goes to the legal pile whose hit region overlaps the dragged top card most; with no legal overlap it travels back. | Expected on desktop and tablets. The 8 px threshold separates tap from drag. | [V] §6.1 |
| I5 | **Double-tap / double-click** sends a single top card to its foundation if legal. With tap-to-move on (the default), the first tap already prefers the foundation, so the second tap within 300 ms on the same pile is ignored when the first tap made a move. With tap-to-move off (setting), a single tap selects as in I3 and a double-tap sends to the foundation. | Keeps the classic gesture without a 300 ms delay on every tap, and without the second tap acting on the newly exposed card. | Ludexa decision |
| I6 | **Hit regions.** A tableau column's hit region is its full column width plus half the gap on each side, from the column's top to the bottom of the board. A stacked face-up card's region is its visible strip; the top card's region is the whole card. Face-down cards are not targets. | Gives targets of about 49 px wide at 360 px (section 8). | [MD], [WCAG] 2.5.8 |
| I7 | **Animations never block input.** A new action finishes the running animation at once; the state was committed when the action was accepted. | VISION: "never block game logic on animation completion". | [V] §4.1, §6.1 |

### 4.2 Tap-to-move target priority

For the unit headed by the tapped card, list every legal destination and take the first by this order:

1. **Foundation** (single card only): the foundation of that suit; for an Ace, the empty foundation with the lowest index.
2. **Tableau move that reveals a face-down card** (the card under the unit is face down): a non-empty destination before an empty one.
3. **Tableau move onto a non-empty column** (no reveal).
4. **King-headed unit to an empty column** (no reveal), except when the King is already at the bottom of its column (that move is pointless and is not taken by a tap; it stays possible by drag or I3).

Tie-break inside a tier: the destination column with the lowest index (`T0` first). Foundations tie only for Aces (lowest index). Source order does not arise: a tap names one unit.

Reason: playing to the foundation and revealing hidden cards are the two moves that most often advance a Klondike game; the rest prefer keeping empty columns free. Source: [WP] (strategy notes: turn over face-down cards, keep empty columns for Kings); the issue's required order.

### 4.3 Keyboard

The board is one tab stop (a roving focus over the piles, [WCAG] 2.1.1 Keyboard, 2.4.3 Focus order); the toolbar is the next tab stop.

| Key | Effect |
|---|---|
| Left / Right | Previous / next pile in the row (top row: stock, waste, `F0..F3` in screen order; bottom row: `T0..T6`). Stops at the ends. |
| Down (top row) | To the tableau column below: stock → `T0`, waste → `T1`, `F0..F3` → `T3..T6` (right-handed; mirrored for left-handed). Lands on the column's top card. |
| Up / Down (tableau) | Through the face-up cards of the column; Up past the deepest face-up card goes to the top-row pile above (`T0` → stock, `T1`/`T2` → waste, `T3..T6` → `F0..F3`, right-handed). |
| Enter or Space | On the stock: draw or recycle. On a face-up card: pick up the unit it heads (as I3). While holding a unit: place it on the focused pile if legal, else announce "Cannot place there". |
| Shift+Enter | Tap-to-move the focused card (4.2). |
| F | Send the focused top card to its foundation if legal. |
| D | Draw or recycle, from anywhere. |
| Z, Ctrl+Z (Cmd+Z) | Undo. |
| Y, Ctrl+Y, Ctrl+Shift+Z (Cmd+Shift+Z), Shift+Z | Redo. |
| H | Next hint (section 5). |
| N | New game (asks first if the current game has had an action). |
| R | Restart this deal (asks first, section 6). |
| Esc | Drop a held unit back, or close a hint. |

Single-letter keys act only when focus is on the board, never in a text field ([WCAG] 2.1.4 Character key shortcuts: they can be turned off in settings).

### 4.4 Left-handed layout

A setting. It mirrors only the top row: foundations on the left (`F0` leftmost), then the waste, then the stock at the far right; the waste fan grows leftwards. The tableau is never mirrored (`T0` stays leftmost), so the deal, the logic, the tie-breaks and the tests are unchanged. Reason: the stock is the most tapped pile; a left thumb reaches the left edge, a right thumb the right one. Source: Ludexa decision; [V] §4.1 (accessible controls).

## 5. Assistance

### 5.1 Pointless moves

A legal move is **pointless** when any of these holds. Pointless moves stay legal; they are never hinted and do not count as useful.

| # | Pointless move |
|---|---|
| P1 | Tableau → tableau where the card under the unit is face up (or the unit is a King at the column's bottom), unless it is H5 or H6 below. This covers shuffling a run between two equivalent columns. |
| P2 | A King-headed unit at the bottom of its column, to an empty column. |
| P3 | The exact reverse of the previous action (the same cards back to the pile they just left). |
| P4 | Any foundation → tableau move (never hinted; the player may still make it). |
| P5 | Foundation to foundation (illegal anyway, R7). |

### 5.2 Hint ranking

The hint list is every legal, non-pointless move, ordered by tier, then by the tie-breaks. Tiers, best first:

| Tier | Move |
|---|---|
| H1 | Tableau → foundation that reveals a face-down card |
| H2 | Tableau → tableau that reveals a face-down card (tie: the source column with the most face-down cards first) |
| H3 | Waste → foundation |
| H4 | Tableau → foundation that reveals nothing (including one that empties a column) |
| H5 | Tableau → tableau that splits a run so that the newly exposed card can go to a foundation next |
| H6 | Tableau → tableau that empties a column while a King that is not at a column's bottom (or the waste's top King) can fill it |
| H7 | Waste → tableau (onto a non-empty column before an empty one) |
| H8 | Draw (or recycle, if a pass is left) |

Tie-breaks after the tier rule: source waste before tableau, then the lowest source column index, then destination foundation before tableau, then a non-empty destination before an empty one, then the lowest destination index.

Behaviour:
- Pressing Hint shows the first move: the Token hint ring around the source unit and the destination, an arrow between them, and the announcement "Hint: move Five of clubs to column 4". Pressing again shows the next one, wrapping to the first.
- **A hint never plays a move.** Any action, Esc or a tap elsewhere clears it.
- Each hint shown adds 1 to `hintsUsed` on the game's result.
- Hints are computed locally, with no network ([V] §6.1).

Reason: the order follows common Klondike strategy (free hidden cards first, take sure foundation plays, keep empty columns for Kings, draw last). Source: [WP] strategy notes; [V] §6.1.

### 5.3 No more useful moves

**Definition.** "No more useful moves" holds when both are true:
1. No legal non-pointless card move exists now (tiers H1 to H7 are empty).
2. Drawing cannot help: simulate draws and recycles, without card moves, through the passes left (for unlimited passes, one full cycle of stock plus waste); no waste top reached has a legal move to a foundation or to the tableau.

It is checked after every action.

**How it is shown.** A non-modal bar in the hint bar area (Deep felt): "No more useful moves." with three buttons: **Undo**, **Restart this deal**, **New game**. Play can go on (the player may still make pointless or foundation-to-tableau moves). The game is never called lost or unwinnable, because P4 moves are ignored and the check does not search ahead; Ludexa says "unwinnable" only after a complete proof, and this epic has none. Hint, while this holds, shows the same bar. Reason: an honest message with a recovery path; VISION forbids misrepresenting a deal. Source: [V] §6.1, §4.1 (no modal interruptions).

### 5.4 Auto-finish

**Offered when** the stock and the waste are empty and every tableau card is face up. A **Finish** button then appears in the bottom bar (announced "You can finish automatically"). It is never played without the player's tap, except with the setting "Auto-finish: always" (default "ask"; a third value "off" hides it).

**Proof it is safe.** With every card face up, each column is one valid descending run (R4). The lowest-ranked card not yet on a foundation must be a column's top card (any card above it in its run has a lower rank, which would contradict "lowest"), and its foundation holds exactly its predecessor. So one card can always go up, until all 52 are there.

**Playback.** Repeatedly move the lowest-ranked available top card to its foundation (tie: the lowest column index). Each card is one action (+10 in Standard, +5 in Vegas), animated at 80 ms per card (reduced motion: fades). Skipping the animation lands the final state at once. All the actions are accepted when Finish is pressed (the game is won, its active time stopped and its result recorded at that moment); the animation only plays them back, so the final state, time and score are the same whether it is watched or skipped (#24).

Reason for the strict rule: with cards left in the stock, a limited-pass Vegas game may not finish, so "stock and waste empty" is the rule that is provably valid in every mode, as VISION asks ("optional auto-finish when the result is provably valid"). Source: [V] §6.1.

## 6. Statistics and streaks

| # | Decision | Reason |
|---|---|---|
| S1 | **Buckets.** Statistics are kept per (draw mode × scoring mode): draw 1 or 3 × Standard, Standard timed, Vegas, None (8 buckets), and combined over all buckets. Timed is its own bucket because its scores are not comparable with untimed ones. | VISION: per-game statistics, personal best; scores compare only within a mode. |
| S2 | **Played game** = a game in which at least one action (a draw, a recycle or a card move) was ever accepted (`everActed`), even if undo later took the move count back to 0. | The issue's rule ("at least one move"); a draw is play. |
| S3 | **Won** = all 52 cards reached the foundations. Recorded once, when the last card lands (VISION §3: never twice after a crash or replay). | Standard win condition. |
| S4 | **Lost** = a played game that ended without a win: the player started a new game, restarted the deal, or deleted the save. Leaving or closing the app does not end a game; it resumes. | Klondike has no forced loss; ending a played game is giving it up. |
| S5 | **Not counted.** A game ended with no action ever accepted leaves no result record and changes no statistic or streak. | Opening a deal and leaving it is not playing. |
| S6 | **Restart this deal** ends the current attempt: if it was played, it is recorded as a loss (S4) and breaks the streak; then a new game starts with the same seed and modes, counted on its own. | Otherwise restarting until a win would protect a streak and inflate the win rate. |
| S7 | **Streaks.** Current streak = consecutive wins in the bucket, ordered by result end time; a loss sets it to 0. Best streak = the highest current streak ever reached. The combined streak runs over all results in end-time order. | The issue's rule (a loss or an abandoned played game breaks it). |
| S8 | **Per bucket:** played, won, lost, win rate (`won / played`, shown as a whole percent, rounded half up; "—" when 0 played), current and best streak, best score (not in None; Standard timed includes the bonus; Vegas the highest), fastest win (fewest active seconds), fewest-moves win (move count at the win), total active time. **Combined:** played, won, lost, win rate, current and best streak, fastest win, fewest-moves win, total active time (no best score: scores across modes do not compare). | VISION §4.2 lists wins/losses, streaks, play time, personal best. |
| S9 | **Hints and undo do not change statistics.** Each result records `hintsUsed`, `undosUsed`, `redosUsed`, moves, active seconds, score, seed, draw mode, scoring mode and timed; only achievements (for example "win without undo") read the assist counts. | Assistance is part of casual play; achievements can still reward going without. |
| S10 | **Derived, not added up.** Every statistic is computed from the immutable result records, so it can be rebuilt after an import or sync. | VISION §3 (derived statistics are reconstructable). |
| S11 | **Average time** (#27) = the mean active time of the played games in the bucket (or combined), shown as `m:ss`. One result per session is read, so an imported or synced copy counts once. | The issue lists average time; every played game took time. |
| S12 | **Reset** (#27) writes one game setting per profile, `stats.resetAt` (epoch ms): statistics, the results screen's best and streak, and the library card count only results that ended after it. It asks first and deletes nothing: results, saves, achievements and other profiles are kept, and the setting is exported and backed up like any game setting. | Results are immutable (VISION §3); a reset must never lose progress. |
| S13 | **Achievements** (#27): first win; a Draw 3 win; a win without undo; a win without a hint; a win in under five minutes of active time; 3, 5 and 10 wins in a row (the combined streak). Earned only from recorded results, by the first result in S7 order that meets it, dated by its end time; stored once per profile (unique unlock). A reset does not take one away. No network gating, no prompt. | Deterministic and idempotent: replaying the same results never grants one twice or moves its date. |

## 7. Deals

| # | Decision | Reason | Source |
|---|---|---|---|
| D1 | Deals are seeded random only in this epic. A new game takes a 32-bit unsigned seed from `crypto.getRandomValues(new Uint32Array(1))` (local, works offline). The seed is saved with the game and shown as "Deal 123456789" in the game details. | Deterministic replay, restart and tests; no network. | [V] §3, §6.1 |
| D2 | **Order before the shuffle:** suits clubs, diamonds, hearts, spades; ranks Ace to King within each; `deck[i]` is suit `floor(i / 13)`, rank `i % 13 + 1`. | A fixed start order makes the seed alone define the deal. | Ludexa decision |
| D3 | **PRNG: mulberry32**, a public-domain 32-bit generator; `next()` returns a float in [0, 1): | Small, fast, well known, identical in every JavaScript engine (32-bit integer arithmetic only). | Public-domain reference code |
| D4 | **Shuffle: Fisher–Yates**, from the end: `for i = 51 down to 1: j = floor(next() × (i + 1)); swap(deck[i], deck[j])`. Then deal by R2. | The unbiased standard shuffle. | Wikipedia, "Fisher–Yates shuffle" (modern algorithm). https://en.wikipedia.org/wiki/Fisher%E2%80%93Yates_shuffle |
| D5 | Each save records `dealAlgorithm: 1`. A change to D2–D4 or R2 is a new algorithm number; old saves keep theirs. | An engine change must not change a saved deal. | [V] §3 (explicit schema versions) |
| D6 | A deal is **never** called winnable, solvable or "guaranteed". Text says "Deal 123456789", never more. | Random deals are not all winnable; about 82 % can be won even when every card is known (the "thoughtful" variant), and a player who cannot see the hidden cards wins fewer. | [STA], [V] §6.1 |
| D7 | **Follow-ups (not this epic):** verified-winnable deals (a solver run offline at build time, shipping seed lists), daily challenges, cumulative Vegas, deal numbers compatible with other games. | Recorded so they are not forgotten. | [V] §6.1 |

```ts
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
```

**Reference vectors** (produced by the algorithm exactly as written above; the engine's first test must reproduce them, and if it cannot, this record is wrong and is fixed in the same PR). Cards are rank then suit (`10H` = ten of hearts).

| Seed | `deck[0..5]` | Tableau tops `T0..T6` | First three stock cards |
|---|---|---|---|
| 1 | QD 6S JD JC 5S 6H | QD 3S 9H 9C 7S 8C 4D | KC 2C JH |
| 42 | 3S 9S 2D KD KS 9H | 3S JS 4D 10S 6S 5C QH | 8H 5D 2C |
| 4294967295 | 8H 2C 7S 2D 4D JS | 8H QC AH 9C AC AS 9H | QD JD KH |

## 8. Accessibility

| # | Decision | Reason | Source |
|---|---|---|---|
| A1 | **Suit glyphs always shown** (♠ ♥ ♦ ♣ shapes) in every card corner and on the card face; colour is never the only cue. | Players who cannot tell red from black still read the suit. | [WCAG] 1.4.1 Use of color, [V] §4.1 |
| A2 | **Colours on the card face** (`#FBFCF8`): Suit red `#C92A3A` 5.26:1, Suit black `#10201B` 16.38:1. | Above 4.5:1 for text. | [WCAG] 1.4.3, [BRAND] |
| A3 | **Four-colour deck** (setting, off by default): spades Suit black `#10201B` (16.38:1), hearts Suit red `#C92A3A` (5.26:1), diamonds blue `#1D4ED8` (6.50:1), clubs green `#1E7A34` (5.24:1), all on the card face. Glyph shapes stay. | Separates the two red and the two black suits; all four pass 4.5:1. | [WCAG] 1.4.3, 1.4.1 |
| A4 | **Sizes at 360 px wide.** Board margins 8 px, column gap 4 px: card width `floor((360 − 16 − 24) / 7) = 45` px, height 63 px (ratio 1.4). Corner index: rank at least 16 px (Bricolage Grotesque 800, so "10" fits in 20 px), suit glyph at least 14 px, both inside the top 24 px of the card. On wider screens cards grow with the column width up to 120 px wide; the index grows with them. | Rank and suit must be readable on the smallest supported phone; the index sits in the part of a stacked card that stays visible. | [V] §4.3 (do not crop cards), [BRAND] typography |
| A5 | **Touch targets.** Column hit regions are about 49 px wide at 360 px (45 + 4), full height (I6). A stacked face-up card's visible strip is 28 px, compressed to no less than 24 px when a column is long; face-down strips compress first (from 12 px to no less than 4 px). The stock, waste, foundations and buttons are at least 48 × 48 px. A mis-tap is recovered by a free undo. | 48 dp everywhere is impossible for 13 stacked cards in a 360 × 640 phone; 24 px meets WCAG AA, and the column width meets 48 dp. | [MD], [WCAG] 2.5.8 Target size (minimum), [V] §4.1 ("where practical") |
| A6 | **Focus visible.** The focused pile or card gets a 3 px solid Text `#F4FBF8` outline, offset 2 px (7.65:1 on Felt); never hidden under another card (the focused card is drawn on top of the stack while focused). The focus ring, the hint ring (amber, with an arrow) and the drop-target outline (dashed Muted) differ in shape as well as colour. | Keyboard users must always see where they are. | [WCAG] 2.4.7 Focus visible, 2.4.11 Focus not obscured, 1.4.11 Non-text contrast |
| A7 | **Screen reader.** Each pile has a label ("Column 3: 2 face-down cards, face up Nine of spades, Eight of hearts"; "Stock, 18 cards"; "Hearts foundation, up to Four"). Every action is announced in a polite live region ("Seven of hearts to the hearts foundation. Score 35."; "Drew Queen of diamonds"; "Stock refilled, pass 2"; "Undo: Seven of hearts back to column 2"). A win is announced assertively. | Moves happen without a page change; status messages must be announced. | [WCAG] 4.1.2 Name, role, value; 4.1.3 Status messages |
| A8 | **Reduced motion** (the OS `prefers-reduced-motion` or the in-app setting): card travel becomes a 120 ms cross-fade (out at the source, in at the destination); the deal shows all cards at once; no shake (two outline flashes instead); the win shows a still result with no bouncing cards. Default motion: card travel 200 ms ease-out, flip 150 ms, deal 30 ms stagger per card. | Travel and bouncing can cause discomfort; fades still show what changed. | [WCAG] 2.3.3 Animation from interactions, [V] §4.1 |
| A9 | **No time pressure by default.** Timed is off by default; the timer pauses whenever the game is not in front. | Untimed play suits every player. | [WCAG] 2.2.1 Timing adjustable |

## 9. Theme

Solitaire uses the "Solitaire: Felt" theme of [BRAND]. Tokens by name:

| Token | Hex | Use in the game |
|---|---|---|
| Felt | `#0F5B4A` | Table |
| Deep felt | `#0B4638` | Top bar, hint bar ("No more useful moves" bar), bottom bar |
| Card face | `#FBFCF8` | Card faces; also the 1.5 px outline of card backs and empty-pile outlines (7.79:1 on Felt) |
| Card back | `#12715C` | Card backs, with the mark in Deep felt. Card back on Felt is only 1.35:1, so card backs always carry the Card face outline above. |
| Suit red | `#C92A3A` | Hearts, diamonds |
| Suit black | `#10201B` | Spades, clubs |
| Token | `#FFC53D` | Hint ring (3 px, drawn on the felt side of the card, 5.09:1 on Felt) and the Hint button; never on the card face (1.53:1) |
| Text | `#F4FBF8` | Score, timer, moves, labels; the focus ring (7.65:1 on Felt) |
| Muted | `#BFE9DB` | Secondary labels, the dashed drop-target outline (6.08:1 on Felt, 8.16:1 on Deep felt) |

Ranks and scores use Bricolage Grotesque; other text uses DM Sans; both bundled, no network font ([BRAND] typography). The four-colour deck's blue `#1D4ED8` and green `#1E7A34` are additions for A3 only.

## 10. Save and recovery (what the rules require of a save)

Every accepted action is saved before the next input is handled. A save holds (save schema v3; v2 had no redo stack and is migrated with an empty one; v1 was the board alone and is migrated with an empty history): `dealAlgorithm`, seed, draw mode, scoring mode, Timed, every pile's cards and face-up state, the waste fan, pass count, recycle count, move-score, the undo and redo stacks, move count, `everActed`, active milliseconds, `hintsUsed`, `undosUsed`, `redosUsed`. Loading checks the invariants (exactly one of each of the 52 cards, valid foundations, valid face-up runs, pass count within the mode's limit); a save that fails is kept aside and not loaded, and the player is told and offered a new game, never a silent reset. A save is read by its shape when its stored label is older (a migrated save written back under its old label), never by an older shape than its label; a label newer than the engine's is refused (#25). Source: [V] §3, §6.1 (OFF-03, invalid save recovery).
