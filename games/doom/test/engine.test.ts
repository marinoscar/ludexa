import { describe, expect, it } from 'vitest';
import { doomEngine, fromBase64, MAX_SAVE_CHARS, slotChars, toBase64, type DoomState } from '../src/engine';
import { doomModule } from '../src/index';

const freedoom = { id: 'freedoom1', title: 'Freedoom: Phase 1' };

function run(state: DoomState, action: Parameters<typeof doomEngine.reduce>[1]): DoomState {
  const out = doomEngine.reduce(state, action);
  if ('error' in out) throw new Error(out.error);
  return out.state;
}

describe('Classic Shooter state', () => {
  it('opens a game, keeps its save slots per game, and closes it', () => {
    let s = run(doomEngine.create({}, null as never), { type: 'choose', game: freedoom });
    expect(s.game).toEqual(freedoom);
    s = run(s, { type: 'slots', slots: { 'doomsav0.dsg': 'AAAA' }, at: 10 });
    expect(s.slots).toEqual({ freedoom1: { 'doomsav0.dsg': 'AAAA' } });
    expect(s.saves).toBe(1);
    expect(s.savedAt).toBe(10);
    s = run(s, { type: 'close' });
    expect(s.game).toBeNull();
    expect(s.slots.freedoom1).toBeDefined();
    s = run(s, { type: 'choose', game: { id: 'freedoom2', title: 'Freedoom: Phase 2' } });
    s = run(s, { type: 'slots', slots: { 'doomsav1.dsg': 'BBBB' }, at: 11 });
    expect(Object.keys(s.slots).sort()).toEqual(['freedoom1', 'freedoom2']);
    s = run(s, { type: 'slots', slots: {}, at: 12 });
    expect(Object.keys(s.slots)).toEqual(['freedoom1']);
  });

  it('refuses slots with no open game, a bad slot name, bad data or too much', () => {
    const fresh = doomEngine.create({}, null as never);
    expect(doomEngine.reduce(fresh, { type: 'slots', slots: {}, at: 1 })).toEqual({ error: 'no_game' });
    const open = run(fresh, { type: 'choose', game: freedoom });
    expect(doomEngine.reduce(open, { type: 'slots', slots: { '../x.dsg': 'AAAA' }, at: 1 })).toEqual({ error: 'bad_slots' });
    expect(doomEngine.reduce(open, { type: 'slots', slots: { 'doomsav0.dsg': 'not base64!' }, at: 1 })).toEqual({ error: 'bad_slots' });
    expect(doomEngine.reduce(open, { type: 'slots', slots: { 'doomsav0.dsg': 'A'.repeat(MAX_SAVE_CHARS + 4) }, at: 1 })).toEqual({ error: 'slots_too_large' });
    expect(doomEngine.reduce(fresh, { type: 'choose', game: { id: '../x', title: 'x' } })).toEqual({ error: 'bad_game' });
  });

  it('round-trips through a save and refuses a tampered one', () => {
    let s = run(doomEngine.create({}, null as never), { type: 'choose', game: freedoom });
    s = run(s, { type: 'slots', slots: { 'doomsav5.dsg': 'QUJD' }, at: 5 });
    const data = doomEngine.serialize(s) as Record<string, unknown>;
    expect(doomEngine.validate(JSON.parse(JSON.stringify(data)))).toBe(true);
    expect(doomEngine.validate({ ...data, slots: { freedoom1: { 'autoexec.bat': 'QUJD' } } })).toBe(false);
    expect(doomEngine.validate({ ...data, saves: -1 })).toBe(false);
    expect(slotChars(s.slots)).toBe(4);
  });

  it('ends once, with a result, and refuses anything after', () => {
    const s = run(run(doomEngine.create({}, null as never), { type: 'choose', game: freedoom }), { type: 'end' });
    expect(doomEngine.isFinished(s)).toBe(true);
    expect(doomEngine.getResult(s)).toEqual({ outcome: 'played', games: 0 });
    expect(doomEngine.reduce(s, { type: 'close' })).toEqual({ error: 'game_over' });
  });

  it('base64 survives large binary data', () => {
    const bytes = new Uint8Array(200_000).map((_, i) => (i * 31) & 0xff);
    expect(fromBase64(toBase64(bytes))).toEqual(bytes);
  });

  it('the resume line names the open game', () => {
    const s = run(doomEngine.create({}, null as never), { type: 'choose', game: freedoom });
    expect(doomModule.resumeLine?.({ state: s } as never)).toBe('Continue Freedoom: Phase 1');
    expect(doomModule.resumeLine?.({ state: doomEngine.create({}, null as never) } as never)).toBeNull();
    expect(doomModule.packs?.typeId).toBe('doom');
  });
});
