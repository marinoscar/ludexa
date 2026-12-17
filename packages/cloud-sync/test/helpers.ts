import { createMemoryStore, type LocalStore } from '@ludexa/local-storage';

import { createSyncClient, type SyncClientOptions } from '../src/index.js';
import type { FakeTransport } from '../src/testing/index.js';

/** A clock tests move by hand. */
export function fakeClock(start = '2026-12-01T09:00:00.000Z') {
  let ms = Date.parse(start);
  return {
    now: () => new Date(ms),
    advance(byMs: number) {
      ms += byMs;
    },
  };
}

export type Clock = ReturnType<typeof fakeClock>;

export function memoryStore(clock: Clock): LocalStore {
  return createMemoryStore({ now: clock.now });
}

export function client(store: LocalStore, transport: FakeTransport, clock: Clock, extra: Partial<SyncClientOptions> = {}) {
  return createSyncClient({ store, transport, accountId: 'account-a', deviceId: 'device-1', clock: clock.now, random: () => 0.5, ...extra });
}

/** Plays one quick game to its end: a session, a save, a result. */
export async function playOneGame(store: LocalStore, profileId: string, score: number) {
  const session = await store.createSession({ profileId, gameId: 'solitaire', saveSchemaVersion: 1, mode: 'klondike', seed: score, state: { moves: [] } });
  const saved = await store.saveSession(profileId, session.id, { state: { moves: ['a1'] }, expectedRevision: 1 });
  const { result } = await store.recordResult({ profileId, gameId: 'solitaire', sessionId: session.id, mode: 'klondike', seed: score, outcome: score > 0 ? 'won' : 'lost', score });
  return { session: saved, result };
}

/** Statistics as the app derives them: rebuilt from results, never summed across devices. */
export async function stats(store: LocalStore, profileId: string) {
  const results = await store.listResults(profileId);
  return {
    played: results.length,
    won: results.filter((r) => r.outcome === 'won').length,
    best: Math.max(0, ...results.map((r) => r.score ?? 0)),
  };
}
