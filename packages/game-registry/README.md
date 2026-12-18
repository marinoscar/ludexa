# @ludexa/game-registry

The build-time registry of every game in the web bundle and the APK (VISION §5.3). Every game module is imported statically in `src/games.ts`; only a game's view loads lazily (`loadView`), which is allowed because every module ships in the bundle, the APK and the PWA precache. No game is ever fetched or executed from anywhere else.

```ts
import { getGame, listGames, registry } from '@ludexa/game-registry';
import { defineRegistry, RegistryError, gameManifestSchema, moduleProblems } from '@ludexa/game-registry';
```

- `defineRegistry(modules)` validates at import time and throws `RegistryError` with every problem: duplicate ids, a manifest that fails `gameManifestSchema` (zod: kebab-case ids, semver version, integer `saveSchemaVersion` ≥ 1, at least one mode with unique kebab ids, `offline: true`, a description, `#RRGGBB` theme colors, a `tile` whose `svg` is an inline `<svg>` of at most 32 KB with no remote `href`/`src` and whose `alt` is not empty), a theme that fails the brand contrast rule (`themeProblems` of `@ludexa/game-sdk`), an engine missing a method, a missing `loadView`.
- `getGame(id)` returns the module or `undefined`; `listGames()` returns every module in registration order.

Tests: `npm run test:unit --workspace=@ludexa/game-registry`; types: `npm run check:types --workspace=@ludexa/game-registry`.

## The architecture test

`test/architecture.test.ts` runs `test/architecture/check-imports.ts` over the repository. It reads imports with the TypeScript compiler (`ts.preProcessFile`: static, dynamic, re-exports, `require`) and fails when:

- `packages/game-sdk/src` imports any `@ludexa/*` package (games included), `@marinoscar/*`, `@app/*`, an HTTP client, Android code (`android` paths, `@capacitor/*`, `react-native`), anything under `apps/`, or anything outside itself by path;
- a file in `games/<a>/src` imports another game (`@ludexa/game-<b>` or a path into `games/<b>`), the registry, `@marinoscar/*`, `@app/*`, an HTTP client, Android code or `apps/` (`@ludexa/game-sdk` and `@ludexa/game-ui` are allowed);
- either calls a network API (`fetch(`, `XMLHttpRequest`, `WebSocket`, `EventSource`, `sendBeacon`) outside comments and strings.

The fixture tree `test/fixtures/arch-violations` holds one of each forbidden import and the test asserts the checker reports every one; `test/fixtures/arch-clean` must report nothing.

## Adding a game: checklist

1. Create `games/<id>` as the workspace `@ludexa/game-<id>` (copy `games/test-game`): `package.json` with `test:unit` and `check:types`, a `tsconfig.json`, and a dependency on `@ludexa/game-sdk` only (plus `@ludexa/game-ui` and bundled libraries).
2. Write the engine (`GameEngine`): pure, seeded through the given `Rng`, `deserialize` through `decodeState` with a full `validate`.
3. Write the manifest: a new, permanent kebab-case id; semver version; `saveSchemaVersion: 1`; modes; `offline: true`; a description; the game's own `GameTheme` from the brand doc's roles that passes `assertThemeContrast`; and a `tile` (`src/tile.ts`): an original 16:9 SVG drawn for this game, never art from another game, with alt text. The library card, the resume card and the details page show it (#189).
4. Write the view as a component of `GameViewProps<State, Action>` and export the module: `{ manifest, engine, defaultOptions?, loadView: () => import('./view') }` as the default export.
5. Test legal and illegal actions, the end states, deterministic replay (same seed and actions, same state), the save codec (round trip, invalid payloads refused, every older schema version migrated) and a full session through `createGameController` with `@ludexa/game-sdk/testing`.
6. Register it: one import and one entry in `packages/game-registry/src/games.ts`, and add `@ludexa/game-<id>` to this package's dependencies.
7. Run `npm run test:unit` and `npm run check:types` for the game and the registry, and `npm run lint`.
