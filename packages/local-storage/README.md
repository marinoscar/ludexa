# @ludexa/local-storage

Local persistence: everything a player owns, stored on the device (VISION §7.1). No network, account or session is ever needed: the store is the source of truth for play on this device.

- **The contract** (`src/contract.ts`): the asynchronous `LocalStore` interface. Game code, the game SDK, the shell and sync depend on it only, never on Dexie or IndexedDB.
- **The IndexedDB store** (`createDexieStore()`, Dexie 4): the real one, database `ludexa` on the app's origin.
- **The memory store** (`createMemoryStore()`): the same semantics in memory, for tests of other packages.
- **Persistent storage** (`requestPersistentStorage()`), **export and import** (`exportAll`, `importData`).

Both stores are built on one implementation of the semantics (`src/core/store.ts`) over a small backend seam, and the same contract suite (`test/contract.suite.ts`) runs against each.

```ts
import { createDexieStore, requestPersistentStorage } from '@ludexa/local-storage';

const store = createDexieStore();
await requestPersistentStorage();            // never throws; reports { persisted, supported, usage?, quota? }
const profile = await store.ensureDefaultProfile();   // "Player 1", created silently on first launch

const session = await store.createSession({ profileId: profile.id, gameId: 'solitaire', saveSchemaVersion: 1, mode: 'klondike', seed: 42, state: initial });
await store.saveSession(profile.id, session.id, { state: next, expectedRevision: session.revision });
await store.recordResult({ profileId: profile.id, gameId: 'solitaire', sessionId: session.id, mode: 'klondike', seed: 42, outcome: 'won', score: 120 });
```

## Records

Every record has a stable UUID (`crypto.randomUUID()`, or one the caller passes) and ISO 8601 timestamps.

| Record | Fields | Rules |
|---|---|---|
| `Profile` | `id, name, avatar?, createdAt, updatedAt, isDefault` | Exactly one default while any profile exists. `ensureDefaultProfile()` is idempotent, also under concurrent calls and across tabs. Deleting a profile deletes all its data and outbox entries in one transaction. |
| `GameSession` | `id, profileId, gameId, saveSchemaVersion, mode, seed, state, revision, status, quarantineReason?, createdAt, updatedAt` | `state` is a JSON value (stored as JSON text). `revision` is 1 on create and +1 per save; `saveSession` with a stale `expectedRevision` throws a `ConflictError`. `saveSession(..., { saveSchemaVersion })` records a new save format version (a save migrated on load and written back); omitted, it is unchanged. Status `active`, `finished`, `abandoned` or `corrupt`; only an active session can be saved. |
| `GameResult` | `id, profileId, gameId, sessionId, mode, seed, outcome, score?, moves?, activeTimeMs?, data, finishedAt` | Immutable. At most one per session and one per id: recording again (a retry, a replay, after a crash) returns the stored result with `created: false`. Recording closes the session (`finished`, or `abandoned` for an abandoned outcome). |
| `AchievementUnlock` | `id, profileId, gameId, achievementId, unlockedAt` | Unique per (profile, game, achievement); unlocking again returns `created: false`. |
| Settings | `getSetting/setSetting/deleteSetting/listSettings(scope, key)` | Scope `{kind:'global'}` (the device), `{kind:'profile', profileId}` or `{kind:'game', profileId, gameId}`. Values are JSON. |
| `OutboxEntry` | `opId, profileId, entity, entityId, payloadVersion, payload, createdAt, attempts, nextAttemptAt?` | Written **in the same transaction** as the result, achievement or profile/game setting it describes (option `outbox`, default `true`, per store and per write). Global settings are never queued. `listOutbox`, `ackOutbox(opIds)`, `bumpOutboxAttempt(opId, nextAttemptAt?)`. |
| `SyncMeta` | `key, value` | `getSyncMeta/setSyncMeta`, for cloud sync's checkpoints (E01.13). |

**Applying pulled records.** `applyRemote({ profiles?, results?, achievements?, settings? })` writes what cloud sync pulled ([docs/sync.md](../../docs/sync.md)) in one transaction and **never adds an outbox entry**. A listed profile is created when missing (never renamed); a record for a profile the device does not have is skipped. A result is inserted only when its id and its session are new (no session record is needed). An achievement unlock is added, or moved to the earlier `unlockedAt` (a set; the local id stays). A setting (`{ scope, key, value, updatedAt, deleted }`, profile or game scope only) is written when it is at least as new as the local copy; a tombstone deletes it; a newer local deletion still in the outbox wins. Applying the same records twice changes nothing.

**Profile isolation.** Every query that reads a player's data takes the profile id. A profile never sees another's sessions, results, achievements, settings or outbox entries: reading another profile's record returns `undefined`, and writing to it fails with `not_found` (tested in the contract suite).

**Resuming.** `listActiveSessions(profileId, gameId?)` returns `{ sessions, corrupt }`, newest first: the "Pick up where you left off" list, plus any session that could not be read.

## Errors

Every storage failure is a `StorageError` with a `code` (and `recordId`, `reason` where they apply). A failed write is rolled back as a whole; nothing already stored is lost or deleted.

| Code | When | What the app shows |
|---|---|---|
| `quota_exceeded` | The device is out of space (`QuotaExceededError`, also wrapped by Dexie). | Free some space; nothing saved was lost. |
| `corrupt_record` | A save cannot be read: its record is damaged (`record_shape`), its state is not JSON (`state_unreadable`), or the game's validator rejected it (`state_invalid`). The record is kept, never deleted. `quarantineSession(profileId, id, reason)` marks it `corrupt` (kept, no longer offered to resume). | This save cannot be opened. |
| `conflict` | A stale `expectedRevision` (`ConflictError`, with `currentRevision`), a save to a closed session, or an id that already exists. | Reload the save. |
| `unavailable` | IndexedDB is missing, blocked or closed. | Storage is unavailable on this device. |
| `not_found` | The profile or session does not exist for this profile. | |
| `invalid_import` | An import file failed validation; nothing was written. | This file is not a valid Ludexa export. |

A value that is not JSON (a function, a `BigInt`) is a programming error and throws a `TypeError`.

## Migrations

The IndexedDB schema is the append-only list `SCHEMA_VERSIONS` in `src/dexie-schema.ts`; `CURRENT_SCHEMA_VERSION` is the last entry.

| Version | Change |
|---|---|
| 1 | Initial tables: profiles, sessions (state as a structured value), results, achievements, settings, outbox, sync metadata. |
| 2 | Sessions keep their state as JSON text (`stateJson`), so a damaged save is detectable; a state JSON cannot express is kept as it was and the session marked `corrupt` (`migration_v2_state_not_json`). Adds the `[profileId+gameId]` session index. |

Policy:

- **Never edit a shipped migration.** A version that has shipped is never changed, reordered or removed. A change to the stored data is a new version appended to `SCHEMA_VERSIONS` (`stores` lists only the tables whose indexes change; `upgrade` converts the existing records without dropping any).
- **A fixture for every earlier version.** When you add version N, add `test/fixtures/v<N-1>.json`: the tables as version N-1 wrote them (invented data only). `test/migrations.test.ts` creates a database at every earlier version from its fixture, opens it with the current store and checks that every record survives and the store works. It fails when a fixture is missing.
- An upgrade that meets a record it cannot convert keeps it and marks it, never deletes it.

## Export and import

`exportAll(store, { profileIds? })` returns a versioned JSON document (write it with `JSON.stringify`):

```json
{ "format": "ludexa-export", "version": 1, "exportedAt": "…",
  "profiles": [], "sessions": [], "results": [], "achievements": [], "settings": [] }
```

Records have the shapes above. A session whose state could not be read carries its stored text in `rawState` instead of `state`, so an export loses nothing. A full export includes the device's global settings; an export of chosen profiles does not.

`importData(store, docOrJsonText, { mode })` validates the whole document with zod first (format and version, every record's shape, unique ids, at most one result per session, every record belonging to a profile in the file). An invalid file throws `invalid_import` and nothing is written. A valid file is written in **one transaction**.

- **`merge`** adds what is missing and keeps the newer copy of what exists: a profile or setting by its `updatedAt`, a session by its `revision`. A result is skipped when its id exists or its session already has a result; an achievement is skipped when already unlocked. Importing the same file twice changes nothing the second time. Profiles and data not in the file are untouched.
- **`replace`** first deletes the data (sessions, results, achievements, settings, outbox entries) of each profile in the file, then writes the file's copy. Profiles not in the file are untouched.

Either way exactly one profile stays the default (the store's own default wins over an imported one). Imported results, achievements and profile settings are queued in the outbox unless `outbox: false` (the server deduplicates by id).

## Platforms

The web app uses IndexedDB on its origin. **Android uses the same adapter on the app's stable app-local origin in this epic** (VISION §2.4 allows it for the first milestone); a SQLite adapter behind the same contract is a follow-up issue.

## Tests

```bash
npm run test:unit --workspace=@ludexa/local-storage     # vitest, fake-indexeddb
npm run check:types --workspace=@ludexa/local-storage
```

- `test/contract.suite.ts`: the contract, run against both stores (`memory-store.test.ts`, `dexie-store.test.ts`).
- `test/migrations.test.ts`: every earlier schema version, from `test/fixtures/`.
- `test/persistence.test.ts`, `test/errors.test.ts`.
