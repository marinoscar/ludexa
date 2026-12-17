/**
 * The store's semantics, written once over the backend seam so the Dexie
 * and memory stores behave identically by construction.
 */
import type {
  AchievementUnlock,
  ApplyRemoteSummary,
  CorruptSessionInfo,
  GameResult,
  GameSession,
  GetSessionOptions,
  ImportMode,
  ImportSummary,
  LocalStore,
  NewAchievementUnlock,
  NewProfile,
  NewResult,
  NewSession,
  OutboxEntity,
  OutboxEntry,
  OutboxQuery,
  Profile,
  ProfilePatch,
  RecordResultOutcome,
  RemoteChanges,
  SessionFilter,
  SessionList,
  SessionUpdate,
  SettingRecord,
  SettingScope,
  SnapshotSession,
  StateValidator,
  StoreOptions,
  StoreSnapshot,
  UnlockOutcome,
  WriteOptions,
} from '../contract.js';
import { ConflictError, StorageError, toStorageError } from '../errors.js';
import { ALL_TABLES, type Backend, type StoredSession, type StoredSetting, type TableName, type Tx } from './backend.js';
import { storedSessionSchema } from './schemas.js';

/** The name given to the profile created silently on first launch. */
export const DEFAULT_PROFILE_NAME = 'Player 1';

/** Version of every outbox payload shape written by this package. */
export const OUTBOX_PAYLOAD_VERSION = 1;

const PROFILE_DATA_TABLES: readonly TableName[] = ['sessions', 'results', 'achievements', 'settings', 'outbox'];

type Decoded = { ok: true; session: GameSession } | { ok: false; info: CorruptSessionInfo };

function uuid(): string {
  return crypto.randomUUID();
}

/** Round-trips a value through JSON: the stored copy is JSON, and the caller's object is never shared. */
function toJson(value: unknown, what: string): unknown {
  let text: string | undefined;
  try {
    text = JSON.stringify(value);
  } catch (error) {
    throw new TypeError(`${what} must be a JSON value`, { cause: error });
  }
  if (text === undefined) throw new TypeError(`${what} must be a JSON value`);
  return JSON.parse(text);
}

function stateToJson(state: unknown): string {
  return JSON.stringify(toJson(state, 'Session state'));
}

function requireText(value: unknown, what: string): string {
  if (typeof value !== 'string' || value.trim() === '') throw new TypeError(`${what} must be a non-empty string`);
  return value;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

export function scopeKey(scope: SettingScope): string {
  switch (scope.kind) {
    case 'global':
      return 'global';
    case 'profile':
      return `profile:${requireText(scope.profileId, 'profileId')}`;
    case 'game':
      return `game:${requireText(scope.profileId, 'profileId')}:${requireText(scope.gameId, 'gameId')}`;
    default:
      throw new TypeError('Unknown setting scope');
  }
}

function scopeOf(setting: StoredSetting): SettingScope {
  if (setting.kind === 'game') return { kind: 'game', profileId: setting.profileId ?? '', gameId: setting.gameId ?? '' };
  if (setting.kind === 'profile') return { kind: 'profile', profileId: setting.profileId ?? '' };
  return { kind: 'global' };
}

function toSettingRecord(setting: StoredSetting): SettingRecord {
  return { id: setting.id, scope: scopeOf(setting), key: setting.key, value: setting.value, updatedAt: setting.updatedAt };
}

function decodeShape(raw: unknown): { ok: true; stored: StoredSession; state: unknown } | { ok: false; info: CorruptSessionInfo; stored?: StoredSession } {
  const id = isRecord(raw) && typeof raw.id === 'string' ? raw.id : '(unknown)';
  const gameId = isRecord(raw) && typeof raw.gameId === 'string' ? raw.gameId : undefined;
  const parsed = storedSessionSchema.safeParse(raw);
  if (!parsed.success) return { ok: false, info: { id, gameId, reason: 'record_shape' } };
  const stored = parsed.data as StoredSession;
  try {
    return { ok: true, stored, state: JSON.parse(stored.stateJson) };
  } catch {
    return { ok: false, info: { id, gameId, reason: 'state_unreadable' }, stored };
  }
}

function decodeSession(raw: unknown, validate?: StateValidator): Decoded {
  const shape = decodeShape(raw);
  if (!shape.ok) return shape;
  const { stored, state } = shape;
  if (validate) {
    let valid = false;
    try {
      valid = validate(state) === true;
    } catch {
      valid = false;
    }
    if (!valid) return { ok: false, info: { id: stored.id, gameId: stored.gameId, reason: 'state_invalid' } };
  }
  const { stateJson: _stateJson, ...rest } = stored;
  return { ok: true, session: { ...rest, state } };
}

function corruptError(info: CorruptSessionInfo): StorageError {
  return new StorageError('corrupt_record', `Saved game ${info.id} could not be read (${info.reason}). It has been kept, not deleted.`, {
    recordId: info.id,
    reason: info.reason,
  });
}

function notFound(what: string, id: string): StorageError {
  return new StorageError('not_found', `${what} ${id} was not found.`, { recordId: id });
}

function byNewest<T>(field: (item: T) => string) {
  return (a: T, b: T) => (field(a) < field(b) ? 1 : field(a) > field(b) ? -1 : 0);
}

function omitUndefined<T extends object>(value: T): T {
  return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as T;
}

export function createLocalStore(backend: Backend, options: StoreOptions = {}): LocalStore {
  const clock = options.now ?? (() => new Date());
  const now = () => clock().toISOString();
  const outboxOn = (write?: WriteOptions) => write?.outbox ?? options.outbox ?? true;
  let pendingDefault: Promise<Profile> | undefined;

  async function run<R>(mode: 'r' | 'rw', tables: readonly TableName[], fn: (tx: Tx) => Promise<R>): Promise<R> {
    try {
      return await backend.transaction(mode, tables, fn);
    } catch (error) {
      throw toStorageError(error);
    }
  }

  async function requireProfile(tx: Tx, profileId: string): Promise<Profile> {
    const profile = await tx.get('profiles', requireText(profileId, 'profileId'));
    if (!profile) throw notFound('Profile', profileId);
    return profile;
  }

  // Outbox entries are drained oldest first. Two writes in the same millisecond
  // would otherwise tie and sort by their random opId, so this store's entries
  // get strictly increasing timestamps.
  let lastOutboxMs = 0;
  function outboxStamp(): string {
    const ms = Math.max(clock().getTime(), lastOutboxMs + 1);
    lastOutboxMs = ms;
    return new Date(ms).toISOString();
  }

  async function enqueue(tx: Tx, profileId: string, entity: OutboxEntity, entityId: string, payload: unknown): Promise<void> {
    const entry: OutboxEntry = {
      opId: uuid(),
      profileId,
      entity,
      entityId,
      payloadVersion: OUTBOX_PAYLOAD_VERSION,
      payload,
      createdAt: outboxStamp(),
      attempts: 0,
    };
    await tx.put('outbox', entry);
  }

  async function deleteProfileData(tx: Tx, profileId: string): Promise<void> {
    for (const table of PROFILE_DATA_TABLES) {
      const rows = await tx.where(table, 'profileId', profileId);
      const key = table === 'outbox' ? 'opId' : 'id';
      for (const row of rows) if (isRecord(row) && typeof row[key] === 'string') await tx.delete(table, row[key] as string);
    }
  }

  /** Keeps exactly one default profile when any profile exists. */
  async function normaliseDefault(tx: Tx, preferredId?: string): Promise<void> {
    const profiles = (await tx.all('profiles')) as Profile[];
    if (profiles.length === 0) return;
    const defaults = profiles.filter((p) => p.isDefault);
    if (defaults.length === 1) return;
    const keep =
      (preferredId && profiles.find((p) => p.id === preferredId)) ||
      defaults[0] ||
      [...profiles].sort((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0))[0];
    for (const profile of profiles) {
      const isDefault = profile.id === keep.id;
      if (profile.isDefault !== isDefault) await tx.put('profiles', { ...profile, isDefault });
    }
  }

  async function findSetting(tx: Tx, key: string, settingKey: string): Promise<StoredSetting | undefined> {
    const rows = (await tx.where('settings', '[scopeKey+key]', [key, settingKey])) as StoredSetting[];
    return rows[0];
  }

  function settingPayload(setting: StoredSetting, deleted = false) {
    return { id: setting.id, scope: scopeOf(setting), key: setting.key, value: deleted ? null : setting.value, updatedAt: setting.updatedAt, deleted };
  }

  const store: LocalStore = {
    ensureDefaultProfile() {
      pendingDefault ??= run('rw', ['profiles'], async (tx) => {
        const profiles = (await tx.all('profiles')) as Profile[];
        const existing = profiles.find((p) => p.isDefault);
        if (existing) return existing;
        if (profiles.length > 0) {
          await normaliseDefault(tx);
          return (await tx.all('profiles') as Profile[]).find((p) => p.isDefault) as Profile;
        }
        const at = now();
        const profile: Profile = { id: uuid(), name: DEFAULT_PROFILE_NAME, createdAt: at, updatedAt: at, isDefault: true };
        await tx.put('profiles', profile);
        return profile;
      }).finally(() => {
        pendingDefault = undefined;
      });
      return pendingDefault;
    },

    createProfile(input: NewProfile) {
      const name = requireText(input.name, 'Profile name').trim();
      return run('rw', ['profiles'], async (tx) => {
        const id = input.id ?? uuid();
        if (await tx.get('profiles', id)) throw new StorageError('conflict', `Profile ${id} already exists.`, { recordId: id });
        const profiles = (await tx.all('profiles')) as Profile[];
        const at = now();
        const profile: Profile = omitUndefined({
          id,
          name,
          avatar: input.avatar,
          createdAt: at,
          updatedAt: at,
          isDefault: !profiles.some((p) => p.isDefault),
        });
        await tx.put('profiles', profile);
        return profile;
      });
    },

    getProfile(id) {
      return run('r', ['profiles'], (tx) => tx.get('profiles', id));
    },

    async listProfiles() {
      const profiles = (await run('r', ['profiles'], (tx) => tx.all('profiles'))) as Profile[];
      return profiles.sort((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : a.id < b.id ? -1 : 1));
    },

    updateProfile(id, patch: ProfilePatch) {
      return run('rw', ['profiles'], async (tx) => {
        const profile = await requireProfile(tx, id);
        const next: Profile = omitUndefined({
          ...profile,
          name: patch.name === undefined ? profile.name : requireText(patch.name, 'Profile name').trim(),
          avatar: patch.avatar === null ? undefined : (patch.avatar ?? profile.avatar),
          updatedAt: now(),
        });
        await tx.put('profiles', next);
        return next;
      });
    },

    setDefaultProfile(id) {
      return run('rw', ['profiles'], async (tx) => {
        const target = await requireProfile(tx, id);
        for (const profile of (await tx.all('profiles')) as Profile[]) {
          const isDefault = profile.id === target.id;
          if (profile.isDefault !== isDefault) await tx.put('profiles', { ...profile, isDefault });
        }
        return { ...target, isDefault: true };
      });
    },

    deleteProfile(id) {
      return run('rw', ['profiles', ...PROFILE_DATA_TABLES], async (tx) => {
        await requireProfile(tx, id);
        await deleteProfileData(tx, id);
        await tx.delete('profiles', id);
        await normaliseDefault(tx);
      });
    },

    createSession(input: NewSession) {
      const stateJson = stateToJson(input.state);
      requireText(input.gameId, 'gameId');
      return run('rw', ['profiles', 'sessions'], async (tx) => {
        await requireProfile(tx, input.profileId);
        const id = input.id ?? uuid();
        if (await tx.getRaw('sessions', id)) throw new StorageError('conflict', `Session ${id} already exists.`, { recordId: id });
        const at = now();
        const stored: StoredSession = {
          id,
          profileId: input.profileId,
          gameId: input.gameId,
          saveSchemaVersion: input.saveSchemaVersion,
          mode: input.mode,
          seed: input.seed,
          stateJson,
          revision: 1,
          status: 'active',
          createdAt: at,
          updatedAt: at,
        };
        await tx.put('sessions', stored);
        const { stateJson: _s, ...rest } = stored;
        return { ...rest, state: JSON.parse(stateJson) };
      });
    },

    getSession(profileId, id, opts?: GetSessionOptions) {
      return run('r', ['sessions'], async (tx) => {
        const raw = await tx.getRaw('sessions', id);
        if (!isRecord(raw) || raw.profileId !== profileId) return undefined;
        const decoded = decodeSession(raw, opts?.validate);
        if (!decoded.ok) throw corruptError(decoded.info);
        return decoded.session;
      });
    },

    saveSession(profileId, id, update: SessionUpdate) {
      const stateJson = stateToJson(update.state);
      if ((update.status as string | undefined) === 'corrupt') throw new TypeError('Use quarantineSession to mark a session corrupt');
      if (update.saveSchemaVersion !== undefined && (!Number.isInteger(update.saveSchemaVersion) || update.saveSchemaVersion < 0)) {
        throw new TypeError('saveSchemaVersion must be a non-negative integer');
      }
      return run('rw', ['sessions'], async (tx) => {
        const raw = await tx.getRaw('sessions', id);
        if (!isRecord(raw) || raw.profileId !== profileId) throw notFound('Session', id);
        const shape = decodeShape(raw);
        if (!shape.ok) throw corruptError(shape.info);
        const current = shape.stored;
        if (update.expectedRevision !== undefined && update.expectedRevision !== current.revision) {
          throw new ConflictError(id, update.expectedRevision, current.revision);
        }
        if (current.status !== 'active') {
          throw new StorageError('conflict', `Session ${id} is ${current.status} and can no longer be saved.`, {
            recordId: id,
            reason: 'session_closed',
          });
        }
        const next: StoredSession = {
          ...current,
          stateJson,
          saveSchemaVersion: update.saveSchemaVersion ?? current.saveSchemaVersion,
          status: update.status ?? current.status,
          revision: current.revision + 1,
          updatedAt: now(),
        };
        await tx.put('sessions', next);
        const { stateJson: _s, ...rest } = next;
        return { ...rest, state: JSON.parse(stateJson) };
      });
    },

    listSessions(profileId, filter: SessionFilter = {}) {
      return run('r', ['sessions'], async (tx) => {
        const rows = filter.status
          ? await tx.where('sessions', '[profileId+status]', [profileId, filter.status])
          : await tx.where('sessions', 'profileId', profileId);
        const sessions: GameSession[] = [];
        const corrupt: CorruptSessionInfo[] = [];
        for (const raw of rows) {
          if (!isRecord(raw) || raw.profileId !== profileId) continue;
          if (filter.gameId !== undefined && raw.gameId !== filter.gameId) continue;
          const decoded = decodeSession(raw, filter.validate);
          if (decoded.ok) sessions.push(decoded.session);
          else corrupt.push(decoded.info);
        }
        sessions.sort(byNewest((s) => s.updatedAt));
        return { sessions, corrupt } satisfies SessionList;
      });
    },

    listActiveSessions(profileId, gameId) {
      return store.listSessions(profileId, { status: 'active', gameId });
    },

    quarantineSession(profileId, id, reason) {
      return run('rw', ['sessions'], async (tx) => {
        const raw = await tx.getRaw('sessions', id);
        if (!isRecord(raw) || raw.profileId !== profileId) throw notFound('Session', id);
        // Only the status changes: the stored state stays exactly as it was.
        await tx.put('sessions', { ...raw, status: 'corrupt', quarantineReason: String(reason), updatedAt: now() } as unknown as StoredSession);
      });
    },

    recordResult(input: NewResult, write?: WriteOptions): Promise<RecordResultOutcome> {
      requireText(input.sessionId, 'sessionId');
      requireText(input.gameId, 'gameId');
      if (!['won', 'lost', 'abandoned'].includes(input.outcome)) throw new TypeError('Unknown outcome');
      const data = toJson(input.data ?? null, 'Result data');
      return run('rw', ['profiles', 'sessions', 'results', 'outbox'], async (tx) => {
        await requireProfile(tx, input.profileId);
        const sameProfile = (existing: GameResult) => {
          if (existing.profileId !== input.profileId) {
            throw new StorageError('conflict', `Result ${existing.id} belongs to another profile.`, { recordId: existing.id });
          }
          return { result: existing, created: false };
        };
        if (input.id) {
          const existing = await tx.get('results', input.id);
          if (existing) return sameProfile(existing);
        }
        const [forSession] = (await tx.where('results', 'sessionId', input.sessionId)) as GameResult[];
        if (forSession) return sameProfile(forSession);

        const rawSession = await tx.getRaw('sessions', input.sessionId);
        if (isRecord(rawSession) && rawSession.profileId !== input.profileId) throw notFound('Session', input.sessionId);
        const shape = rawSession ? decodeShape(rawSession) : undefined;
        if (shape?.ok && shape.stored.status === 'active') {
          await tx.put('sessions', {
            ...shape.stored,
            status: input.outcome === 'abandoned' ? 'abandoned' : 'finished',
            updatedAt: now(),
          });
        }

        const result: GameResult = omitUndefined({
          id: input.id ?? uuid(),
          profileId: input.profileId,
          gameId: input.gameId,
          sessionId: input.sessionId,
          mode: input.mode,
          seed: input.seed,
          outcome: input.outcome,
          score: input.score,
          moves: input.moves,
          activeTimeMs: input.activeTimeMs,
          data,
          finishedAt: input.finishedAt ?? now(),
        });
        await tx.put('results', result);
        if (outboxOn(write)) await enqueue(tx, result.profileId, 'result', result.id, result);
        return { result, created: true };
      });
    },

    getResult(profileId, id) {
      return run('r', ['results'], async (tx) => {
        const result = await tx.get('results', id);
        return result && result.profileId === profileId ? result : undefined;
      });
    },

    getResultForSession(profileId, sessionId) {
      return run('r', ['results'], async (tx) => {
        const [result] = (await tx.where('results', 'sessionId', sessionId)) as GameResult[];
        return result && result.profileId === profileId ? result : undefined;
      });
    },

    listResults(profileId, filter = {}) {
      return run('r', ['results'], async (tx) => {
        const rows = (await tx.where('results', 'profileId', profileId)) as GameResult[];
        return rows
          .filter((r) => r.profileId === profileId && (filter.gameId === undefined || r.gameId === filter.gameId))
          .sort(byNewest((r) => r.finishedAt));
      });
    },

    unlockAchievement(input: NewAchievementUnlock, write?: WriteOptions): Promise<UnlockOutcome> {
      requireText(input.gameId, 'gameId');
      requireText(input.achievementId, 'achievementId');
      return run('rw', ['profiles', 'achievements', 'outbox'], async (tx) => {
        await requireProfile(tx, input.profileId);
        const [existing] = (await tx.where('achievements', '[profileId+gameId+achievementId]', [
          input.profileId,
          input.gameId,
          input.achievementId,
        ])) as AchievementUnlock[];
        if (existing) return { unlock: existing, created: false };
        const id = input.id ?? uuid();
        const byId = await tx.get('achievements', id);
        if (byId) throw new StorageError('conflict', `Achievement unlock ${id} already exists.`, { recordId: id });
        const unlock: AchievementUnlock = {
          id,
          profileId: input.profileId,
          gameId: input.gameId,
          achievementId: input.achievementId,
          unlockedAt: input.unlockedAt ?? now(),
        };
        await tx.put('achievements', unlock);
        if (outboxOn(write)) await enqueue(tx, unlock.profileId, 'achievement', unlock.id, unlock);
        return { unlock, created: true };
      });
    },

    listAchievements(profileId, gameId) {
      return run('r', ['achievements'], async (tx) => {
        const rows = (await tx.where('achievements', 'profileId', profileId)) as AchievementUnlock[];
        return rows
          .filter((a) => a.profileId === profileId && (gameId === undefined || a.gameId === gameId))
          .sort((a, b) => (a.unlockedAt < b.unlockedAt ? -1 : a.unlockedAt > b.unlockedAt ? 1 : 0));
      });
    },

    async getSetting<T>(scope: SettingScope, key: string) {
      const sk = scopeKey(scope);
      const found = await run('r', ['settings'], (tx) => findSetting(tx, sk, key));
      return found?.value as T | undefined;
    },

    setSetting(scope, key, value, write?: WriteOptions) {
      const sk = scopeKey(scope);
      requireText(key, 'Setting key');
      const json = toJson(value, 'Setting value');
      return run('rw', ['profiles', 'settings', 'outbox'], async (tx) => {
        if (scope.kind !== 'global') await requireProfile(tx, scope.profileId);
        const existing = await findSetting(tx, sk, key);
        const setting: StoredSetting = omitUndefined({
          id: existing?.id ?? uuid(),
          scopeKey: sk,
          kind: scope.kind,
          profileId: scope.kind === 'global' ? undefined : scope.profileId,
          gameId: scope.kind === 'game' ? scope.gameId : undefined,
          key,
          value: json,
          updatedAt: now(),
        });
        await tx.put('settings', setting);
        if (setting.profileId && outboxOn(write)) await enqueue(tx, setting.profileId, 'setting', setting.id, settingPayload(setting));
        return toSettingRecord(setting);
      });
    },

    deleteSetting(scope, key, write?: WriteOptions) {
      const sk = scopeKey(scope);
      return run('rw', ['settings', 'outbox'], async (tx) => {
        const existing = await findSetting(tx, sk, key);
        if (!existing) return;
        await tx.delete('settings', existing.id);
        if (existing.profileId && outboxOn(write)) {
          await enqueue(tx, existing.profileId, 'setting', existing.id, settingPayload({ ...existing, updatedAt: now() }, true));
        }
      });
    },

    listSettings(scope) {
      const sk = scopeKey(scope);
      return run('r', ['settings'], async (tx) => {
        const rows = (await tx.where('settings', 'scopeKey', sk)) as StoredSetting[];
        return rows.filter((s) => s.scopeKey === sk).map(toSettingRecord).sort((a, b) => (a.key < b.key ? -1 : 1));
      });
    },

    listOutbox(query: OutboxQuery = {}) {
      return run('r', ['outbox'], async (tx) => {
        const rows = (query.profileId ? await tx.where('outbox', 'profileId', query.profileId) : await tx.all('outbox')) as OutboxEntry[];
        const due = rows.filter((e) => !query.dueAt || !e.nextAttemptAt || e.nextAttemptAt <= query.dueAt);
        due.sort((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : a.opId < b.opId ? -1 : 1));
        return query.limit === undefined ? due : due.slice(0, query.limit);
      });
    },

    ackOutbox(opIds) {
      return run('rw', ['outbox'], async (tx) => {
        let removed = 0;
        for (const opId of new Set(opIds)) {
          if (await tx.get('outbox', opId)) {
            await tx.delete('outbox', opId);
            removed += 1;
          }
        }
        return removed;
      });
    },

    bumpOutboxAttempt(opId, nextAttemptAt) {
      return run('rw', ['outbox'], async (tx) => {
        const entry = await tx.get('outbox', opId);
        if (!entry) return undefined;
        const next: OutboxEntry = omitUndefined({ ...entry, attempts: entry.attempts + 1, nextAttemptAt });
        await tx.put('outbox', next);
        return next;
      });
    },

    async getSyncMeta(key) {
      const meta = await run('r', ['syncMeta'], (tx) => tx.get('syncMeta', key));
      return meta?.value;
    },

    setSyncMeta(key, value) {
      const json = toJson(value, 'Sync metadata');
      return run('rw', ['syncMeta'], (tx) => tx.put('syncMeta', { key: requireText(key, 'Sync metadata key'), value: json }));
    },

    snapshot(profileIds) {
      return run('r', ALL_TABLES, async (tx) => {
        const all = (await tx.all('profiles')) as Profile[];
        const wanted = profileIds ? new Set(profileIds) : undefined;
        const profiles = all.filter((p) => !wanted || wanted.has(p.id)).sort((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0));
        const sessions: SnapshotSession[] = [];
        const results: GameResult[] = [];
        const achievements: AchievementUnlock[] = [];
        const settings: SettingRecord[] = [];
        if (!wanted) {
          for (const s of (await tx.where('settings', 'scopeKey', 'global')) as StoredSetting[]) settings.push(toSettingRecord(s));
        }
        for (const profile of profiles) {
          for (const raw of await tx.where('sessions', 'profileId', profile.id)) {
            const shape = decodeShape(raw);
            if (shape.ok) {
              const { stateJson: _s, ...rest } = shape.stored;
              sessions.push({ ...rest, state: shape.state });
            } else if (shape.stored) {
              // Unreadable state: carry the stored text so the export loses nothing.
              const { stateJson, ...rest } = shape.stored;
              sessions.push({ ...rest, rawState: stateJson });
            }
          }
          results.push(...((await tx.where('results', 'profileId', profile.id)) as GameResult[]));
          achievements.push(...((await tx.where('achievements', 'profileId', profile.id)) as AchievementUnlock[]));
          for (const s of (await tx.where('settings', 'profileId', profile.id)) as StoredSetting[]) settings.push(toSettingRecord(s));
        }
        const byId = (a: { id: string }, b: { id: string }) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
        return {
          profiles,
          sessions: sessions.sort(byId),
          results: results.sort(byId),
          achievements: achievements.sort(byId),
          settings: settings.sort(byId),
        };
      });
    },

    applySnapshot(data: StoreSnapshot, mode: ImportMode, write?: WriteOptions): Promise<ImportSummary> {
      const enqueueOn = outboxOn(write);
      return run('rw', ALL_TABLES, async (tx) => {
        const counts = { profiles: 0, sessions: 0, results: 0, achievements: 0, settings: 0, skipped: 0 };
        const before = ((await tx.all('profiles')) as Profile[]).find((p) => p.isDefault)?.id;

        for (const profile of data.profiles) {
          const existing = await tx.get('profiles', profile.id);
          if (mode === 'replace') await deleteProfileData(tx, profile.id);
          if (mode === 'merge' && existing && existing.updatedAt >= profile.updatedAt) {
            counts.skipped += 1;
            continue;
          }
          await tx.put('profiles', omitUndefined({ ...profile, isDefault: existing ? existing.isDefault || profile.isDefault : profile.isDefault }));
          counts.profiles += 1;
        }

        for (const session of data.sessions) {
          const existing = await tx.getRaw('sessions', session.id);
          if (isRecord(existing)) {
            const sameOwner = existing.profileId === session.profileId;
            const newer = typeof existing.revision !== 'number' ? false : session.revision > existing.revision;
            if (!sameOwner || !newer) {
              counts.skipped += 1;
              continue;
            }
          }
          const { state, rawState, ...rest } = session;
          await tx.put('sessions', omitUndefined({ ...rest, stateJson: rawState ?? stateToJson(state) }) as StoredSession);
          counts.sessions += 1;
        }

        for (const result of data.results) {
          const byId = await tx.get('results', result.id);
          const bySession = await tx.where('results', 'sessionId', result.sessionId);
          if (byId || bySession.length > 0) {
            counts.skipped += 1;
            continue;
          }
          await tx.put('results', result);
          if (enqueueOn) await enqueue(tx, result.profileId, 'result', result.id, result);
          counts.results += 1;
        }

        for (const unlock of data.achievements) {
          const byId = await tx.get('achievements', unlock.id);
          const byKey = await tx.where('achievements', '[profileId+gameId+achievementId]', [unlock.profileId, unlock.gameId, unlock.achievementId]);
          if (byId || byKey.length > 0) {
            counts.skipped += 1;
            continue;
          }
          await tx.put('achievements', unlock);
          if (enqueueOn) await enqueue(tx, unlock.profileId, 'achievement', unlock.id, unlock);
          counts.achievements += 1;
        }

        for (const record of data.settings) {
          const sk = scopeKey(record.scope);
          const existing = await findSetting(tx, sk, record.key);
          if (existing && existing.updatedAt >= record.updatedAt) {
            counts.skipped += 1;
            continue;
          }
          const setting: StoredSetting = omitUndefined({
            id: existing?.id ?? record.id,
            scopeKey: sk,
            kind: record.scope.kind,
            profileId: record.scope.kind === 'global' ? undefined : record.scope.profileId,
            gameId: record.scope.kind === 'game' ? record.scope.gameId : undefined,
            key: record.key,
            value: record.value,
            updatedAt: record.updatedAt,
          });
          if (!existing && (await tx.get('settings', setting.id))) {
            counts.skipped += 1;
            continue;
          }
          await tx.put('settings', setting);
          if (setting.profileId && enqueueOn) await enqueue(tx, setting.profileId, 'setting', setting.id, settingPayload(setting));
          counts.settings += 1;
        }

        await normaliseDefault(tx, before);
        return counts;
      });
    },

    applyRemote(changes: RemoteChanges): Promise<ApplyRemoteSummary> {
      return run('rw', ['profiles', 'results', 'achievements', 'settings', 'outbox'], async (tx) => {
        const counts = { profiles: 0, results: 0, achievements: 0, settings: 0, skipped: 0 };
        for (const remote of changes.profiles ?? []) {
          if (await tx.get('profiles', remote.id)) continue;
          const profiles = (await tx.all('profiles')) as Profile[];
          const at = now();
          await tx.put('profiles', {
            id: requireText(remote.id, 'Profile id'),
            name: requireText(remote.name, 'Profile name').trim(),
            createdAt: at,
            updatedAt: at,
            isDefault: !profiles.some((p) => p.isDefault),
          });
          counts.profiles += 1;
        }
        const hasProfile = async (id: string) => (await tx.get('profiles', id)) !== undefined;

        for (const result of changes.results ?? []) {
          const byId = await tx.get('results', result.id);
          const bySession = await tx.where('results', 'sessionId', result.sessionId);
          if (byId || bySession.length > 0 || !(await hasProfile(result.profileId))) {
            counts.skipped += 1;
            continue;
          }
          await tx.put('results', omitUndefined({ ...result, data: toJson(result.data ?? null, 'Result data') }));
          counts.results += 1;
        }

        for (const unlock of changes.achievements ?? []) {
          if (!(await hasProfile(unlock.profileId))) {
            counts.skipped += 1;
            continue;
          }
          const [existing] = (await tx.where('achievements', '[profileId+gameId+achievementId]', [
            unlock.profileId,
            unlock.gameId,
            unlock.achievementId,
          ])) as AchievementUnlock[];
          if (existing) {
            if (unlock.unlockedAt < existing.unlockedAt) {
              await tx.put('achievements', { ...existing, unlockedAt: unlock.unlockedAt });
              counts.achievements += 1;
            } else counts.skipped += 1;
            continue;
          }
          if (await tx.get('achievements', unlock.id)) {
            counts.skipped += 1;
            continue;
          }
          await tx.put('achievements', { id: unlock.id, profileId: unlock.profileId, gameId: unlock.gameId, achievementId: unlock.achievementId, unlockedAt: unlock.unlockedAt });
          counts.achievements += 1;
        }

        for (const remote of changes.settings ?? []) {
          if ((remote.scope.kind as string) === 'global' || !(await hasProfile(remote.scope.profileId))) {
            counts.skipped += 1;
            continue;
          }
          const sk = scopeKey(remote.scope);
          const existing = await findSetting(tx, sk, remote.key);
          const same = existing !== undefined && !remote.deleted && existing.updatedAt === remote.updatedAt && JSON.stringify(existing.value) === JSON.stringify(remote.value ?? null);
          if ((existing && existing.updatedAt > remote.updatedAt) || same) {
            counts.skipped += 1;
            continue;
          }
          if (!existing) {
            // A newer local deletion still waiting to be pushed wins over an older remote value.
            const pending = (await tx.where('outbox', 'profileId', remote.scope.profileId)) as OutboxEntry[];
            const newerDeletion = pending.some((e) => {
              const p = e.payload as { scope?: SettingScope; key?: string; updatedAt?: string; deleted?: boolean } | null;
              return e.entity === 'setting' && p?.deleted === true && p.key === remote.key && p.scope !== undefined && scopeKey(p.scope) === sk && (p.updatedAt ?? '') > remote.updatedAt;
            });
            if (newerDeletion || remote.deleted) {
              counts.skipped += 1;
              continue;
            }
          }
          if (remote.deleted) {
            await tx.delete('settings', (existing as StoredSetting).id);
          } else {
            await tx.put('settings', omitUndefined({
              id: existing?.id ?? uuid(),
              scopeKey: sk,
              kind: remote.scope.kind,
              profileId: remote.scope.profileId,
              gameId: remote.scope.kind === 'game' ? remote.scope.gameId : undefined,
              key: requireText(remote.key, 'Setting key'),
              value: toJson(remote.value ?? null, 'Setting value'),
              updatedAt: remote.updatedAt,
            }));
          }
          counts.settings += 1;
        }
        return counts;
      });
    },

    close() {
      return backend.close();
    },
  };
  return store;
}
