/**
 * @ludexa/cloud-sync: optional backup sync of a player's results, achievement
 * unlocks and profile/game settings (VISION §7.3, docs/sync.md). Never on the
 * gameplay path: games do not import it, and nothing here can fail a game.
 */
export { createSyncClient, syncMetaKeys, PROFILE_ACCOUNTS_KEY } from './client.js';
export type { LinkResult, SyncClient, SyncClientOptions, SyncNowOptions, SyncState, SyncStatus } from './client.js';
export { attachSyncTriggers } from './triggers.js';
export type { SyncTriggerOptions, SyncTriggers, TriggerTargets } from './triggers.js';
export { createFetchTransport } from './fetch-transport.js';
export type { FetchTransportOptions } from './fetch-transport.js';
export { SyncTransportError, isSyncTransportError, kindOfStatus } from './errors.js';
export type { SyncErrorKind } from './errors.js';
export { backoffCeilingMs, backoffDelayMs, DEFAULT_BACKOFF_BASE_MS, DEFAULT_BACKOFF_CAP_MS } from './backoff.js';
export type { BackoffOptions } from './backoff.js';
export {
  SYNC_CLIENT_SCHEMA_VERSION,
  SYNC_MAX_OPS_PER_PUSH,
  SYNC_MAX_PULL_LIMIT,
  SYNC_PAYLOAD_VERSION,
} from './protocol.js';
export type { PullRecord, PullResponse, PushOp, PushRequest, PushResponse, RejectCode, SyncTransport } from './protocol.js';
