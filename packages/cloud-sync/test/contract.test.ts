/**
 * The fake server meets the same merge-rule scenarios as the real API
 * (`apps/api/test/sync.db.spec.ts` runs this file's fixture on PostgreSQL).
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import type { PullRecord, PushOp } from '../src/index.js';
import { createFakeSyncServer } from '../src/testing/index.js';

interface Scenario {
  name: string;
  pushes: PushOp[][];
  expect: {
    results: Array<{ id: string | null; score: number }>;
    achievements: Array<{ achievementId: string; unlockedAt: string }>;
    settings: Array<{ key: string; value: unknown; deleted: boolean }>;
    rejected?: Record<string, string>;
  };
}

const fixture = JSON.parse(readFileSync(new URL('./fixtures/merge-scenarios.json', import.meta.url), 'utf8')) as { scenarios: Scenario[] };

/** The comparable view of a pull: the same function the API spec uses. */
export function view(records: PullRecord[]) {
  const p = (r: PullRecord) => r.payload as Record<string, unknown>;
  return {
    results: records.filter((r) => r.entity === 'result').map((r) => ({ id: r.entityId, score: p(r).score })).sort((a, b) => Number(a.score) - Number(b.score)),
    achievements: records
      .filter((r) => r.entity === 'achievement')
      .map((r) => ({ achievementId: p(r).achievementId, unlockedAt: p(r).unlockedAt }))
      .sort((a, b) => String(a.achievementId).localeCompare(String(b.achievementId))),
    settings: records
      .filter((r) => r.entity === 'setting')
      .map((r) => ({ key: p(r).key, value: p(r).value, deleted: p(r).deleted }))
      .sort((a, b) => String(a.key).localeCompare(String(b.key))),
  };
}

describe('fake server: the shared merge-rule scenarios', () => {
  for (const scenario of fixture.scenarios) {
    it(scenario.name, () => {
      const server = createFakeSyncServer();
      const rejected: Record<string, string> = {};
      for (const ops of scenario.pushes) {
        const res = server.push('user-1', { clientSchemaVersion: 1, deviceId: 'd', ops });
        for (const r of res.rejected) rejected[r.opId] = r.code;
      }
      const pulled = server.pull('user-1', 0, 500);
      const got = view(pulled.records);
      const want = scenario.expect;
      expect(got.results.map((r) => r.score)).toEqual(want.results.map((r) => r.score));
      want.results.forEach((r, i) => r.id && expect(got.results[i].id).toBe(r.id));
      expect(got.achievements).toEqual(want.achievements);
      expect(got.settings).toEqual(want.settings);
      expect(rejected).toEqual(want.rejected ?? {});
      // Revisions strictly increase.
      const revisions = pulled.records.map((r) => r.revision);
      expect([...revisions].sort((a, b) => a - b)).toEqual(revisions);
      expect(new Set(revisions).size).toBe(revisions.length);
    });
  }

  it('isolates accounts and answers protocol versions like the API', () => {
    const server = createFakeSyncServer();
    const [scenario] = fixture.scenarios;
    for (const ops of scenario.pushes) server.push('user-1', { clientSchemaVersion: 1, deviceId: 'd', ops });
    expect(server.pull('user-2', 0, 500).records).toEqual([]);
    expect(() => server.push('user-1', { clientSchemaVersion: 2, deviceId: 'd', ops: [] })).toThrow(expect.objectContaining({ kind: 'deferred', status: 409 }));
    const strict = createFakeSyncServer({ schemaVersion: 3, minClientSchemaVersion: 2 });
    expect(() => strict.pull('user-1', 0, 1, 1)).toThrow(expect.objectContaining({ kind: 'deferred', status: 426 }));
  });
});
