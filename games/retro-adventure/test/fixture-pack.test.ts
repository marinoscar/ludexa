import { describe, expect, it } from 'vitest';
import { buildPack, engineActionNames, engineSounds, PACK_ID, stalePaths } from '../scripts/generate-fixture-pack.mjs';

const files = buildPack();
const json = (path: string) => JSON.parse(files.get(path)!.toString('utf8'));
type Cmd = { cmd: number; p1?: unknown; p2?: number };

describe('fixture pack (the Practice pack)', () => {
  it('is committed exactly as the generator makes it', () => {
    expect(stalePaths(files)).toEqual([]);
  });

  it('declares itself as original CC0 content with a hash per file', () => {
    const manifest = json('pack.json');
    expect(manifest).toMatchObject({ format: 'ludexa-retro-pack/1', contentPackId: PACK_ID, kind: 'practice', license: 'CC0-1.0' });
    expect(manifest.files.map((f: { path: string }) => f.path)).toEqual([...files.keys()].filter((p) => p !== 'pack.json').sort());
    expect(manifest.levels.map((l: { number: number }) => l.number)).toEqual([1, 2, 3]);
  });

  it('holds no MP3 and no palette file (the formats of the restricted originals)', () => {
    expect([...files.keys()].filter((p) => /\.(mp3|pal)$/i.test(p))).toEqual([]);
  });

  it('has a sound for every sound the engine loads', () => {
    for (const path of engineSounds().keys()) expect(files.has(path.replace(/\.mp3$/, '.wav')), path).toBe(true);
  });

  it('gives the hero a sequence for every action the engine names, each ending in a jump to a real frame', () => {
    const { sequence, framedef } = json('assets/anims/kid.json') as { sequence: Record<string, Cmd[]>; framedef: unknown[] };
    for (const name of engineActionNames()) expect(sequence[name], name).toBeDefined();
    for (const [name, list] of Object.entries(sequence)) {
      const last = list[list.length - 1]!;
      expect(last.cmd, name).toBe(255);
      const target = sequence[last.p1 as string];
      expect(target, `${name} → ${String(last.p1)}`).toBeDefined();
      // From the jump target the engine runs commands until a frame: one must come before any further jump.
      const rest = target!.slice(last.p2!);
      const frameAt = rest.findIndex((c) => c.cmd === 0);
      const jumpAt = rest.findIndex((c) => c.cmd === 255);
      expect(frameAt >= 0 && (jumpAt < 0 || frameAt < jumpAt), `${name} → ${String(last.p1)}[${last.p2}] reaches a frame`).toBe(true);
      for (const c of list) if (c.cmd === 0) expect((c.p1 as number) < framedef.length, `${name} frame ${String(c.p1)}`).toBe(true);
    }
    expect(sequence.climbstairs!.some((c) => c.cmd === 241)).toBe(true);
    expect(sequence.impale!.some((c) => c.cmd === 246)).toBe(true);
  });

  it('builds rooms of thirty tiles with a reachable exit and its opening event', () => {
    for (const n of [1, 2, 3]) {
      const level = json(`assets/maps/level${n}.json`);
      expect(level.room).toHaveLength(level.size.width * level.size.height);
      for (const room of level.room) expect(room.tile).toHaveLength(30);
      const exits = level.room.flatMap((r: { id: number; tile: { element: number }[] }) => r.tile.map((t, i) => ({ room: r.id, location: i + 1, element: t.element })).filter((t) => t.element === 17));
      expect(exits).toHaveLength(1);
      // An event opens the exit; it may name the exit's left half (Level.fireEvent moves to the right half).
      const opens = level.events.filter((e: { room: number; location: number }) => e.room === exits[0].room && [exits[0].location - 1, exits[0].location].includes(e.location));
      expect(opens.length, `level ${n} has an event that opens its exit`).toBe(1);
    }
  });

  it('draws atlases whose frames lie inside their image', () => {
    for (const [path, bytes] of files) {
      if (!path.startsWith('assets/gfx/') || !path.endsWith('.json')) continue;
      const atlas = JSON.parse(bytes.toString('utf8'));
      const png = files.get(path.replace(/\.json$/, '.png'))!;
      const width = png.readUInt32BE(16);
      const height = png.readUInt32BE(20);
      for (const [name, f] of Object.entries(atlas.frames) as [string, { frame: { x: number; y: number; w: number; h: number } }][]) {
        expect(f.frame.x + f.frame.w <= width && f.frame.y + f.frame.h <= height, `${path} ${name}`).toBe(true);
      }
    }
  });
});
