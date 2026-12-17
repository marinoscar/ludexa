# Backup sync

Optional backup of a player's results, achievement unlocks and profile and game settings to the server, and from there to their other devices (VISION §7.3, issue #15). It is never on the gameplay path: games do not import it, a game never waits for it, and no sync error, sign-in prompt or network error is ever shown in front of a game.

| Part | Where |
|---|---|
| The durable outbox (written in the same transaction as each local change) and `applyRemote` | `packages/local-storage` (`@ludexa/local-storage`, README) |
| The client: outbox drain, retries, incremental pull, status, triggers, the web transport | `packages/cloud-sync` (`@ludexa/cloud-sync`, README) |
| The API: push, pull, merge rules, revisions | `apps/api/src/sync/`, `apps/api/prisma/fragments/sync.prisma` |
| The merge-rule scenarios both the fake server and the real API must pass | `packages/cloud-sync/test/fixtures/merge-scenarios.json` |

## What is synced, and what is not

| Synced | Not synced |
|---|---|
| Game results (immutable) | Games in progress (sessions and saves): a follow-up issue |
| Achievement unlocks | Device ("global") settings: theme, sound and the like belong to the device |
| Profile and game settings, and their deletion | Statistics: never stored or added on the server (below) |
| | Profiles' names and avatars: a device that receives a profile it does not have names it "Synced player" |

**Statistics are not stored on the server.** Every statistic (games played, won, best score, streaks) is rebuilt on each device from the immutable results it holds. Two devices with the same results show the same statistics; device totals are never added together, so a result counted twice is impossible by construction.

## Protocol

Every route requires a signed-in user with the permission `sync:use`, which every organization role holds (the default `viewer` role included). Every body is validated with zod. Every query is confined to the caller's user id (`PrismaService.forUser`), and every table's key starts with the user id, so two accounts never see or overwrite each other's records, even with the same client ids.

### `POST /api/sync/push`

```json
{ "clientSchemaVersion": 1, "deviceId": "…",
  "ops": [{ "opId": "<uuid>", "profileKey": "<local profile uuid>", "entity": "result|achievement|setting",
            "entityId": "<uuid>", "payloadVersion": 1, "payload": { } }] }
```

At most 200 operations; at most 16 KiB of JSON per payload. The answer (in the API's `{ data }` envelope):

```json
{ "acked": ["<opId>", "…"], "rejected": [{ "opId": "…", "code": "invalid_payload" }], "serverRevision": 42 }
```

- **Idempotent.** The server keeps a ledger of the operation ids each user pushed (`sync_operations`, keyed by user and op id). An op id already in it is acknowledged again without any change. The whole batch is one transaction: an interrupted request applies all of it or none, and the retry acknowledges what was applied.
- **Rejected** operations are final (the client drops them): `invalid_op` (unknown entity), `unsupported_payload_version`, `payload_too_large`, `invalid_payload` (the payload's shape, or its id or profile not matching the operation). One bad operation never blocks the rest of the batch.

Payloads (version 1) are the local store's records: a `GameResult`, an `AchievementUnlock`, and for a setting `{ id, scope, key, value, updatedAt, deleted }` with a `profile` or `game` scope.

### `GET /api/sync/pull?since=<revision>&limit=<n>&clientSchemaVersion=1`

Returns the caller's records changed after revision `since`, oldest first, at most `limit` (default 200, at most 500):

```json
{ "records": [{ "revision": 43, "entity": "result", "profileKey": "…", "entityId": "…", "payloadVersion": 1, "payload": { } }],
  "nextSince": 43, "hasMore": false, "serverRevision": 43 }
```

The client stores `nextSince` after applying a page, and asks again while `hasMore`. Pulling is incremental and idempotent: applying the same page twice changes nothing.

### Revisions: the server orders, device clocks never do

Each user has one counter (`sync_cursors`). A push first locks it (the row lock serializes a user's pushes), and every record it creates or changes takes the next value, in the same transaction. So revisions increase strictly, commit in order, and a pull never skips a revision that commits later. A device clock that is hours off still gets the next revision.

If a client's `since` is above `serverRevision` (the server's data was reset or restored), the client starts again from 0: every apply is idempotent, so a full reconciliation is safe.

### Merge rules

| Entity | Rule |
|---|---|
| Result | Immutable, deduplicated by id. The first copy stays; a second push of the same id with other content is acknowledged and ignored (logged by id, never by content). No new revision. |
| Achievement unlock | A set: one per (profile, game, achievement). The earliest `unlockedAt` is kept; an earlier unlock replaces the payload and takes a new revision, a later one changes nothing. |
| Setting | Per field (one key of one scope of one profile): the last writer by the client's `updatedAt` wins, and only a strictly newer write takes a new revision. `deleted: true` is a tombstone (value `null`) that later pulls deliver like any other change. |

The client applies pulled records with the same rules (`LocalStore.applyRemote`): a result is inserted when its id and session are new; an unlock is added or moved to the earlier time; a setting is written when it is at least as new as the local copy (the server's choice wins a tie), deleted for a tombstone, and kept when a newer local deletion is still waiting in the outbox. Pulled records never create outbox entries.

### Schema versions

The client sends the protocol version it speaks (`clientSchemaVersion`, now 1). A client newer than the server gets **409** with `details.code: "client_newer"`; one older than the server's minimum gets **426** with `details.code: "client_too_old"` (the envelope's `code` is `SYNC_CLIENT_NEWER` / `SYNC_CLIENT_TOO_OLD`). Both mean "defer": the client shows `deferred` in Settings, keeps its outbox, and plays on. A pulled record with a newer `payloadVersion` than the client reads is deferred the same way, without moving the checkpoint.

## The client

```ts
import { attachSyncTriggers, createFetchTransport, createSyncClient } from '@ludexa/cloud-sync';

const sync = createSyncClient({
  store,                                  // the app's LocalStore
  transport: createFetchTransport({ baseUrl: '/api', getAccessToken: () => accessTokenInMemory }),
  accountId,                              // the signed-in account's id
  deviceId,                               // a stable id of this installation
  onStatus: (status) => showInSettings(status),
});
const triggers = attachSyncTriggers(sync); // foreground, reconnection, and triggers.trigger() on request
```

`syncNow()` uploads first, then pulls:

1. Profiles linked with "upload existing" send their whole local data once (results, unlocks, profile and game settings, from a snapshot; the server deduplicates).
2. The outbox of the account's linked profiles is sent in batches (oldest first, 100 per push). Acknowledged and rejected operations are removed from the outbox.
3. Pages are pulled since the account's checkpoint and applied.

Concurrent calls share one run. **`syncNow()` never rejects**: every failure becomes a status.

| Status `state` | When | Next |
|---|---|---|
| `idle` | The last run pushed and pulled everything (`lastSuccessAt`) | |
| `syncing` | A run is in progress | |
| `paused-signed-out` | `isSignedIn()` returned false: no request was made | after sign-in |
| `paused-unauthorized` | 401 or 403 | Settings says "Sign in again"; no retry is spent |
| `deferred` | 409 or 426, or data from a newer app version | after an app (or server) update |
| `offline` | The request did not reach the server | backoff, then the next trigger |
| `error` | 5xx, 429, another 4xx, an unreadable answer, or a local storage failure | backoff, then the next trigger |

The status also carries `pending` (outbox entries of the linked profiles) and `lastError` (a kind and a fixed message, never content). `lastSuccessAt` is persisted in the store's sync metadata.

### Retries: capped exponential backoff with full jitter

When a push fails with a retryable error (`offline`, `server`, `invalid`), every entry of that batch gets `attempts + 1` and `nextAttemptAt = now + random() × min(15 min, 2 s × 2^(attempts − 1))`: a ceiling of 2 s, 4 s, 8 s, … 512 s, then 15 minutes from the tenth attempt. The run stops there; later runs send only entries that are due. The explicit "Retry" in Settings (`syncNow({ ignoreBackoff: true })`) sends them at once. `unauthorized` and `deferred` do not count as attempts: the entries did nothing wrong.

### Triggers

`attachSyncTriggers(client, { window?, document?, debounceMs? })` syncs when the app comes to the foreground (`visibilitychange` to visible), when the device reconnects (`online`), on attach and on request (`trigger()`), debounced (1.5 s). No timer runs while the page is hidden, and nothing polls. Without a DOM only `trigger()` works. Android (#14) can call `trigger()` from its own lifecycle events.

### Transports

`SyncTransport` is `{ push(body), pull(since, limit) }`, failing with a `SyncTransportError` of kind `unauthorized` (401/403), `deferred` (409/426), `offline` (network, timeout), `server` (5xx, 429) or `invalid` (another 4xx, an unreadable body). `createFetchTransport({ baseUrl, getAccessToken?, fetch?, timeoutMs? })` is a plain fetch transport: the access token from memory as a bearer header, `credentials: 'include'` for the refresh cookie. The web app uses its own transport over its HTTP client, which also refreshes the session (`apps/web/src/sync/transport.ts`, [accounts.md](accounts.md)). Android (#14) provides a native-bridge transport with the same interface. A transport that throws anything else is treated as a `server` failure.

## Accounts and profiles

One client per signed-in account. Its sync metadata keys are namespaced by account id: `sync.<accountId>.pull.since` (the checkpoint), `sync.<accountId>.profiles` (linked profile ids), `sync.<accountId>.uploads` (profiles whose existing data is still to be uploaded) and `sync.<accountId>.lastSuccessAt`. One global key, `sync.profileAccounts`, maps each linked profile to its one account.

- **Linking** (`linkProfile(profileId, { uploadExisting })`) is the player's explicit act in Settings → Account, after a dialog that explains what will be uploaded ([accounts.md](accounts.md)). A profile linked to another account is refused (`linked_to_other_account`). Linking queues the profile's existing data for upload (deduplicated by the server) and restarts the pull from 0.
- **Only linked profiles are synced.** An account's client sends only the outbox entries of its linked profiles, so a second account never uploads another account's (or an unlinked guest profile's) data. Entries of unlinked profiles stay in the outbox, untouched.
- **Profiles from other devices.** A pulled record of a profile this device does not have creates that profile ("Synced player") and links it to the account. A pulled record of a local profile that is unlinked, or linked to another account, is never applied.
- **Unlinking** (`unlinkProfile`) stops syncing the profile and frees it for another account. Nothing local is deleted. **Signing out** stops sync (`isSignedIn` returns false, or the app drops the client); local data stays.

## Data on the server

Five tables, each with a cascading foreign key to the user and registered in the user-owned data registry (`apps/api/src/sync/sync.ownership.ts`) and the user-data manifest (category `game-backup`): `sync_results`, `sync_achievements` and `sync_settings` (part of the user's data export), and `sync_operations` (the idempotency ledger) and `sync_cursors` (the revision counter), which are bookkeeping and not exported. Deleting the user deletes them all. Scores are self-reported: nothing here verifies them (VISION §7.3).

## Tests

```bash
npm run test:unit --workspace=@ludexa/cloud-sync        # client, transport, backoff, triggers, fake server scenarios
npm run test:unit --workspace=@ludexa/local-storage     # applyRemote in the contract suite, on both stores
npm test --workspace=api                                # sync.service.spec.ts (mocked), conformance
npm run test:db --workspace=api                         # sync.db.spec.ts on PostgreSQL
```

- `apps/api/test/sync.db.spec.ts`: SYNC-01 (repeated, replayed, concurrent and interrupted pushes create no duplicate result or unlock), merge rules, two devices converging, revision ordering and paging, SYNC-02 account isolation (same ids under two users), rejected operations, 409/400, and the shared scenarios.
- `packages/cloud-sync/test/client.test.ts`: SYNC-01 with a lost response and a repeated request, OFF-06 (offline during play, then draining), backoff bounds, single flight, 401 and 409/426 never throwing, two devices converging (also on IndexedDB, with a reordered push), a server reset, account switching.
- `packages/cloud-sync/test/contract.test.ts`: the fake server passes the same scenario fixture as the real API.
