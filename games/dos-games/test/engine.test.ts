import { describe, expect, it } from 'vitest';
import { InvalidStateError, isRefused } from '@ludexa/game-sdk';
import { dosEngine, fromBase64, MAX_DRIVE_CHARS, SAVE_SCHEMA_VERSION, toBase64, type DosState } from '../src/engine';

const rng = { next: () => 0.5, int: () => 0, shuffle: <T>(a: readonly T[]) => [...a] } as never;
const ok = (state: DosState, action: Parameters<typeof dosEngine.reduce>[1]) => {
  const r = dosEngine.reduce(state, action);
  if (isRefused(r)) throw new Error(r.error);
  return r.state;
};

describe('DOS Games engine', () => {
  it('chooses a game, saves its drive, keeps each game’s saves apart and ends', () => {
    let s = dosEngine.create({}, rng);
    expect(s.game).toBeNull();
    expect(isRefused(dosEngine.reduce(s, { type: 'save', drive: 'QUJD', at: 1 }))).toBe(true);
    s = ok(s, { type: 'choose', game: { id: 'tower', title: 'Tower' } });
    s = ok(s, { type: 'save', drive: 'QUJD', at: 5 });
    s = ok(s, { type: 'choose', game: { id: 'maze', title: 'Maze' } });
    s = ok(s, { type: 'save', drive: 'REVG', at: 6 });
    expect(s.drives).toEqual({ tower: 'QUJD', maze: 'REVG' });
    expect(s.saves).toBe(2);
    s = ok(s, { type: 'save', drive: null, at: 7 });
    expect(s.drives).toEqual({ tower: 'QUJD' });
    s = ok(s, { type: 'close' });
    expect(s.game).toBeNull();
    s = ok(s, { type: 'end' });
    expect(dosEngine.isFinished(s)).toBe(true);
    expect(dosEngine.getResult(s)).toEqual({ outcome: 'played', games: 1 });
    expect(isRefused(dosEngine.reduce(s, { type: 'close' }))).toBe(true);
  });

  it('refuses a bad game, a bad drive and a drive over the limit', () => {
    const s = ok(dosEngine.create({}, rng), { type: 'choose', game: { id: 'tower', title: 'Tower' } });
    expect(dosEngine.reduce(dosEngine.create({}, rng), { type: 'choose', game: { id: '../x', title: 'X' } })).toEqual({ error: 'bad_game' });
    expect(dosEngine.reduce(s, { type: 'save', drive: 'not base64!', at: 1 })).toEqual({ error: 'bad_drive' });
    expect(dosEngine.reduce(s, { type: 'save', drive: 'A'.repeat(MAX_DRIVE_CHARS + 4), at: 1 })).toEqual({ error: 'drive_too_large' });
  });

  it('round-trips through serialize and deserialize, and refuses a forged save', () => {
    const s = ok(ok(dosEngine.create({}, rng), { type: 'choose', game: { id: 'tower', title: 'Tower' } }), { type: 'save', drive: 'QUJD', at: 5 });
    const data = JSON.parse(JSON.stringify(dosEngine.serialize(s)));
    expect(dosEngine.deserialize(data, SAVE_SCHEMA_VERSION)).toEqual(s);
    expect(() => dosEngine.deserialize({ ...data, drives: { '../etc': 'QUJD' } }, SAVE_SCHEMA_VERSION)).toThrow(InvalidStateError);
    expect(() => dosEngine.deserialize({ ...data, saves: -1 }, SAVE_SCHEMA_VERSION)).toThrow(InvalidStateError);
    expect(() => dosEngine.deserialize(data, SAVE_SCHEMA_VERSION + 1)).toThrow(InvalidStateError);
  });

  it('encodes drive bytes as base64 and back, also for megabytes', () => {
    const bytes = new Uint8Array(200_000).map((_, i) => (i * 31) % 256);
    expect(fromBase64(toBase64(bytes))).toEqual(bytes);
  });
});
