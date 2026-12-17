import 'fake-indexeddb/auto';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Dexie } from 'dexie';
import { afterEach, describe, expect, it } from 'vitest';
import { createDexieStore, CURRENT_SCHEMA_VERSION, exportAll, parseExport, SCHEMA_VERSIONS, type DexieLocalStore } from '../src/index.js';
import { declareSchema } from '../src/dexie-schema.js';

interface Fixture {
  schemaVersion: number;
  tables: Record<string, Record<string, unknown>[]>;
}

const fixturePath = (version: number) => fileURLToPath(new URL(`./fixtures/v${version}.json`, import.meta.url));
const loadFixture = (version: number): Fixture => JSON.parse(readFileSync(fixturePath(version), 'utf8'));
const earlierVersions = SCHEMA_VERSIONS.map((v) => v.version).filter((v) => v < CURRENT_SCHEMA_VERSION);

const opened: DexieLocalStore[] = [];
afterEach(async () => {
  while (opened.length) await opened.pop()!.close();
});

/** Creates a database exactly as schema `version` left it, holding `tables`. */
async function createOldDatabase(version: number, tables: Fixture['tables']): Promise<string> {
  const name = `ludexa-migration-${version}-${crypto.randomUUID()}`;
  const db = new Dexie(name);
  declareSchema(db, version);
  await db.open();
  expect(db.verno).toBe(version);
  await db.transaction('rw', Object.keys(tables), async () => {
    for (const [table, rows] of Object.entries(tables)) await db.table(table).bulkPut(rows);
  });
  db.close();
  return name;
}

function open(name: string): DexieLocalStore {
  const store = createDexieStore({ name });
  opened.push(store);
  return store;
}

describe('schema migrations', () => {
  it('ships an append-only list of versions ending at the current one', () => {
    expect(SCHEMA_VERSIONS.map((v) => v.version)).toEqual(SCHEMA_VERSIONS.map((_, i) => i + 1));
    expect(CURRENT_SCHEMA_VERSION).toBeGreaterThanOrEqual(2);
  });

  it('has a fixture for every earlier version', () => {
    expect(earlierVersions.length).toBeGreaterThan(0);
    for (const version of earlierVersions) {
      expect(existsSync(fixturePath(version)), `test/fixtures/v${version}.json`).toBe(true);
      expect(loadFixture(version).schemaVersion).toBe(version);
    }
  });

  for (const version of earlierVersions) {
    it(`upgrades a database created at version ${version} to version ${CURRENT_SCHEMA_VERSION} without losing a record`, async () => {
      const fixture = loadFixture(version);
      const name = await createOldDatabase(version, fixture.tables);
      const store = open(name);
      const doc = parseExport(await exportAll(store));
      expect(store.db.verno).toBe(CURRENT_SCHEMA_VERSION);

      for (const [table, rows] of Object.entries(fixture.tables)) {
        expect(await store.db.table(table).count(), table).toBe(rows.length);
      }
      expect(doc.profiles).toEqual(fixture.tables.profiles);
      expect(doc.results).toEqual(fixture.tables.results);
      expect(doc.achievements).toEqual(fixture.tables.achievements);
      expect(doc.sessions).toHaveLength(fixture.tables.sessions.length);
      for (const session of fixture.tables.sessions) {
        const { id, profileId } = session as { id: string; profileId: string };
        const read = await store.getSession(profileId, id);
        expect(read).toEqual(version === 1 ? session : expect.anything());
      }
      expect(await store.listOutbox()).toEqual(fixture.tables.outbox);
      expect(await store.getSyncMeta('deviceId')).toBeDefined();

      // The upgraded database works: the next save, a duplicate result and the indexes.
      const [player1] = fixture.tables.profiles as { id: string }[];
      expect((await store.ensureDefaultProfile()).id).toBe(player1.id);
      const active = await store.listActiveSessions(player1.id, 'solitaire');
      expect(active.corrupt).toEqual([]);
      expect(active.sessions).toHaveLength(1);
      const saved = await store.saveSession(player1.id, active.sessions[0].id, { state: { moves: 13 }, expectedRevision: active.sessions[0].revision });
      expect(saved.revision).toBe(active.sessions[0].revision + 1);
      const finished = fixture.tables.results[0] as { sessionId: string; id: string };
      const again = await store.recordResult({ profileId: player1.id, gameId: 'minesweeper', sessionId: finished.sessionId, mode: 'easy', seed: 99, outcome: 'won' });
      expect(again.created).toBe(false);
      expect(again.result.id).toBe(finished.id);
    });
  }

  it('v1 to v2 keeps a state JSON cannot express and marks the session corrupt instead of dropping it', async () => {
    const fixture = loadFixture(1);
    const session: Record<string, unknown> = { ...fixture.tables.sessions[0], id: 'bigint-session', state: { big: 10n } };
    const name = await createOldDatabase(1, { profiles: fixture.tables.profiles, sessions: [session] });
    const store = open(name);
    const raw = (await store.db.table('sessions').get('bigint-session')) as Record<string, unknown>;
    expect(raw).toMatchObject({ status: 'corrupt', quarantineReason: 'migration_v2_state_not_json', state: { big: 10n } });
    const list = await store.listSessions(session.profileId as string, { status: 'corrupt' });
    expect(list.corrupt.map((c) => c.id)).toEqual(['bigint-session']);
    expect((await store.listActiveSessions(session.profileId as string)).sessions).toEqual([]);
  });

  it('opening an already current database runs no upgrade', async () => {
    const name = `ludexa-current-${crypto.randomUUID()}`;
    const first = open(name);
    const p = await first.ensureDefaultProfile();
    await first.close();
    const second = open(name);
    expect(await second.listProfiles()).toEqual([p]);
    expect(second.db.verno).toBe(CURRENT_SCHEMA_VERSION);
  });
});
