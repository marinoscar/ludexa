# @ludexa/cloud-sync

Optional backup sync of a player's results, achievement unlocks and profile and game settings (VISION §7.3). The protocol, merge rules, revisions, backoff and the account and profile model are in [docs/sync.md](../../docs/sync.md); this page is the package's contract.

Framework-free: it uses the `LocalStore` contract of [`@ludexa/local-storage`](../local-storage/README.md) (whose outbox is written in the same transaction as each change) and a `SyncTransport`. Games never import it, and nothing here can fail or block a game.

```ts
import { attachSyncTriggers, createFetchTransport, createSyncClient } from '@ludexa/cloud-sync';

const sync = createSyncClient({
  store,                                   // LocalStore
  transport: createFetchTransport({ baseUrl: '/api', getAccessToken }),
  accountId, deviceId,
  onStatus: (status) => { /* Settings: status.state, lastSuccessAt, pending, lastError */ },
});
await sync.linkProfile(profile.id);        // explicit, from Settings → Account
const triggers = attachSyncTriggers(sync);  // foreground, online, triggers.trigger()
```

## API

| Export | Contract |
|---|---|
| `createSyncClient(options): SyncClient` | Options: `store`, `transport`, `accountId`, `deviceId`, `clock?`, `random?`, `onStatus?`, `isSignedIn?`, `adoptRemoteProfiles?` (default `true`), `remoteProfileName?` (`Synced player`), `batchSize?` (100, max 200), `pullLimit?` (200, max 500), `backoff?` (`{ baseMs: 2000, capMs: 900000 }`). |
| `SyncClient.syncNow({ ignoreBackoff? })` | Uploads newly linked profiles, drains the outbox of linked profiles, then pulls. Concurrent calls share one run. **Never rejects**: resolves with the `SyncStatus`. |
| `SyncClient.getStatus()` / `refreshStatus()` | `{ state, lastSuccessAt?, pending, lastError? }`; `state` is `idle`, `syncing`, `paused-signed-out`, `paused-unauthorized`, `deferred`, `offline` or `error`. `refreshStatus` re-reads the store and never rejects. |
| `SyncClient.linkProfile(id, { uploadExisting? })` | `{ ok: true }` or `{ ok: false, reason: 'no_profile' \| 'linked_to_other_account' }`. |
| `SyncClient.unlinkProfile(id)`, `listLinkedProfiles()` | Unlinking deletes nothing local. |
| `attachSyncTriggers(client, { window?, document?, debounceMs?, syncOnAttach? })` | `{ trigger(), detach() }`; no timer while hidden. |
| `createFetchTransport({ baseUrl, getAccessToken?, fetch?, timeoutMs?, clientSchemaVersion? })` | The web `SyncTransport`. |
| `SyncTransport` | `{ push(body): Promise<PushResponse>; pull(since, limit): Promise<PullResponse> }`, failing with `SyncTransportError` (`kind`: `unauthorized`, `deferred`, `offline`, `server`, `invalid`; `status?`, `code?`). Android (#14) implements it over the native bridge. |
| `backoffDelayMs(attempt, random?, options?)`, `backoffCeilingMs(attempt, options?)` | Full jitter: `random() × min(cap, base × 2^(attempt−1))`. |
| `syncMetaKeys(accountId)`, `PROFILE_ACCOUNTS_KEY` | The sync metadata keys (namespaced per account). |
| `SYNC_CLIENT_SCHEMA_VERSION`, `SYNC_PAYLOAD_VERSION` | Both 1. |

`@ludexa/cloud-sync/testing` exports `createFakeSyncServer()`: an in-memory server with the API's merge rules, and transports to it that can fail before or after applying a request, be down, repeat a push, and hold one push so later ones overtake it.

## Tests

```bash
npm run test:unit --workspace=@ludexa/cloud-sync
npm run check:types --workspace=@ludexa/cloud-sync
```

`test/fixtures/merge-scenarios.json` is shared with `apps/api/test/sync.db.spec.ts`: the fake server and the real API pass the same scenarios. Change both when a merge rule changes.
