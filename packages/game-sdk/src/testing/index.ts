/**
 * In-memory implementations of the SDK's ports, for tests (`@ludexa/game-sdk/testing`).
 * Never used by the app at runtime.
 */
import type { Clock, WallClock } from '../clock';
import type { GameResultRecord, SaveStorePort, SettingsPort, StoredSave } from '../ports';
import { RevisionConflictError } from '../ports';

const clone = <T>(value: T): T => structuredClone(value);

/** A `SaveStorePort` in memory, with the port's revision and idempotency rules. */
export class InMemorySaveStore implements SaveStorePort {
  readonly saves = new Map<string, StoredSave>();
  readonly results = new Map<string, GameResultRecord>();
  /** Every `save` call, in order (for assertions). */
  readonly writes: StoredSave[] = [];
  /** When set, the next `save` calls throw it (then it is cleared). */
  failNextSave: Error | null = null;
  /** Artificial latency per `save`, in milliseconds. */
  saveDelayMs = 0;

  async loadActive(profileId: string, gameId: string, mode: string): Promise<StoredSave | null> {
    const found = [...this.saves.values()]
      .filter((s) => s.profileId === profileId && s.gameId === gameId && s.mode === mode && s.status === 'active')
      .sort((a, b) => b.updatedAt - a.updatedAt)[0];
    return found ? clone(found) : null;
  }

  async save(save: StoredSave, expectedRevision?: number): Promise<StoredSave> {
    if (this.saveDelayMs > 0) await new Promise((r) => setTimeout(r, this.saveDelayMs));
    if (this.failNextSave) {
      const error = this.failNextSave;
      this.failNextSave = null;
      throw error;
    }
    const current = this.saves.get(save.id);
    const currentRevision = current?.revision ?? 0;
    if (expectedRevision !== undefined && expectedRevision !== currentRevision) {
      throw new RevisionConflictError(save.id, expectedRevision, currentRevision);
    }
    const stored: StoredSave = clone({ ...save, revision: currentRevision + 1 });
    this.saves.set(save.id, stored);
    this.writes.push(stored);
    return clone(stored);
  }

  async finish(sessionId: string, status: 'finished' | 'abandoned'): Promise<void> {
    const current = this.saves.get(sessionId);
    if (current) this.saves.set(sessionId, { ...current, status });
  }

  async recordResult(result: GameResultRecord): Promise<{ recorded: boolean }> {
    const duplicate =
      this.results.has(result.id) || [...this.results.values()].some((r) => r.sessionId === result.sessionId);
    if (duplicate) return { recorded: false };
    this.results.set(result.id, clone(result));
    return { recorded: true };
  }
}

/** A `SettingsPort` over a `Map`. */
export class InMemorySettings implements SettingsPort {
  readonly values: Map<string, unknown>;
  constructor(initial: Record<string, unknown> = {}) {
    this.values = new Map(Object.entries(initial));
  }
  get(key: string): unknown {
    return this.values.get(key);
  }
  set(key: string, value: unknown): void {
    this.values.set(key, value);
  }
}

/** A clock you move by hand. */
export class FakeClock implements Clock, WallClock {
  constructor(private ms = 0) {}
  now(): number {
    return this.ms;
  }
  nowEpochMs(): number {
    return 1_800_000_000_000 + this.ms;
  }
  advance(ms: number): void {
    this.ms += ms;
  }
}

/** Sequential session ids (`session-1`, `session-2`, ...). */
export function sequentialIds(prefix = 'session'): () => string {
  let n = 0;
  return () => `${prefix}-${(n += 1)}`;
}
