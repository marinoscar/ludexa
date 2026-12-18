# @ludexa/game-sdk

The contract between Ludexa and a game (VISION §5.2): the manifest, the engine, the per-game theme, the view contract, seeded randomness, the session runtime (save, resume, pause, active time, lifecycle, result) and the services a view gets. Framework-free: no React, no storage, no network, no platform package. The app plugs storage and settings in through two small ports.

Source is consumed as TypeScript directly (no build). Tests: `npm run test:unit --workspace=@ludexa/game-sdk`; types: `npm run check:types --workspace=@ludexa/game-sdk`.

## The pieces

| Export | What it is |
|---|---|
| `GameManifest`, `GameMode` | Stable kebab-case `id` (never reused or renamed), `name`, semver `version`, integer `saveSchemaVersion`, `category`, `modes: {id, label}[]`, `offline: true` (a literal type, not a setting), `theme`, `description`, `tile: { svg, alt }` (the library and details picture, #189: an original inline SVG, 16:9, at most 32 KB, nothing remote; `alt` describes it), optional `minPlayers`. |
| `GameEngine<State, Action, Options, Result>` | The rules, pure: `create(options, rng)`, `reduce(state, action)` returning `{ state, events? }` or `{ error }` (state unchanged), `validate(unknown): state is State`, `serialize(state)` (JSON-safe), `deserialize(data, saveSchemaVersion)` (validates, throws `InvalidStateError`), `isFinished(state)`, `getResult(state)` (non-null exactly when finished), optional `migrate(data, fromVersion)`. |
| `decodeState(engine, data, version, currentVersion, gameId?)` | The usual `deserialize`: refuses a newer version, migrates an older one with `migrate`, validates, throws `InvalidStateError`. |
| `createRng(seed)`, `seedFromString`, `randomSeed` | mulberry32 (32-bit; identical on every platform; pinned by a snapshot test), `next()` in [0, 1), `nextUint32()`, `int(max)`, `shuffle(items)` (Fisher–Yates, returns a copy), `state()` (`createRng(rng.state())` continues the sequence). `seedFromString` is FNV-1a; `randomSeed` uses `crypto.getRandomValues`. Not cryptographic. |
| `GameTheme`, `checkThemeContrast`, `assertThemeContrast`, `themeProblems` | The roles of `docs/brand/README.md`: `ground`, `surface`, `raised`, `divider`, `text`, `muted`, `primary`, `onPrimary`, `accent`, as `#RRGGBB`, with `mode: 'light' \| 'dark'`. Every text pair needs 4.5:1: text on ground, surface and raised; muted on ground and surface; onPrimary on primary. |
| `createGameController(...)` | The runtime of one session (below). |
| `SaveStorePort`, `StoredSave`, `GameResultRecord`, `RevisionConflictError`, `resultIdFor` | What the controller needs from local storage. The app adapts `@ludexa/local-storage` to it. |
| `SettingsPort`, `SETTINGS_KEYS`, `AudioPort`, `HapticsPort`, `createGameServices`, `GameServices` | Settings (synchronous reads of the loaded settings; a game's keys are `game.<id>.<key>`), `playSound` and `vibrate` (no-ops by default, silenced by `ludexa.sound` / `ludexa.haptics` set to `false`), clock and a presentation RNG. |
| `GameViewProps`, `ViewComponent`, `GameModule` | The UI contract: a view is any function of `{ state, dispatch, services, theme, manifest, activeMs?, onNewGame?, onRestart?, onExit?, pastResults? }` (`onRestart({ seed, options? })` deals the same seed again, `onExit()` goes back to the library, `pastResults()` gives the profile's results of this game recorded before this session, from local storage, for a results screen's best and streak (#24); `activeMs()` is the session's active play time for an on-screen timer; a host without a session clock omits it; `onNewGame(request?)` starts a new game as the host's own control does, for a keyboard shortcut or a settings sheet in the view, and the view asks the player first; `request.mode` names another mode to open instead, whose game in progress resumes while this one stays saved). A React function component fits; the SDK imposes no renderer. `GameModule = { manifest, engine, defaultOptions?, defaultMode?, summarizeSave?, abandonResult?, showsResults?, loadView, loadSettingsView?, statistics?, resultsSummary? }` (`abandonResult(state)`: the result of a played attempt the player ends without finishing it, or null, which the host passes to `abandon({ result })`; `showsResults`: the view has its own results screen, so the host shows no "Game over" bar). |
| `defaultOptions(mode, settings)`, `defaultMode(settings)`, `newGameSetup(game, settings, requested?)` | New games from the player's saved preferences. The host passes the game's `GameSettings` (this profile); `defaultMode` names the mode a new game opens in when the player names none, `defaultOptions` the options of a new deal. `newGameSetup` is what a host calls: the requested mode if it is one of the game's, else `defaultMode`'s answer if it is, else the first mode; then `defaultOptions(mode, settings)` or `{}`. Settings are read at the call, so a change applies to the next deal only; a resumed game keeps the options it was dealt with. |
| `GameSettingsViewProps`, `loadSettingsView`, `createGameSettings(gameId, port)` | A game's settings sheet outside a game (the game's page): `{ settings, theme, manifest, onClose }`, loaded lazily and bundled like the view. `createGameSettings` is a game's `GameSettings` over the app's `SettingsPort` without a session (the same `game.<id>.<key>` keys `createGameServices` uses). |
| `GameStatistics`, `StatGroup`, `StatFigure`, `AchievementStatus`, `STATS_RESET_KEY`, `statsResetAt`, `sinceReset` | Statistics and achievements (#27). `GameModule.statistics?(results, resetAt)` returns `{ groups, achievements }`: groups (the combined one first, then one per mode) of figures already as text (`{ id, label, value }`), and every achievement as `{ id, title, description, current, target, earnedAt }` (epoch ms of the result that earned it, or null). Pure and deterministic, from the profile's result records, so it is rebuilt the same after an import or a sync. `GameModule.resultsSummary?(results, settings)` is the library card's one line, or null. A reset is the game setting `stats.resetAt` (`STATS_RESET_KEY`, epoch ms): `statsResetAt(settings)` reads it and `sinceReset(results, resetAt)` keeps the later results; statistics count only those, achievements count every result, and nothing is deleted. |
| `SaveSummary`, `SaveSummaryInput` | `summarizeSave(save)` (optional, pure) describes a saved game for the library's "Resume" card: `{ modeLabel, moves, activeMs, text }` (a game may add fields), or `null` when the save cannot be read. A `StoredSave` is a valid input. |
| `GameAvailability`, `GameModule.availability?()` | The library card's line for a game whose content the player brings (#82, #96): `{ label, ready, action? }`, read from this device only. `ready` is false until the content is there. The optional `action: { label }` adds a card button that opens the game's settings sheet on its page (`/games/<id>?settings=open`), for example "Import your game files". |
| `BACK_EVENT`, `requestBack(target)`, `onBack(target, handler)` | The system Back bridge (#95). The web app sets `window.ludexaBack = () => requestBack(window)`, and the Android app calls it before it walks the history. A view that handles Back (closes a menu, leaves full screen, pauses) listens with `onBack(window, () => handled)`. The first listener that returns true cancels the one `ludexa:back` event, and only an unhandled Back moves the page back. These are DOM events only. |
| `@ludexa/game-sdk/testing` | `InMemorySaveStore`, `InMemorySettings`, `FakeClock`, `sequentialIds`, for tests only. |

## The session controller

```ts
const game = createGameController({ manifest, engine, store, profileId, mode, options, clock?, wallClock?, newSessionId?, onEvent? });
await game.start({ seed? });     // resumes the active save of (profile, game, mode), or deals a new game
await game.dispatch(action);     // { ok: true, events } | { ok: false, error }
game.subscribe(snapshot => ...); // status, state, sessionId, seed, revision, activeMs, background, result
game.pause(); game.resume(); game.background(); game.foreground();
await game.finish();             // automatic when an action ends the game
await game.abandon();            // or abandon({ result }): record a played attempt ended without finishing (a loss), once
await game.flush();
```

- **Saves.** A new game is saved at once (revision 1). Every accepted action updates the state and the subscribers synchronously, then queues a save. Saves run one at a time with `expectedRevision`, so they never interleave; a save that finds nothing new is skipped, so rapid actions coalesce into fewer revisions and none is lost. A failed save emits `persist-failed` and the change stays pending for the next save. `pause()` and `background()` also save (the active time).
- **Resume.** `start()` loads the active save, decodes it with `engine.deserialize` (migration and validation) and resumes the exact state, seed and revision. A save from an older schema is rewritten in the current one. An invalid save (`InvalidStateError`) is never used: it is marked `abandoned`, `save-discarded` is emitted and a new game starts.
- **Active time.** Counts only from the first action, only while in the foreground and not paused, from an injectable monotonic `Clock`. Time spent backgrounded never counts. It is stored in every save as `activeMs`.
- **Result.** `finish()` saves the final state, records `GameResultRecord` with `id = resultIdFor(sessionId)`, then closes the save as `finished`. It runs once per controller, and the store's `recordResult` is idempotent by id and by session, so a retry, a replay or a crash between recording and closing never records twice: on the next `start()` a save whose game is over is closed with `{ recorded: false }`. `abandon({ result })` records the given result the same way (same id, at most once per session) before closing the save as `abandoned`, and returns `{ recorded }`; `abandon()` records nothing.

## The ports (for the app's adapter)

```ts
interface SaveStorePort {
  loadActive(profileId: string, gameId: string, mode: string): Promise<StoredSave | null>;
  save(save: StoredSave, expectedRevision?: number): Promise<StoredSave>; // revision = previous + 1 (1 for new); expectedRevision 0 = must not exist; mismatch → RevisionConflictError
  finish(sessionId: string, status: 'finished' | 'abandoned'): Promise<void>;
  recordResult(result: GameResultRecord): Promise<{ recorded: boolean }>; // idempotent by id and by sessionId
}
interface SettingsPort { get(key: string): unknown; set(key: string, value: unknown): void | Promise<void>; }
```

`StoredSave` is `{ id, profileId, gameId, gameVersion, saveSchemaVersion, mode, seed, state, revision, status: 'active' | 'finished' | 'abandoned', activeMs, startedAt, updatedAt }` (times in epoch milliseconds).

## Rules for engines

- Pure functions of their input: no `Math.random`, `Date`, timers, storage, network or framework.
- Randomness only from the `Rng` given to `create`. Randomness needed later lives in the state (a pre-shuffled deck, or `rng.state()`).
- `reduce` never mutates; an illegal action returns `{ error }`.
- `deserialize` never trusts its input: validate the whole state, including invariants (totals, card counts).
- Bump `saveSchemaVersion` when `serialize` changes shape and add a `migrate` step and a fixture for the old version.

## Dependency rules

The SDK imports no other Ludexa package, no game, no app, no `@marinoscar/*` or `@app/*` package, no HTTP client and no Android code, and calls no network API. `packages/game-registry/test/architecture.test.ts` enforces it.
