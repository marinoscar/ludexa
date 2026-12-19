import { describe, expect, it } from 'vitest';
import { changedFile, fromBase64, MAX_SAVE_CHARS, scummvmEngine, toBase64, type ScummvmState } from '../src/engine';

const reduce = (state: ScummvmState, action: Parameters<typeof scummvmEngine.reduce>[1]) => {
  const out = scummvmEngine.reduce(state, action);
  if ('error' in out) throw new Error(out.error);
  return out.state;
};

describe('Classic Adventures state', () => {
  const lure = { id: 'lure', title: 'Lure of the Temptress' };

  it('opens an adventure, keeps its saves, and remembers the latest one for Continue', () => {
    let s = scummvmEngine.create({}, null as never);
    expect(scummvmEngine.validate(s)).toBe(true);
    s = reduce(s, { type: 'choose', game: lure });
    s = reduce(s, { type: 'files', files: { 'lure.001': 'AAAA' }, at: 1 });
    expect(s.last).toEqual({ lure: 'lure.001' });
    s = reduce(s, { type: 'files', files: { 'lure.001': 'AAAA', 'lure.002': 'BBBB' }, at: 2 });
    expect(s.last).toEqual({ lure: 'lure.002' });
    // Saving over the first slot makes it the latest.
    s = reduce(s, { type: 'files', files: { 'lure.001': 'CCCC', 'lure.002': 'BBBB' }, at: 3 });
    expect(s.last).toEqual({ lure: 'lure.001' });
    expect(s.saves).toBe(3);
    expect(scummvmEngine.validate(s)).toBe(true);
    // A restored state round-trips.
    const back = scummvmEngine.deserialize(scummvmEngine.serialize(s), 1);
    expect(back).toEqual(s);
    // Deleting every save forgets Continue.
    s = reduce(s, { type: 'files', files: {}, at: 4 });
    expect(s.files).toEqual({});
    expect(s.last).toEqual({});
  });

  it('refuses saves with no open adventure, bad names, bad data or too much', () => {
    const s = scummvmEngine.create({}, null as never);
    expect(scummvmEngine.reduce(s, { type: 'files', files: { 'lure.001': 'AAAA' }, at: 1 })).toEqual({ error: 'no_game' });
    const open = reduce(s, { type: 'choose', game: lure });
    expect(scummvmEngine.reduce(open, { type: 'files', files: { '../x': 'AAAA' }, at: 1 })).toEqual({ error: 'bad_files' });
    expect(scummvmEngine.reduce(open, { type: 'files', files: { 'lure.001': 'not base64!' }, at: 1 })).toEqual({ error: 'bad_files' });
    expect(scummvmEngine.reduce(open, { type: 'files', files: { 'lure.001': 'A'.repeat(MAX_SAVE_CHARS + 4) }, at: 1 })).toEqual({ error: 'files_too_large' });
    expect(scummvmEngine.reduce(s, { type: 'choose', game: { id: 'Bad Id', title: 'x' } })).toEqual({ error: 'bad_game' });
  });

  it('refuses a stored state whose Continue names a save it does not hold', () => {
    const s = scummvmEngine.serialize(scummvmEngine.create({}, null as never)) as Record<string, unknown>;
    expect(scummvmEngine.validate({ ...s, last: { lure: 'lure.001' } })).toBe(false);
    expect(scummvmEngine.validate({ ...s, files: { lure: { 'lure.001': 'AAAA' } }, last: { lure: 'lure.001' } })).toBe(true);
  });

  it('finds the newest written save between two sets', () => {
    expect(changedFile({}, { 'a.001': 'x' })).toBe('a.001');
    expect(changedFile({ 'a.001': 'x' }, { 'a.001': 'x' })).toBeNull();
    expect(changedFile({ 'a.001': 'x', 'a.002': 'y' }, { 'a.001': 'z', 'a.002': 'y' })).toBe('a.001');
  });

  it('turns bytes into base64 and back', () => {
    const bytes = new Uint8Array([0, 1, 2, 250, 255]);
    expect(fromBase64(toBase64(bytes))).toEqual(bytes);
  });
});
