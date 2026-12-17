# games

One npm workspace per game (for example `games/solitaire`). A game depends on `@ludexa/game-sdk` only and never imports another game.

- `games/test-game` (`@ludexa/game-test-game`, "Tally"): a tiny test game that exercises the whole SDK; the template for a new game. How to add a game: `packages/game-registry/README.md`.
