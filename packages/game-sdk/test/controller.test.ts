import { describe, expect, it, vi } from 'vitest';
import type { SessionEvent } from '../src';
import { RevisionConflictError, createGameController, createGameServices, createRng, resultIdFor } from '../src';
import { FakeClock, InMemorySaveStore, InMemorySettings, sequentialIds } from '../src/testing';
import type { CounterResult } from './counter';
import { counterEngine, counterManifest } from './counter';

function setup(store = new InMemorySaveStore(), clock = new FakeClock()) {
  const events: SessionEvent<CounterResult>[] = [];
  const controller = createGameController({
    manifest: counterManifest,
    engine: counterEngine,
    store,
    profileId: 'profile-a',
    mode: 'classic',
    options: { goal: 10 },
    clock,
    wallClock: clock,
    newSessionId: sequentialIds(),
    onEvent: (e) => events.push(e),
  });
  return { controller, store, clock, events };
}

describe('createGameController', () => {
  it('starts a new game, saves it at revision 1 and notifies subscribers', async () => {
    const { controller, store } = setup();
    const seen: number[] = [];
    controller.subscribe((s) => seen.push(s.revision));
    const started = await controller.start({ seed: 5 });
    expect(started).toEqual({ sessionId: 'session-1', resumed: false, discardedInvalidSave: false });
    const save = store.saves.get('session-1');
    expect(save).toMatchObject({ revision: 1, status: 'active', seed: 5, gameId: 'counter', saveSchemaVersion: 1 });
    expect(controller.getState()).toEqual(counterEngine.create({ goal: 10 }, createRng(5)));
    expect(seen.at(-1)).toBe(1);
  });

  it('refuses an illegal action without changing or saving the state', async () => {
    const { controller, store } = setup();
    await controller.start({ seed: 1 });
    const before = controller.getState();
    expect(await controller.dispatch({ type: 'add', n: -1 })).toEqual({ ok: false, error: 'must_add_positive' });
    expect(controller.getState()).toBe(before);
    expect(store.writes).toHaveLength(1);
  });

  it('never loses or interleaves rapid dispatches', async () => {
    const { controller, store } = setup();
    store.saveDelayMs = 5;
    await controller.start({ seed: 1 });
    const results = await Promise.all([1, 1, 1, 1].map((n) => controller.dispatch({ type: 'add', n })));
    expect(results.every((r) => r.ok)).toBe(true);
    await controller.flush();
    const saved = store.saves.get('session-1');
    expect((saved?.state as { count: number }).count).toBe(4);
    // Revisions are strictly sequential: no write raced another.
    expect(store.writes.map((w) => w.revision)).toEqual(store.writes.map((_, i) => i + 1));
    expect(controller.getSnapshot().revision).toBe(saved?.revision);
  });

  it('reports a failed save and recovers on the next one', async () => {
    const { controller, store, events } = setup();
    await controller.start({ seed: 1 });
    store.failNextSave = new Error('disk full');
    await controller.dispatch({ type: 'add', n: 2 });
    expect(events.some((e) => e.type === 'persist-failed')).toBe(true);
    expect((store.saves.get('session-1')?.state as { count: number }).count).toBe(0);
    await controller.dispatch({ type: 'add', n: 3 });
    expect((store.saves.get('session-1')?.state as { count: number }).count).toBe(5);
  });

  it('says whether the latest state is saved, pending or failed, and save() retries (#91)', async () => {
    const { controller, store } = setup();
    await controller.start({ seed: 1 });
    expect(controller.getSnapshot().saveStatus).toBe('saved');
    const seen: string[] = [];
    controller.subscribe((s) => seen.push(s.saveStatus));
    store.failNextSave = new Error('disk full');
    await controller.dispatch({ type: 'add', n: 2 });
    expect(seen).toContain('pending');
    expect(controller.getSnapshot().saveStatus).toBe('failed');
    // A retry with nothing new writes the pending change and says so.
    expect(await controller.save()).toBe(true);
    expect(controller.getSnapshot().saveStatus).toBe('saved');
    expect((store.saves.get('session-1')?.state as { count: number }).count).toBe(2);
    store.failNextSave = new Error('disk full');
    await controller.dispatch({ type: 'add', n: 1 });
    store.failNextSave = new Error('still full');
    expect(await controller.save()).toBe(false);
    expect(controller.getSnapshot().saveStatus).toBe('failed');
  });

  it('refuses actions while paused and counts active time only in the foreground from the first action', async () => {
    const { controller, clock } = setup();
    await controller.start({ seed: 1 });
    clock.advance(60_000); // looking at the board before the first move does not count
    await controller.dispatch({ type: 'add', n: 1 });
    clock.advance(2_000);
    controller.pause();
    expect(await controller.dispatch({ type: 'add', n: 1 })).toEqual({ ok: false, error: 'paused' });
    clock.advance(30_000);
    controller.resume();
    clock.advance(1_000);
    controller.background();
    clock.advance(86_400_000);
    controller.foreground();
    clock.advance(500);
    expect(controller.activeMs()).toBe(3_500);
  });

  it('persists active time on background', async () => {
    const { controller, store, clock } = setup();
    await controller.start({ seed: 1 });
    await controller.dispatch({ type: 'add', n: 1 });
    clock.advance(1_234);
    controller.background();
    await controller.flush();
    expect(store.saves.get('session-1')?.activeMs).toBe(1_234);
  });

  it('finishes when an action ends the game and records the result exactly once', async () => {
    const { controller, store, events } = setup();
    await controller.start({ seed: 1 });
    await controller.dispatch({ type: 'add', n: 10 });
    expect(controller.getSnapshot().status).toBe('finished');
    expect(await controller.finish()).toEqual({ recorded: true }); // the same finish, not a second record
    expect(await controller.dispatch({ type: 'add', n: 1 })).toEqual({ ok: false, error: 'game_over' });
    expect([...store.results.keys()]).toEqual([resultIdFor('session-1')]);
    expect(store.saves.get('session-1')?.status).toBe('finished');
    expect(events.filter((e) => e.type === 'finished')).toHaveLength(1);
  });

  it('refuses finish() on an unfinished game and abandons without a result', async () => {
    const { controller, store } = setup();
    await controller.start({ seed: 1 });
    await expect(controller.finish()).rejects.toThrow(/not finished/);
    await controller.abandon();
    expect(store.saves.get('session-1')?.status).toBe('abandoned');
    expect(store.results.size).toBe(0);
    expect(await store.loadActive('profile-a', 'counter', 'classic')).toBeNull();
  });

  it('abandons with a result: records it exactly once and closes the session (#24)', async () => {
    const { controller, store, events } = setup();
    await controller.start({ seed: 1 });
    await controller.dispatch({ type: 'add', n: 3 });
    const lost: CounterResult = { count: 3 };
    expect(await controller.abandon({ result: lost })).toEqual({ recorded: true });
    expect(await controller.abandon({ result: lost })).toEqual({ recorded: false });
    expect([...store.results.values()]).toHaveLength(1);
    expect(store.results.get(resultIdFor('session-1'))).toMatchObject({ sessionId: 'session-1', result: lost, mode: 'classic', seed: 1 });
    expect(controller.getSnapshot()).toMatchObject({ status: 'abandoned', result: lost });
    expect(events.filter((e) => e.type === 'abandoned')).toHaveLength(1);
    expect(await store.loadActive('profile-a', 'counter', 'classic')).toBeNull();
  });

  it('sets aside an invalid save and starts a new game', async () => {
    const store = new InMemorySaveStore();
    await store.save({
      id: 'broken',
      profileId: 'profile-a',
      gameId: 'counter',
      gameVersion: '1.0.0',
      saveSchemaVersion: 1,
      mode: 'classic',
      seed: 1,
      state: { count: 'many' },
      revision: 0,
      status: 'active',
      activeMs: 0,
      startedAt: 0,
      updatedAt: 0,
    });
    const { controller, events } = setup(store);
    const started = await controller.start({ seed: 2 });
    expect(started).toMatchObject({ resumed: false, discardedInvalidSave: true, sessionId: 'session-1' });
    expect(store.saves.get('broken')?.status).toBe('abandoned');
    expect(events[0]).toMatchObject({ type: 'save-discarded', sessionId: 'broken' });
  });

  it('refuses a save from a newer schema version as invalid', async () => {
    const store = new InMemorySaveStore();
    await store.save({
      id: 'future',
      profileId: 'profile-a',
      gameId: 'counter',
      gameVersion: '9.0.0',
      saveSchemaVersion: 9,
      mode: 'classic',
      seed: 1,
      state: { count: 1, goal: 10, start: 0 },
      revision: 0,
      status: 'active',
      activeMs: 0,
      startedAt: 0,
      updatedAt: 0,
    });
    const { controller } = setup(store);
    expect((await controller.start()).discardedInvalidSave).toBe(true);
  });

  it('surfaces a revision conflict from another writer', async () => {
    const { controller, store, events } = setup();
    await controller.start({ seed: 1 });
    const current = store.saves.get('session-1');
    await store.save({ ...current!, activeMs: 99 }); // another tab wrote
    await controller.dispatch({ type: 'add', n: 1 });
    const failed = events.find((e) => e.type === 'persist-failed');
    expect(failed && 'error' in failed ? failed.error : null).toBeInstanceOf(RevisionConflictError);
  });

  it('rejects an unknown mode', () => {
    expect(() =>
      createGameController({
        manifest: counterManifest,
        engine: counterEngine,
        store: new InMemorySaveStore(),
        profileId: 'p',
        mode: 'nope',
        options: {},
      }),
    ).toThrow(/no mode nope/);
  });
});

describe('createGameServices', () => {
  it('namespaces game settings and guards sound and haptics by the player settings', () => {
    const settings = new InMemorySettings({ 'ludexa.sound': false });
    const play = vi.fn();
    const vibrate = vi.fn();
    const services = createGameServices({
      gameId: 'counter',
      settings,
      rng: createRng(1),
      audio: { play },
      haptics: { vibrate },
    });
    services.settings.set('difficulty', 'hard');
    expect(settings.get('game.counter.difficulty')).toBe('hard');
    expect(services.settings.get('difficulty', 'easy')).toBe('hard');
    expect(services.settings.get('missing', 3)).toBe(3);
    services.playSound('deal');
    services.vibrate(20);
    expect(play).not.toHaveBeenCalled();
    expect(vibrate).toHaveBeenCalledWith(20);
  });

  it('is a no-op without audio and haptics ports', () => {
    const services = createGameServices({ gameId: 'g', settings: new InMemorySettings(), rng: createRng(1) });
    expect(() => {
      services.playSound('x');
      services.vibrate([10, 20]);
    }).not.toThrow();
  });
});

describe('InMemorySaveStore', () => {
  it('records a result once by id and once by session', async () => {
    const store = new InMemorySaveStore();
    const record = {
      id: 'r1',
      sessionId: 's1',
      profileId: 'p',
      gameId: 'g',
      gameVersion: '1.0.0',
      mode: 'classic',
      seed: 1,
      result: {},
      activeMs: 0,
      finishedAt: 0,
    };
    expect(await store.recordResult(record)).toEqual({ recorded: true });
    expect(await store.recordResult(record)).toEqual({ recorded: false });
    expect(await store.recordResult({ ...record, id: 'r2' })).toEqual({ recorded: false });
  });
});
