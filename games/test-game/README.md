# @ludexa/game-test-game — Tally

A tiny deterministic game (id `test-game`) that exercises the whole Game SDK: create, act, save, resume, finish and result.

**Rules.** The numbers 1 to 9, twice, are shuffled by the seed. The next number is face up. **Take** adds it to your total; **Skip** discards it (3 skips by default). Hit the target (15 by default) exactly to win; go over it or run out of numbers and you lose.

- Save schema version 2. Version 1 had no skips; `migrate` upgrades it with none left.
- `validate` checks every invariant (the deck and the moves add up to 18 numbers, the total equals the taken numbers, the status follows from them), so a tampered save is refused.
- Its dark slate theme passes the brand contrast rule and deliberately differs from the shell.

Tests: `npm run test:unit --workspace=@ludexa/game-test-game`.
