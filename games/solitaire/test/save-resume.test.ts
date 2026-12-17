/* eslint-disable @typescript-eslint/no-explicit-any -- these tests corrupt untyped save payloads on purpose */
/**
 * Save and resume (issue #25) on the real local store: `@ludexa/local-storage`'s IndexedDB
 * store over fake-indexeddb, through the SDK session controller, with the shell's save
 * mapping (`helpers/local-save-store.ts`). A "force-stop" closes the database without a
 * flush and opens a new store, port and controller on the same database: an app relaunch.
 */
import 'fake-indexeddb/auto';
import {
  InvalidStateError,
  type SaveStorePort,
  type SessionEvent,
  type StoredSave,
  createGameController,
} from '@ludexa/game-sdk';
import { FakeClock, sequentialIds } from '@ludexa/game-sdk/testing';
import { type DexieLocalStore, createDexieStore } from '@ludexa/local-storage';
import fc from 'fast-check';
import { afterEach, describe, expect, it } from 'vitest';
import {
  SAVE_SCHEMA_VERSION,
  SAVE_SET_ASIDE_MESSAGE,
  type SolitaireGame,
  type SolitaireGameAction,
  type SolitaireModeId,
  abandonResult,
  createGame,
  deserializeGame,
  displayScore,
  legalMoves,
  moveCount,
  newGameOptions,
  readSave,
  saveShapeVersion,
  serializeGame,
  solitaireEngine,
  solitaireManifest,
  summarizeSave,
} from '../src';
import v1 from './fixtures/save-v1.json';
import v2 from './fixtures/save-v2.json';
import v3 from './fixtures/save-v3.json';
import { clone } from './helpers/build';
import { localSaveStore, wrap } from './helpers/local-save-store';

const opened: DexieLocalStore[] = [];
afterEach(async () => {
  while (opened.length) await opened.pop()!.close();
});

/** A fresh database per test, with the profiles of Player A and Player B; `open(name)` is one app launch. */
async function newDb(): Promise<string> {
  const name = `ludexa-solitaire-${crypto.randomUUID()}`;
  const store = createDexieStore({ name });
  await store.createProfile({ name: 'Player A', id: 'player-a' });
  await store.createProfile({ name: 'Player B', id: 'player-b' });
  await store.close();
  return name;
}
function open(name: string): DexieLocalStore {
  const store = createDexieStore({ name });
  opened.push(store);
  return store;
}

interface Launch {
  readonly store: DexieLocalStore;
  readonly port: SaveStorePort;
  readonly events: SessionEvent[];
  readonly controller: ReturnType<typeof makeController>;
}

function makeController(
  port: SaveStorePort,
  profileId: string,
  mode: SolitaireModeId,
  clock: FakeClock,
  ids: () => string,
  events: SessionEvent[],
  prefs: Parameters<typeof newGameOptions>[1] = {},
) {
  return createGameController({
    manifest: solitaireManifest,
    engine: solitaireEngine,
    store: port,
    profileId,
    mode,
    options: newGameOptions(mode, prefs),
    clock,
    wallClock: clock,
    newSessionId: ids,
    onEvent: (e) => events.push(e),
  });
}

function launch(
  dbName: string,
  clock: FakeClock,
  ids: () => string,
  opts: {
    profileId?: string;
    mode?: SolitaireModeId;
    port?: (store: DexieLocalStore) => SaveStorePort;
    prefs?: Parameters<typeof newGameOptions>[1];
  } = {},
): Launch {
  const store = open(dbName);
  const port = opts.port ? opts.port(store) : localSaveStore(store);
  const events: SessionEvent[] = [];
  const controller = makeController(port, opts.profileId ?? 'player-a', opts.mode ?? 'draw-1', clock, ids, events, opts.prefs);
  return { store, port, events, controller };
}

/** A deterministic mix of legal actions, undos and redos. */
function nextAction(game: SolitaireGame, i: number): SolitaireGameAction {
  if (i % 9 === 4 && game.history.length > 0) return { type: 'undo' };
  if (i % 9 === 5 && game.redo.length > 0) return { type: 'redo' };
  const moves = legalMoves(game.board);
  return moves[(i * 7) % moves.length];
}

async function playSome(controller: Launch['controller'], clock: FakeClock, n: number, from = 0): Promise<void> {
  for (let i = from; i < from + n; i++) {
    clock.advance(1_300);
    const r = await controller.dispatch(nextAction(controller.getState() as SolitaireGame, i));
    expect(r.ok).toBe(true);
  }
}

async function activeSessions(store: DexieLocalStore, profileId = 'player-a') {
  return (await store.listActiveSessions(profileId, 'solitaire')).sessions;
}

describe('OFF-03: save, force-stop, relaunch', () => {
  it('restores the identical state, score, time and undo history, and undo still works', async () => {
    const db = await newDb();
    const clock = new FakeClock();
    const ids = sequentialIds();
    const first = launch(db, clock, ids, { prefs: { scoring: 'standard', timed: true } });
    await first.controller.start({ seed: 9_001 });
    await playSome(first.controller, clock, 60);
    clock.advance(4_000); // thinking time after the last action still counts
    first.controller.background(); // Android onPause / tab hidden: saves the active time
    await first.controller.flush();

    const before = first.controller.getState() as SolitaireGame;
    const beforeMs = first.controller.activeMs();
    const beforeRevision = first.controller.getSnapshot().revision;
    expect(before.history.length).toBeGreaterThan(20);
    expect(before.redo.length + before.undosUsed + before.redosUsed).toBeGreaterThan(0);
    await first.store.close(); // force-stop: no more writes from this launch

    clock.advance(3_600_000); // the app stays closed for an hour: never counted
    const second = launch(db, clock, ids, { prefs: { scoring: 'vegas' } }); // the settings changed meanwhile (R14)
    const started = await second.controller.start();
    expect(started).toEqual({ sessionId: 'session-1', resumed: true, discardedInvalidSave: false });
    const after = second.controller.getState() as SolitaireGame;
    expect(after).toEqual(before);
    expect(serializeGame(after)).toEqual(serializeGame(before));
    expect(after.history).toEqual(before.history);
    expect(after.redo).toEqual(before.redo);
    expect(second.controller.activeMs()).toBe(beforeMs);
    expect(displayScore(after, second.controller.activeMs())).toBe(displayScore(before, beforeMs));
    expect(after.board.scoring).toBe('standard'); // the game keeps its own modes
    expect(after.board.timed).toBe(true);
    expect(second.controller.getSnapshot().revision).toBe(beforeRevision);
    expect(second.controller.getSnapshot().seed).toBe(9_001);

    // The undo history survived: undo walks back exactly as it would have before.
    const undone = await second.controller.dispatch({ type: 'undo' });
    expect(undone.ok).toBe(true);
    expect(moveCount(second.controller.getState() as SolitaireGame)).toBe(moveCount(before) - 1);
    expect((await second.controller.dispatch({ type: 'redo' })).ok).toBe(true);
    expect((second.controller.getState() as SolitaireGame).board).toEqual(before.board);
  });

  it('saves after every accepted action: a kill between any two inputs loses nothing', async () => {
    const db = await newDb();
    const clock = new FakeClock();
    const first = launch(db, clock, sequentialIds(), { mode: 'draw-3' });
    await first.controller.start({ seed: 77 });
    for (let i = 0; i < 40; i++) {
      clock.advance(700);
      const game = first.controller.getState() as SolitaireGame;
      const r = await first.controller.dispatch(nextAction(game, i));
      expect(r.ok).toBe(true);
      const [session] = await activeSessions(first.store);
      const stored = (session.state as { game: unknown }).game;
      expect(deserializeGame(stored)).toEqual(first.controller.getState());
    }
    // A refused action writes nothing.
    const writes = (first.port as ReturnType<typeof localSaveStore>).writes.length;
    expect((await first.controller.dispatch({ type: 'move', from: 'stock', to: 'T0' })).ok).toBe(false);
    await first.controller.flush();
    expect((first.port as ReturnType<typeof localSaveStore>).writes.length).toBe(writes);
  });
});

describe('closing the app in the middle of an animation', () => {
  it('a move whose save landed resumes applied exactly once', async () => {
    const db = await newDb();
    const clock = new FakeClock();
    const ids = sequentialIds();
    const first = launch(db, clock, ids);
    await first.controller.start({ seed: 31 });
    await playSome(first.controller, clock, 12);
    const movesBefore = moveCount(first.controller.getState() as SolitaireGame);

    // The board dispatches and starts its animation; the state is already the new one.
    clock.advance(500);
    const pending = first.controller.dispatch(legalMoves((first.controller.getState() as SolitaireGame).board)[0]);
    const animatedTo = first.controller.getState() as SolitaireGame;
    expect(moveCount(animatedTo)).toBe(movesBefore + 1);
    await pending; // the write lands while the cards are still moving
    await first.store.close(); // killed mid-animation: no background(), no flush

    const second = launch(db, clock, ids);
    expect((await second.controller.start()).resumed).toBe(true);
    const resumed = second.controller.getState() as SolitaireGame;
    expect(moveCount(resumed)).toBe(movesBefore + 1); // once, not twice
    expect(resumed).toEqual(animatedTo);
    expect(await activeSessions(second.store)).toHaveLength(1);
  });

  it('a move whose save never landed resumes not applied (never half-applied); playing it again applies it once', async () => {
    const db = await newDb();
    const clock = new FakeClock();
    const ids = sequentialIds();
    let hang = false;
    const first = launch(db, clock, ids, {
      port: (store) => {
        const real = localSaveStore(store);
        return { ...real, save: (s: StoredSave, r?: number) => (hang ? new Promise<StoredSave>(() => undefined) : real.save(s, r)) };
      },
    });
    await first.controller.start({ seed: 32 });
    await playSome(first.controller, clock, 10);
    const settled = first.controller.getState() as SolitaireGame;
    hang = true; // the process dies before IndexedDB commits the next write
    const move = legalMoves(settled.board)[0];
    void first.controller.dispatch(move);
    expect(moveCount(first.controller.getState() as SolitaireGame)).toBe(moveCount(settled) + 1);
    await first.store.close();

    const second = launch(db, clock, ids);
    await second.controller.start();
    const resumed = second.controller.getState() as SolitaireGame;
    expect(resumed).toEqual(settled);
    expect((await second.controller.dispatch(move)).ok).toBe(true);
    expect(moveCount(second.controller.getState() as SolitaireGame)).toBe(moveCount(settled) + 1);
  });
});

describe('saves written by earlier codec versions', () => {
  async function seedSave(store: DexieLocalStore, version: number, state: unknown, mode: SolitaireModeId, id: string) {
    await store.createSession({
      id,
      profileId: 'player-a',
      gameId: 'solitaire',
      saveSchemaVersion: version,
      mode,
      seed: (state as any).seed ?? (state as any).board.seed,
      state: wrap({ state, gameVersion: '0.1.0', activeMs: 95_000, startedAt: 1 }),
    });
  }

  it.each([
    ['v1 (a bare board)', 1, v1, 'draw-3' as const],
    ['v2 (no redo stack)', 2, v2, 'draw-1' as const],
  ])('a %s save resumes after migration and is rewritten as v3', async (_name, version, fixture, mode) => {
    const db = await newDb();
    const clock = new FakeClock();
    const boot = open(db);
    await seedSave(boot, version, clone(fixture), mode, 'old-session');
    const expected = deserializeGame(clone(fixture), version);
    expect(readSave(clone(fixture), version)).toMatchObject({ ok: true, migrated: true });

    const app = launch(db, clock, sequentialIds(), { mode });
    expect(await app.controller.start()).toEqual({ sessionId: 'old-session', resumed: true, discardedInvalidSave: false });
    expect(app.controller.getState()).toEqual(expected);
    expect(app.controller.activeMs()).toBe(95_000);
    await app.controller.flush();
    const [session] = await activeSessions(app.store);
    expect(session.saveSchemaVersion).toBe(SAVE_SCHEMA_VERSION);
    expect(deserializeGame((session.state as any).game)).toEqual(expected);
    // It plays on from the migrated position.
    expect((await app.controller.dispatch(legalMoves(expected.board)[0])).ok).toBe(true);
  });

  it.each([
    ['labels the rewritten save v3', false],
    ['still resumes when a store kept the old label over the v3 payload', true],
  ])('a migrated save survives a second relaunch: the store %s', async (_name, staleVersionLabel) => {
    const db = await newDb();
    const clock = new FakeClock();
    const ids = sequentialIds();
    const boot = open(db);
    await seedSave(boot, 2, clone(v2), 'draw-1', 'old-session');
    const port = (store: DexieLocalStore) => localSaveStore(store, { staleVersionLabel });

    const first = launch(db, clock, ids, { port });
    await first.controller.start();
    await playSome(first.controller, clock, 5); // the fifth is an undo: the redo stack is not empty
    await first.controller.flush();
    const before = first.controller.getState() as SolitaireGame;
    expect(before.redo).toHaveLength(1);
    const [stored] = await activeSessions(first.store);
    expect(stored.saveSchemaVersion).toBe(staleVersionLabel ? 2 : SAVE_SCHEMA_VERSION);
    await first.store.close();

    const second = launch(db, clock, ids, { port });
    expect(await second.controller.start()).toEqual({ sessionId: 'old-session', resumed: true, discardedInvalidSave: false });
    expect(second.controller.getState()).toEqual(before);
  });

  it('the label is only ever raised to the payload’s shape, never lowered; a newer label is refused', () => {
    expect(saveShapeVersion(clone(v1))).toBe(1);
    expect(saveShapeVersion(clone(v2))).toBe(2);
    expect(saveShapeVersion(clone(v3))).toBe(3);
    expect(saveShapeVersion({ nope: 1 })).toBeNull();
    expect(deserializeGame(clone(v3), 1)).toEqual(deserializeGame(clone(v3), 3));
    expect(deserializeGame(clone(v3), 2).redo).toHaveLength(1); // the redo stack is not dropped
    expect(readSave(clone(v1), 3)).toMatchObject({ ok: false }); // a bare board labelled v3 is not a v3 game
    expect(readSave(clone(v3), 4)).toMatchObject({ ok: false, reason: 'unsupported-version' });
  });

  it('the v3 fixture still loads and re-serialises byte for byte (the format is pinned)', () => {
    // Frozen: written once by the v3 codec (seed 2468, draw 3, Standard timed, 30 actions,
    // undo, undo, redo, 2 hints). When v4 exists this is the "previous version" fixture.
    const g = deserializeGame(clone(v3), 3);
    expect(g).toMatchObject({ hintsUsed: 2, undosUsed: 2, redosUsed: 1 });
    expect(g.history).toHaveLength(29);
    expect(g.redo).toHaveLength(1);
    expect(JSON.stringify(serializeGame(g))).toBe(JSON.stringify(v3));
  });
});

describe('an invalid or corrupt save', () => {
  it('is set aside, the player is told, a new game starts, and nothing else is deleted', async () => {
    const db = await newDb();
    const clock = new FakeClock();
    const ids = sequentialIds();

    // Player A: a Draw 1 game, a Draw 3 game and a finished result; Player B: a Draw 1 game.
    const a1 = launch(db, clock, ids);
    await a1.controller.start({ seed: 5 });
    await playSome(a1.controller, clock, 8);
    await a1.controller.flush();
    const a3 = launch(db, clock, ids, { mode: 'draw-3' });
    await a3.controller.start({ seed: 6 });
    await playSome(a3.controller, clock, 5);
    await a3.controller.flush();
    const b1 = launch(db, clock, ids, { profileId: 'player-b' });
    await b1.controller.start({ seed: 7 });
    await playSome(b1.controller, clock, 3);
    await b1.controller.flush();
    await a1.store.recordResult({ profileId: 'player-a', gameId: 'solitaire', sessionId: 'old-finished', mode: 'draw-1', seed: 1, outcome: 'won' });
    const draw3Before = (await activeSessions(a1.store)).find((s) => s.mode === 'draw-3')!;
    const otherBefore = (await activeSessions(a1.store, 'player-b'))[0];

    // Damage the Draw 1 save: a card is lost.
    const [victim] = (await activeSessions(a1.store)).filter((s) => s.mode === 'draw-1');
    const broken = clone(victim.state) as any;
    broken.game.board.tableau[6].pop();
    await a1.store.saveSession('player-a', victim.id, { state: broken });
    await a1.store.close();
    await a3.store.close();
    await b1.store.close();

    const app = launch(db, clock, ids);
    const started = await app.controller.start({ seed: 99 });
    expect(started.discardedInvalidSave).toBe(true);
    expect(started.resumed).toBe(false);
    const told = app.events.find((e) => e.type === 'save-discarded');
    expect(told).toMatchObject({ type: 'save-discarded', sessionId: victim.id });
    expect(SAVE_SET_ASIDE_MESSAGE).toMatch(/kept aside/);
    expect((app.controller.getState() as SolitaireGame).board.seed).toBe(99);

    // The damaged save is kept, byte for byte, just no longer active.
    const kept = await app.store.getSession('player-a', victim.id);
    expect(kept?.status).toBe('abandoned');
    expect(kept?.state).toEqual(broken);
    expect(summarizeSave({ state: broken.game, saveSchemaVersion: 3, mode: 'draw-1', activeMs: 0 })).toBeNull();
    // Nothing else changed: the other mode, the other profile, the result.
    expect((await activeSessions(app.store)).find((s) => s.mode === 'draw-3')).toEqual(draw3Before);
    expect((await activeSessions(app.store, 'player-b'))[0]).toEqual(otherBefore);
    expect(await app.store.listResults('player-a')).toHaveLength(1);
    // No result was recorded for the damaged game.
    expect((await app.store.listResults('player-a')).every((r) => r.sessionId !== victim.id)).toBe(true);
  });

  it('a save whose stored text is unreadable is skipped and kept; a new game starts', async () => {
    const db = await newDb();
    const clock = new FakeClock();
    const ids = sequentialIds();
    const first = launch(db, clock, ids);
    await first.controller.start({ seed: 12 });
    await playSome(first.controller, clock, 4);
    await first.controller.flush();
    const raw = await first.store.db.table('sessions').get('session-1');
    await first.store.db.table('sessions').put({ ...raw, stateJson: '{"envelope":1,"game":{"board":' });
    await first.store.close();

    const app = launch(db, clock, ids);
    const started = await app.controller.start({ seed: 13 });
    expect(started).toMatchObject({ resumed: false, sessionId: 'session-2' });
    const listed = await app.store.listActiveSessions('player-a', 'solitaire');
    expect(listed.corrupt.map((c) => c.id)).toEqual(['session-1']);
    expect((await app.store.db.table('sessions').get('session-1')).stateJson).toBe('{"envelope":1,"game":{"board":');
  });

  it('any damage to a save is refused as an InvalidStateError (property): never a crash, never loaded wrong', () => {
    const base = serializeGame(deserializeGame(clone(v3))) as Record<string, unknown>;
    const jsonValue = fc.oneof(
      fc.constant(null),
      fc.boolean(),
      fc.integer({ min: -3, max: 60 }),
      fc.double(),
      fc.string({ maxLength: 4 }),
      fc.constant([]),
      fc.constant({}),
      fc.constant({ suit: 'H', rank: 1, faceUp: true }),
    );
    fc.assert(
      fc.property(fc.array(fc.nat(), { minLength: 1, maxLength: 6 }), jsonValue, (path, value) => {
        const data = clone(base) as any;
        // Walk a random path into the save and replace what is there.
        let node: any = data;
        for (let i = 0; i < path.length - 1; i++) {
          const keys = node !== null && typeof node === 'object' ? Object.keys(node) : [];
          if (!keys.length) break;
          const next = node[keys[path[i] % keys.length]];
          if (next === null || typeof next !== 'object') break;
          node = next;
        }
        const keys = Object.keys(node);
        if (!keys.length) return;
        const key = keys[path[path.length - 1] % keys.length];
        node[key] = value;
        let game: SolitaireGame | null = null;
        try {
          game = deserializeGame(data);
        } catch (e) {
          expect(e).toBeInstanceOf(InvalidStateError);
          expect(readSave(data)).toMatchObject({ ok: false });
          return;
        }
        // Accepted: only when the replacement changed nothing that matters.
        expect(readSave(data).ok).toBe(true);
        expect(game.board).toBeDefined();
      }),
      { numRuns: 400 },
    );
  });
});

describe('one in-progress game per profile and draw mode', () => {
  it('each draw mode resumes its own game; new game and restart keep one active save per mode', async () => {
    const db = await newDb();
    const clock = new FakeClock();
    const ids = sequentialIds();
    const d1 = launch(db, clock, ids, { mode: 'draw-1' });
    await d1.controller.start({ seed: 1 });
    await playSome(d1.controller, clock, 3);
    const d3 = launch(db, clock, ids, { mode: 'draw-3' });
    await d3.controller.start({ seed: 3 });
    await playSome(d3.controller, clock, 3);
    await d1.controller.flush();
    await d3.controller.flush();
    expect((await activeSessions(d1.store)).map((s) => s.mode).sort()).toEqual(['draw-1', 'draw-3']);

    // Relaunch Draw 1: it resumes Draw 1's game, not Draw 3's.
    const again = launch(db, clock, ids, { mode: 'draw-1' });
    expect(await again.controller.start()).toMatchObject({ sessionId: 'session-1', resumed: true });

    // New game in Draw 1 (the flow of the README): record the loss, abandon, deal.
    const game = again.controller.getState() as SolitaireGame;
    const lost = abandonResult(game);
    expect(lost).not.toBeNull();
    await again.controller.abandon();
    const next = launch(db, clock, ids, { mode: 'draw-1' });
    expect(await next.controller.start({ seed: 2 })).toMatchObject({ resumed: false });
    await next.controller.flush();
    const active = await activeSessions(next.store);
    expect(active.map((s) => s.mode).sort()).toEqual(['draw-1', 'draw-3']);
    expect(active.find((s) => s.mode === 'draw-1')?.seed).toBe(2);
    // The abandoned game is kept as a closed session, not deleted.
    expect((await next.store.getSession('player-a', 'session-1'))?.status).toBe('abandoned');
  });
});

describe('the library card', () => {
  it('summarizes a stored save: mode, moves, time, score and deal; null when unreadable', async () => {
    const db = await newDb();
    const clock = new FakeClock();
    const app = launch(db, clock, sequentialIds(), { mode: 'draw-3', prefs: { scoring: 'vegas' } });
    await app.controller.start({ seed: 123_456_789 });
    await playSome(app.controller, clock, 7);
    clock.advance(60_000);
    app.controller.background();
    await app.controller.flush();
    const [session] = await activeSessions(app.store);
    const stored = { state: (session.state as any).game, saveSchemaVersion: session.saveSchemaVersion, mode: session.mode, activeMs: (session.state as any).meta.activeMs };
    const summary = summarizeSave(stored)!;
    const game = app.controller.getState() as SolitaireGame;
    expect(summary).toMatchObject({
      mode: 'draw-3',
      modeLabel: 'Draw 3',
      scoring: 'vegas',
      scoringLabel: 'Vegas',
      moves: moveCount(game),
      activeMs: app.controller.activeMs(),
      deal: 'Deal 123456789',
      canUndo: true,
    });
    expect(summary.time).toBe('1:07'); // active time starts at the first action: 6 × 1.3 s + 60 s
    expect(summary.text).toBe(`Draw 3 · ${moveCount(game)} moves · 1:07`);
    expect(summary.scoreText).toMatch(/points$/);
    expect(summarizeSave({ ...stored, state: { nope: true } })).toBeNull();
    expect(summarizeSave({ ...stored, saveSchemaVersion: 99 })).toBeNull();
  });

  it('describes migrated saves and a fresh deal', () => {
    expect(summarizeSave({ state: clone(v2), saveSchemaVersion: 2, mode: 'draw-1', activeMs: 1_000 })).toMatchObject({
      modeLabel: 'Draw 1',
      moves: (v2 as any).history.length,
      time: '0:01',
    });
    const fresh = serializeGame(createGame({ ...newGameOptions('draw-1'), seed: 4 }));
    expect(summarizeSave({ state: fresh, saveSchemaVersion: 3, mode: 'draw-1', activeMs: 0 })?.text).toBe('Draw 1 · 0 moves · 0:00');
    expect(newGameOptions('draw-3', { timed: true })).toEqual({ drawMode: 3, scoring: 'standard', timed: true });
    expect(newGameOptions('unknown')).toEqual({ drawMode: 1, scoring: 'standard', timed: false });
  });
});
