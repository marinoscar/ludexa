/**
 * `@ludexa/cloud-sync/testing`: an in-memory sync server with the API's merge
 * rules (docs/sync.md), and transports to it that can fail, drop responses,
 * repeat and reorder requests. For tests of the client and of the app; the
 * shared scenarios in `test/fixtures/merge-scenarios.json` keep it honest
 * against the real API (`apps/api/test/sync.db.spec.ts` runs the same file).
 */
import { SyncTransportError, type SyncErrorKind } from '../errors.js';
import {
  SYNC_CLIENT_SCHEMA_VERSION,
  SYNC_PAYLOAD_VERSION,
  type PullRecord,
  type PullResponse,
  type PushOp,
  type PushRequest,
  type PushResponse,
  type RejectCode,
  type SyncTransport,
} from '../protocol.js';

interface Stored {
  revision: number;
  entity: PullRecord['entity'];
  profileKey: string;
  entityId: string;
  payload: Record<string, unknown>;
}

interface Account {
  revision: number;
  ledger: Set<string>;
  results: Map<string, Stored>;
  achievements: Map<string, Stored & { unlockedAt: string }>;
  settings: Map<string, Stored & { updatedAt: string }>;
}

export interface FakeSyncServerOptions {
  /** The protocol versions the server accepts. Default 1..1. */
  readonly schemaVersion?: number;
  readonly minClientSchemaVersion?: number;
}

export interface FakeSyncServer {
  push(userId: string, body: PushRequest): PushResponse;
  pull(userId: string, since: number, limit: number, clientSchemaVersion?: number): PullResponse;
  /** A transport acting as `userId`. */
  transport(userId: string, faults?: FakeTransportFaults): FakeTransport;
  /** How many records of each entity an account holds (to prove no duplicates). */
  counts(userId: string): { results: number; achievements: number; settings: number; operations: number };
  /** Forgets an account's data (a server reset or restore). */
  resetAccount(userId: string): void;
}

export interface FakeTransportFaults {
  /** Shuffle the ops of each push before applying them. */
  readonly shuffle?: () => number;
}

export interface FakeTransport extends SyncTransport {
  /** Requests made so far. */
  readonly calls: { push: number; pull: number };
  /** The next call fails `before` reaching the server, or `after` the server applied it (a lost response). */
  failNext(kind: SyncErrorKind, phase?: 'before' | 'after', status?: number): void;
  /** Every call fails `before` with this kind until cleared (`undefined`). */
  setDown(kind: SyncErrorKind | undefined, status?: number): void;
  /** Applies each push twice (a repeated request). */
  setRepeat(repeat: boolean): void;
  /** Holds the next push until `release()`: later requests overtake it (reordering). */
  holdNextPush(): { release(): void };
}

function canonical(value: unknown): string {
  return JSON.stringify(value, (_k, v: unknown) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : v,
  );
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

function check(op: PushOp): RejectCode | undefined {
  if (!['result', 'achievement', 'setting'].includes(op.entity)) return 'invalid_op';
  if (op.payloadVersion !== SYNC_PAYLOAD_VERSION) return 'unsupported_payload_version';
  if (new TextEncoder().encode(JSON.stringify(op.payload) ?? '').length > 16 * 1024) return 'payload_too_large';
  const p = op.payload;
  if (!isObject(p)) return 'invalid_payload';
  if (op.entity === 'setting') {
    const scope = p.scope;
    if (!isObject(scope) || scope.profileId !== op.profileKey || (scope.kind !== 'profile' && scope.kind !== 'game')) return 'invalid_payload';
    if (typeof p.key !== 'string' || typeof p.updatedAt !== 'string') return 'invalid_payload';
    return undefined;
  }
  if (p.id !== op.entityId || p.profileId !== op.profileKey || typeof p.gameId !== 'string') return 'invalid_payload';
  if (op.entity === 'achievement' && (typeof p.achievementId !== 'string' || typeof p.unlockedAt !== 'string')) return 'invalid_payload';
  return undefined;
}

export function createFakeSyncServer(options: FakeSyncServerOptions = {}): FakeSyncServer {
  const version = options.schemaVersion ?? SYNC_CLIENT_SCHEMA_VERSION;
  const minVersion = options.minClientSchemaVersion ?? 1;
  const accounts = new Map<string, Account>();
  const account = (userId: string): Account => {
    let a = accounts.get(userId);
    if (!a) {
      a = { revision: 0, ledger: new Set(), results: new Map(), achievements: new Map(), settings: new Map() };
      accounts.set(userId, a);
    }
    return a;
  };

  function assertVersion(v: number | undefined): void {
    if (v === undefined) return;
    if (v > version) throw new SyncTransportError('deferred', 'client newer', { status: 409, code: 'client_newer' });
    if (v < minVersion) throw new SyncTransportError('deferred', 'client too old', { status: 426, code: 'client_too_old' });
  }

  function apply(a: Account, op: PushOp): void {
    const p = op.payload as Record<string, unknown>;
    if (op.entity === 'result') {
      if (a.results.has(String(p.id))) return; // immutable: first copy wins
      a.results.set(String(p.id), { revision: ++a.revision, entity: 'result', profileKey: op.profileKey, entityId: String(p.id), payload: structuredClone(p) });
    } else if (op.entity === 'achievement') {
      const key = `${op.profileKey}:${String(p.gameId)}:${String(p.achievementId)}`;
      const existing = a.achievements.get(key);
      const at = String(p.unlockedAt);
      if (!existing || Date.parse(at) < Date.parse(existing.unlockedAt)) {
        a.achievements.set(key, { revision: ++a.revision, entity: 'achievement', profileKey: op.profileKey, entityId: String(p.id), payload: structuredClone(p), unlockedAt: at });
      }
    } else {
      const scope = p.scope as { kind: string; gameId?: string };
      const key = `${op.profileKey}:${scope.kind === 'profile' ? 'profile' : `game:${scope.gameId}`}:${String(p.key)}`;
      const existing = a.settings.get(key);
      const at = String(p.updatedAt);
      if (!existing || Date.parse(at) > Date.parse(existing.updatedAt)) {
        const deleted = p.deleted === true;
        const payload = { scope: p.scope, key: p.key, value: deleted ? null : (p.value ?? null), updatedAt: new Date(at).toISOString(), deleted };
        a.settings.set(key, { revision: ++a.revision, entity: 'setting', profileKey: op.profileKey, entityId: existing?.entityId ?? key, payload, updatedAt: at });
      }
    }
  }

  const server: FakeSyncServer = {
    push(userId, body) {
      assertVersion(body.clientSchemaVersion);
      if (body.ops.length > 200) throw new SyncTransportError('invalid', 'too many ops', { status: 400 });
      const a = account(userId);
      const acked: string[] = [];
      const rejected: PushResponse['rejected'] = [];
      const seen = new Set<string>();
      for (const op of body.ops) {
        if (seen.has(op.opId)) continue;
        seen.add(op.opId);
        const code = check(op);
        if (code) {
          rejected.push({ opId: op.opId, code });
          continue;
        }
        if (!a.ledger.has(op.opId)) {
          apply(a, op);
          a.ledger.add(op.opId);
        }
        acked.push(op.opId);
      }
      return { acked, rejected, serverRevision: a.revision };
    },

    pull(userId, since, limit, clientSchemaVersion) {
      assertVersion(clientSchemaVersion);
      const a = account(userId);
      const all = [...a.results.values(), ...a.achievements.values(), ...a.settings.values()]
        .filter((r) => r.revision > since)
        .sort((x, y) => x.revision - y.revision);
      const page = all.slice(0, limit);
      const records: PullRecord[] = page.map((r) => ({
        revision: r.revision,
        entity: r.entity,
        profileKey: r.profileKey,
        entityId: r.entityId,
        payloadVersion: SYNC_PAYLOAD_VERSION,
        payload: structuredClone(r.payload),
      }));
      return { records, nextSince: page.length > 0 ? page[page.length - 1].revision : since, hasMore: all.length > limit, serverRevision: a.revision };
    },

    transport(userId, faults = {}) {
      let next: { kind: SyncErrorKind; phase: 'before' | 'after'; status?: number } | undefined;
      let down: { kind: SyncErrorKind; status?: number } | undefined;
      let repeat = false;
      let hold: Promise<void> | undefined;
      const calls = { push: 0, pull: 0 };
      const fail = (kind: SyncErrorKind, status?: number) => new SyncTransportError(kind, `fake ${kind}`, { status });

      async function call<T>(fn: () => T): Promise<T> {
        await Promise.resolve();
        if (down) throw fail(down.kind, down.status);
        const once = next;
        next = undefined;
        if (once?.phase === 'before') throw fail(once.kind, once.status);
        const result = fn();
        if (once?.phase === 'after') throw fail(once.kind, once.status);
        return structuredClone(result);
      }

      return {
        calls,
        async push(body) {
          calls.push += 1;
          const waitFor = hold;
          hold = undefined;
          if (waitFor) await waitFor;
          return call(() => {
            const ops = faults.shuffle ? [...body.ops].sort(() => (faults.shuffle as () => number)() - 0.5) : body.ops;
            const response = server.push(userId, { ...body, ops });
            if (repeat) server.push(userId, { ...body, ops });
            // The response lists acks in the request's order, whatever order they were applied in.
            const acked = body.ops.map((op) => op.opId).filter((id) => response.acked.includes(id));
            return { ...response, acked };
          });
        },
        async pull(since, limit) {
          calls.pull += 1;
          return call(() => server.pull(userId, since, limit, SYNC_CLIENT_SCHEMA_VERSION));
        },
        failNext(kind, phase = 'before', status) {
          next = { kind, phase, status };
        },
        setDown(kind, status) {
          down = kind === undefined ? undefined : { kind, status };
        },
        setRepeat(value) {
          repeat = value;
        },
        holdNextPush() {
          let release!: () => void;
          hold = new Promise<void>((resolve) => {
            release = resolve;
          });
          return { release: () => release() };
        },
      };
    },

    counts(userId) {
      const a = account(userId);
      return { results: a.results.size, achievements: a.achievements.size, settings: a.settings.size, operations: a.ledger.size };
    },

    resetAccount(userId) {
      accounts.delete(userId);
    },
  };
  return server;
}

export { canonical as canonicalJson };
