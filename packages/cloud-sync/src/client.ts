import type {
  AchievementUnlock,
  GameResult,
  LocalStore,
  OutboxEntry,
  RemoteChanges,
  RemoteSetting,
  SettingRecord,
} from '@ludexa/local-storage';

import { backoffDelayMs, type BackoffOptions } from './backoff.js';
import { isSyncTransportError, SyncTransportError, type SyncErrorKind } from './errors.js';
import {
  SYNC_CLIENT_SCHEMA_VERSION,
  SYNC_MAX_OPS_PER_PUSH,
  SYNC_MAX_PULL_LIMIT,
  SYNC_PAYLOAD_VERSION,
  type PullRecord,
  type PushOp,
  type SyncTransport,
} from './protocol.js';

/**
 * What Settings shows. `paused-*` and `deferred` wait for something the
 * player (or an app update) does; `offline` and `error` retry with backoff.
 */
export type SyncState = 'idle' | 'syncing' | 'paused-signed-out' | 'paused-unauthorized' | 'deferred' | 'offline' | 'error';

export interface SyncStatus {
  readonly state: SyncState;
  /** ISO time of the last run that pushed and pulled everything (persisted). */
  readonly lastSuccessAt?: string;
  /** Outbox entries of this account's linked profiles still waiting to be sent. */
  readonly pending: number;
  /** The last failure; never content, only a kind and a fixed message. */
  readonly lastError?: { readonly kind: SyncErrorKind | 'storage'; readonly message: string };
}

export interface SyncClientOptions {
  readonly store: LocalStore;
  readonly transport: SyncTransport;
  /** The signed-in account this client syncs for. One client per account (docs/sync.md, "Accounts and profiles"). */
  readonly accountId: string;
  /** A stable id of this installation. */
  readonly deviceId: string;
  /** Default `() => new Date()`. */
  readonly clock?: () => Date;
  /** For the backoff jitter; default `Math.random`. */
  readonly random?: () => number;
  /** Called on every status change. A throwing callback is ignored. */
  readonly onStatus?: (status: SyncStatus) => void;
  /** When it returns `false`, a run makes no request and the status is `paused-signed-out`. */
  readonly isSignedIn?: () => boolean;
  /** Create (and link) a local profile for an account profile this device does not have. Default `true`. */
  readonly adoptRemoteProfiles?: boolean;
  /** The name of such a profile. Default `Synced player`. */
  readonly remoteProfileName?: string;
  /** Operations per push, at most 200. Default 100. */
  readonly batchSize?: number;
  /** Records per pull page, at most 500. Default 200. */
  readonly pullLimit?: number;
  readonly backoff?: BackoffOptions;
}

export interface SyncNowOptions {
  /** Send entries still waiting out their backoff (the explicit "Retry" in Settings). */
  readonly ignoreBackoff?: boolean;
}

export type LinkResult = { readonly ok: true } | { readonly ok: false; readonly reason: 'no_profile' | 'linked_to_other_account' };

export interface SyncClient {
  readonly accountId: string;
  /** Pushes the outbox, then pulls. Concurrent calls share one run. Never rejects: resolves with the status. */
  syncNow(options?: SyncNowOptions): Promise<SyncStatus>;
  getStatus(): SyncStatus;
  /** Re-reads the pending count and the last success from the store. Never rejects. */
  refreshStatus(): Promise<SyncStatus>;
  /**
   * Links a local profile to this account. Its existing results, unlocks and
   * settings are uploaded on the next run (`uploadExisting`, default `true`;
   * the server deduplicates), and the next pull starts from the beginning.
   * A profile linked to another account is refused.
   */
  linkProfile(profileId: string, options?: { readonly uploadExisting?: boolean }): Promise<LinkResult>;
  /** Stops syncing a profile. Its local data stays; nothing is deleted. */
  unlinkProfile(profileId: string): Promise<void>;
  listLinkedProfiles(): Promise<string[]>;
}

/** The global map of which account each linked profile belongs to (one account per profile). */
export const PROFILE_ACCOUNTS_KEY = 'sync.profileAccounts';

/** The sync metadata keys of one account. */
export function syncMetaKeys(accountId: string) {
  const prefix = `sync.${accountId}`;
  return {
    pullSince: `${prefix}.pull.since`,
    profiles: `${prefix}.profiles`,
    pendingUploads: `${prefix}.uploads`,
    lastSuccessAt: `${prefix}.lastSuccessAt`,
  } as const;
}

const MAX_PUSH_BATCHES_PER_RUN = 50;
const MAX_PULL_PAGES_PER_RUN = 200;

const ERROR_MESSAGES: Record<SyncErrorKind | 'storage', string> = {
  unauthorized: 'Sign in again to resume backup sync.',
  deferred: 'This app version and the server cannot sync yet; sync resumes after an update.',
  offline: 'The server could not be reached.',
  server: 'The server had a problem.',
  invalid: 'The server refused the request.',
  storage: 'Local storage could not be read or written.',
};

const STATE_OF: Record<SyncErrorKind | 'storage', SyncState> = {
  unauthorized: 'paused-unauthorized',
  deferred: 'deferred',
  offline: 'offline',
  server: 'error',
  invalid: 'error',
  storage: 'error',
};

const RETRYABLE: ReadonlySet<SyncErrorKind> = new Set(['offline', 'server', 'invalid']);

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function stringList(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];
}

function stringMap(value: unknown): Record<string, string> {
  if (!isObject(value)) return {};
  return Object.fromEntries(Object.entries(value).filter((entry): entry is [string, string] => typeof entry[1] === 'string'));
}

function byAge(a: OutboxEntry, b: OutboxEntry): number {
  return a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : a.opId < b.opId ? -1 : a.opId > b.opId ? 1 : 0;
}

function uuid(): string {
  return crypto.randomUUID();
}

/**
 * The backup sync client for one account (docs/sync.md). Framework-free: it
 * reads and writes only through the `LocalStore` contract and talks to the
 * server only through a `SyncTransport`. Nothing it does can fail or block a
 * game: `syncNow()` never rejects, and a failure only changes the status.
 */
export function createSyncClient(options: SyncClientOptions): SyncClient {
  const { store, transport, accountId, deviceId } = options;
  if (!accountId) throw new TypeError('accountId is required');
  const clock = options.clock ?? (() => new Date());
  const random = options.random ?? Math.random;
  const batchSize = Math.max(1, Math.min(options.batchSize ?? 100, SYNC_MAX_OPS_PER_PUSH));
  const pullLimit = Math.max(1, Math.min(options.pullLimit ?? 200, SYNC_MAX_PULL_LIMIT));
  const adopt = options.adoptRemoteProfiles ?? true;
  const remoteName = options.remoteProfileName ?? 'Synced player';
  const keys = syncMetaKeys(accountId);

  let status: SyncStatus = { state: 'idle', pending: 0 };
  let inflight: Promise<SyncStatus> | undefined;

  function emit(next: SyncStatus): SyncStatus {
    status = next;
    try {
      options.onStatus?.(status);
    } catch {
      // A status listener never breaks sync.
    }
    return status;
  }

  async function linked(): Promise<string[]> {
    return stringList(await store.getSyncMeta(keys.profiles));
  }

  async function profileAccounts(): Promise<Record<string, string>> {
    return stringMap(await store.getSyncMeta(PROFILE_ACCOUNTS_KEY));
  }

  async function addLinks(profileIds: readonly string[]): Promise<void> {
    if (profileIds.length === 0) return;
    const map = await profileAccounts();
    for (const id of profileIds) map[id] = accountId;
    await store.setSyncMeta(PROFILE_ACCOUNTS_KEY, map);
    const list = await linked();
    await store.setSyncMeta(keys.profiles, [...new Set([...list, ...profileIds])]);
  }

  async function countPending(profileIds: readonly string[]): Promise<number> {
    let total = 0;
    for (const profileId of profileIds) total += (await store.listOutbox({ profileId })).length;
    return total;
  }

  async function lastSuccessAt(): Promise<string | undefined> {
    const value = await store.getSyncMeta(keys.lastSuccessAt);
    return typeof value === 'string' ? value : undefined;
  }

  // ---- push ---------------------------------------------------------------

  function opOf(entry: OutboxEntry): PushOp {
    return { opId: entry.opId, profileKey: entry.profileId, entity: entry.entity, entityId: entry.entityId, payloadVersion: entry.payloadVersion, payload: entry.payload };
  }

  async function dueEntries(profileIds: readonly string[], dueAt: string | undefined): Promise<OutboxEntry[]> {
    const all: OutboxEntry[] = [];
    for (const profileId of profileIds) all.push(...(await store.listOutbox({ profileId, dueAt, limit: batchSize })));
    return all.sort(byAge).slice(0, batchSize);
  }

  async function backOff(entries: readonly OutboxEntry[], error: unknown): Promise<void> {
    const kind = isSyncTransportError(error) ? error.kind : 'server';
    if (!RETRYABLE.has(kind)) return; // unauthorized and deferred are not the entries' fault
    const now = clock().getTime();
    for (const entry of entries) {
      const at = new Date(now + backoffDelayMs(entry.attempts + 1, random, options.backoff)).toISOString();
      await store.bumpOutboxAttempt(entry.opId, at);
    }
  }

  /** A transport that throws something else than a `SyncTransportError` is treated as a server failure. */
  async function viaTransport<T>(call: () => Promise<T>): Promise<T> {
    try {
      return await call();
    } catch (error) {
      throw isSyncTransportError(error) ? error : new SyncTransportError('server', 'the sync transport failed', { cause: error });
    }
  }

  async function sendOps(ops: PushOp[]) {
    return viaTransport(() => transport.push({ clientSchemaVersion: SYNC_CLIENT_SCHEMA_VERSION, deviceId, ops }));
  }

  /** Uploads the existing data of profiles linked with `uploadExisting` (the server deduplicates it). */
  async function uploadLinkedProfiles(profileIds: readonly string[]): Promise<void> {
    const pending = stringList(await store.getSyncMeta(keys.pendingUploads)).filter((id) => profileIds.includes(id));
    for (const profileId of pending) {
      const snap = await store.snapshot([profileId]);
      const ops: PushOp[] = [
        ...snap.results.map((r) => ({ opId: uuid(), profileKey: profileId, entity: 'result' as const, entityId: r.id, payloadVersion: SYNC_PAYLOAD_VERSION, payload: r })),
        ...snap.achievements.map((a) => ({ opId: uuid(), profileKey: profileId, entity: 'achievement' as const, entityId: a.id, payloadVersion: SYNC_PAYLOAD_VERSION, payload: a })),
        ...snap.settings
          .filter((s) => s.scope.kind !== 'global')
          .map((s) => ({ opId: uuid(), profileKey: profileId, entity: 'setting' as const, entityId: s.id, payloadVersion: SYNC_PAYLOAD_VERSION, payload: settingPayload(s) })),
      ];
      for (let i = 0; i < ops.length; i += batchSize) await sendOps(ops.slice(i, i + batchSize));
      const rest = stringList(await store.getSyncMeta(keys.pendingUploads)).filter((id) => id !== profileId);
      await store.setSyncMeta(keys.pendingUploads, rest);
    }
  }

  async function pushOutbox(profileIds: readonly string[], ignoreBackoff: boolean): Promise<void> {
    for (let batch = 0; batch < MAX_PUSH_BATCHES_PER_RUN; batch += 1) {
      const entries = await dueEntries(profileIds, ignoreBackoff ? undefined : clock().toISOString());
      if (entries.length === 0) return;
      let response;
      try {
        response = await sendOps(entries.map(opOf));
      } catch (error) {
        await backOff(entries, error);
        throw error;
      }
      const sent = new Set(entries.map((e) => e.opId));
      const done = [...response.acked, ...response.rejected.map((r) => r.opId)].filter((opId) => sent.has(opId));
      await store.ackOutbox(done);
      if (done.length === 0) return; // nothing settled: do not spin
    }
  }

  // ---- pull ---------------------------------------------------------------

  async function pullAll(): Promise<void> {
    const sinceValue = await store.getSyncMeta(keys.pullSince);
    let since = typeof sinceValue === 'number' && Number.isFinite(sinceValue) && sinceValue >= 0 ? sinceValue : 0;
    let restarted = false;
    for (let page = 0; page < MAX_PULL_PAGES_PER_RUN; page += 1) {
      const response = await viaTransport(() => transport.pull(since, pullLimit));
      if (since > response.serverRevision && !restarted) {
        // The server's data was reset or restored: reconcile from the start (idempotent).
        since = 0;
        restarted = true;
        continue;
      }
      await applyPage(response.records);
      since = response.nextSince;
      await store.setSyncMeta(keys.pullSince, since);
      if (!response.hasMore) return;
    }
  }

  async function applyPage(records: readonly PullRecord[]): Promise<void> {
    if (records.some((r) => r.payloadVersion > SYNC_PAYLOAD_VERSION)) {
      // Data written by a newer app version: keep the checkpoint and wait for an update.
      throw new SyncTransportError('deferred', 'the server holds data of a newer payload version', { code: 'payload_newer' });
    }
    const own = new Set(await linked());
    const owners = await profileAccounts();
    const adopted: string[] = [];
    for (const record of records) {
      if (own.has(record.profileKey) || adopted.includes(record.profileKey)) continue;
      if (owners[record.profileKey] !== undefined && owners[record.profileKey] !== accountId) continue; // another account's profile
      if (!adopt || (await store.getProfile(record.profileKey))) continue; // an unlinked local profile stays out until linked
      adopted.push(record.profileKey);
    }
    if (adopted.length > 0) {
      await addLinks(adopted);
      for (const id of adopted) own.add(id);
    }

    const results: GameResult[] = [];
    const achievements: AchievementUnlock[] = [];
    const settings: RemoteSetting[] = [];
    for (const record of records) {
      if (!own.has(record.profileKey) || !isObject(record.payload)) continue;
      const payload = record.payload;
      if (record.entity === 'result' && payload.id === record.entityId && payload.profileId === record.profileKey && typeof payload.sessionId === 'string') {
        results.push(payload as unknown as GameResult);
      } else if (record.entity === 'achievement' && payload.profileId === record.profileKey && typeof payload.id === 'string' && typeof payload.unlockedAt === 'string') {
        achievements.push(payload as unknown as AchievementUnlock);
      } else if (record.entity === 'setting' && isObject(payload.scope) && payload.scope.profileId === record.profileKey && (payload.scope.kind === 'profile' || payload.scope.kind === 'game')) {
        settings.push({
          scope: payload.scope as unknown as RemoteSetting['scope'],
          key: String(payload.key),
          value: payload.value ?? null,
          updatedAt: String(payload.updatedAt),
          deleted: payload.deleted === true,
        });
      }
    }
    const changes: RemoteChanges = {
      profiles: adopted.map((id) => ({ id, name: remoteName })),
      results,
      achievements,
      settings,
    };
    if (adopted.length + results.length + achievements.length + settings.length > 0) await store.applyRemote(changes);
  }

  // ---- runs and status ----------------------------------------------------

  async function run(opts: SyncNowOptions): Promise<SyncStatus> {
    let pending = status.pending;
    let lastOk = status.lastSuccessAt;
    try {
      lastOk = await lastSuccessAt();
      if (options.isSignedIn && !options.isSignedIn()) {
        pending = await countPending(await linked());
        return emit({ state: 'paused-signed-out', pending, lastSuccessAt: lastOk });
      }
      emit({ ...status, state: 'syncing', lastSuccessAt: lastOk });
      let profiles = await linked();
      await uploadLinkedProfiles(profiles);
      await pushOutbox(profiles, opts.ignoreBackoff === true);
      await pullAll();
      profiles = await linked();
      const at = clock().toISOString();
      await store.setSyncMeta(keys.lastSuccessAt, at);
      pending = await countPending(profiles);
      return emit({ state: 'idle', pending, lastSuccessAt: at });
    } catch (error) {
      const kind: SyncErrorKind | 'storage' = isSyncTransportError(error) ? error.kind : 'storage';
      try {
        pending = await countPending(await linked());
      } catch {
        // keep the last known count
      }
      return emit({ state: STATE_OF[kind], pending, lastSuccessAt: lastOk, lastError: { kind, message: ERROR_MESSAGES[kind] } });
    }
  }

  return {
    accountId,

    syncNow(opts: SyncNowOptions = {}) {
      inflight ??= run(opts).finally(() => {
        inflight = undefined;
      });
      return inflight;
    },

    getStatus() {
      return status;
    },

    async refreshStatus() {
      try {
        const pending = await countPending(await linked());
        return emit({ ...status, pending, lastSuccessAt: await lastSuccessAt() });
      } catch {
        return status;
      }
    },

    async linkProfile(profileId, linkOptions = {}) {
      if (!(await store.getProfile(profileId))) return { ok: false, reason: 'no_profile' };
      const owner = (await profileAccounts())[profileId];
      if (owner !== undefined && owner !== accountId) return { ok: false, reason: 'linked_to_other_account' };
      await addLinks([profileId]);
      if (linkOptions.uploadExisting ?? true) {
        const uploads = stringList(await store.getSyncMeta(keys.pendingUploads));
        await store.setSyncMeta(keys.pendingUploads, [...new Set([...uploads, profileId])]);
      }
      // Pull everything again: records of this profile skipped while it was unlinked come back (idempotent).
      await store.setSyncMeta(keys.pullSince, 0);
      await this.refreshStatus();
      return { ok: true };
    },

    async unlinkProfile(profileId) {
      const map = await profileAccounts();
      if (map[profileId] === accountId) {
        delete map[profileId];
        await store.setSyncMeta(PROFILE_ACCOUNTS_KEY, map);
      }
      await store.setSyncMeta(keys.profiles, (await linked()).filter((id) => id !== profileId));
      await store.setSyncMeta(keys.pendingUploads, stringList(await store.getSyncMeta(keys.pendingUploads)).filter((id) => id !== profileId));
      await this.refreshStatus();
    },

    listLinkedProfiles() {
      return linked();
    },
  };
}

function settingPayload(setting: SettingRecord) {
  return { id: setting.id, scope: setting.scope, key: setting.key, value: setting.value, updatedAt: setting.updatedAt, deleted: false };
}
