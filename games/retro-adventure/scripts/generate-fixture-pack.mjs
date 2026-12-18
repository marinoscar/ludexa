#!/usr/bin/env node
/**
 * Generates the original fixture pack, shown to players as the *Practice pack* (#78): every file the legacy runtime
 * loads, made here from nothing but the public-domain engine code's own names.
 *
 *   node games/retro-adventure/scripts/generate-fixture-pack.mjs           # write fixtures/pack-original/
 *   node games/retro-adventure/scripts/generate-fixture-pack.mjs --check   # fail if the committed pack differs
 *
 * What it makes (all original, dedicated to the public domain under CC0 1.0):
 * - Flat, geometric art in the same atlas layout the engine reads: blocks for
 *   floors and walls, a lantern-shaped hero, plain doors and buttons.
 * - A 3×5 pixel bitmap font.
 * - Short synthesised tones (WAV) for every sound name the engine plays.
 * - Reduced animation tables: every sequence the engine names, each a few
 *   frames of simple motion. They make the game controllable, not faithful.
 * - Three small levels: a training room with a button and an exit, a spike
 *   hall, and a room with a gate, a loose floor tile, a potion and a torch.
 *
 * The restricted upstream assets are never read: names come from the vendored
 * code under vendor/princejs/upstream/src (The Unlicense).
 */
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';

const GAME = join(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = join(GAME, 'vendor/princejs/upstream/src');
const OUT = join(GAME, 'fixtures/pack-original');
export const PACK_FORMAT = 'ludexa-retro-pack/1';
export const PACK_ID = 'ludexa-practice';
export const PACK_VERSION = '1.0.0';

// ---------------------------------------------------------------- PNG and WAV

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (buf) => {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type, data) => {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
};

/** An RGBA canvas with rectangle drawing, encoded as PNG. */
class Bitmap {
  constructor(width, height) {
    this.width = width;
    this.height = height;
    this.data = Buffer.alloc(width * height * 4);
  }
  rect(x, y, w, h, [r, g, b, a = 255]) {
    for (let j = Math.max(0, y); j < Math.min(this.height, y + h); j++) {
      for (let i = Math.max(0, x); i < Math.min(this.width, x + w); i++) {
        const o = (j * this.width + i) * 4;
        this.data[o] = r;
        this.data[o + 1] = g;
        this.data[o + 2] = b;
        this.data[o + 3] = a;
      }
    }
  }
  png() {
    const raw = Buffer.alloc((this.width * 4 + 1) * this.height);
    for (let y = 0; y < this.height; y++) {
      raw[y * (this.width * 4 + 1)] = 0;
      this.data.copy(raw, y * (this.width * 4 + 1) + 1, y * this.width * 4, (y + 1) * this.width * 4);
    }
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(this.width, 0);
    ihdr.writeUInt32BE(this.height, 4);
    ihdr[8] = 8;
    ihdr[9] = 6;
    return Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      chunk('IHDR', ihdr),
      chunk('IDAT', deflateSync(raw, { level: 9 })),
      chunk('IEND', Buffer.alloc(0)),
    ]);
  }
}

/** A mono 8-bit WAV of a short tone that falls in pitch (deterministic). */
function tone(seed, ms = 140) {
  const rate = 8000;
  const n = Math.round((rate * ms) / 1000);
  const pcm = Buffer.alloc(n);
  const base = 220 + (seed % 12) * 55;
  for (let i = 0; i < n; i++) {
    const t = i / rate;
    const env = 1 - i / n;
    const f = base * (1 - 0.3 * (i / n));
    pcm[i] = Math.round(128 + 40 * env * Math.sin(2 * Math.PI * f * t));
  }
  const h = Buffer.alloc(44);
  h.write('RIFF', 0);
  h.writeUInt32LE(36 + n, 4);
  h.write('WAVE', 8);
  h.write('fmt ', 12);
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20);
  h.writeUInt16LE(1, 22);
  h.writeUInt32LE(rate, 24);
  h.writeUInt32LE(rate, 28);
  h.writeUInt16LE(1, 32);
  h.writeUInt16LE(8, 34);
  h.write('data', 36);
  h.writeUInt32LE(n, 40);
  return Buffer.concat([h, pcm]);
}

// ------------------------------------------------------------------ the font

/** An original 3×5 pixel font: digits, capitals and a little punctuation. */
const GLYPHS = {
  A: '010101111101101', B: '110101110101110', C: '011100100100011', D: '110101101101110', E: '111100110100111',
  F: '111100110100100', G: '011100101101011', H: '101101111101101', I: '111010010010111', J: '001001001101010',
  K: '101101110101101', L: '100100100100111', M: '101111111101101', N: '110101101101101', O: '010101101101010',
  P: '110101110100100', Q: '010101101110011', R: '110101110101101', S: '011100010001110', T: '111010010010010',
  U: '101101101101111', V: '101101101101010', W: '101101111111101', X: '101101010101101', Y: '101101010010010',
  Z: '111001010100111', 0: '111101101101111', 1: '010110010010111', 2: '110001010100111', 3: '110001010001110',
  4: '101101111001001', 5: '111100110001110', 6: '011100111101111', 7: '111001010010010', 8: '111101111101111',
  9: '111101111001110', '.': '000000000000010', ',': '000000000010100', '!': '010010010000010', '?': '110001010000010',
  ':': '000010000010000', '-': '000000111000000', "'": '010010000000000', '(': '001010010010001', ')': '100010010010100',
  '/': '001001010100100', '+': '000010111010000', '%': '101001010100101',
};
const SCALE = 2; // glyphs are drawn 6×10 so the 16-pixel text the engine asks for stays legible

function font() {
  const codes = Array.from({ length: 95 }, (_, i) => 32 + i);
  const cell = { w: 3 * SCALE + 2, h: 5 * SCALE + 2 };
  const perRow = 16;
  const bmp = new Bitmap(perRow * cell.w, Math.ceil(codes.length / perRow) * cell.h);
  const chars = [];
  codes.forEach((code, i) => {
    const ch = String.fromCharCode(code);
    const pattern = GLYPHS[ch.toUpperCase()] ?? (ch === ' ' ? '0'.repeat(15) : '111101101101111');
    const ox = (i % perRow) * cell.w;
    const oy = Math.floor(i / perRow) * cell.h;
    for (let p = 0; p < 15; p++) if (pattern[p] === '1') bmp.rect(ox + 1 + (p % 3) * SCALE, oy + 1 + Math.floor(p / 3) * SCALE, SCALE, SCALE, [255, 255, 255]);
    chars.push(`<char id="${code}" x="${ox}" y="${oy}" width="${cell.w}" height="${cell.h}" xoffset="0" yoffset="0" xadvance="${cell.w}" page="0" chnl="15"/>`);
  });
  const fnt = `<?xml version="1.0"?>
<font>
  <info face="Ludexa Practice" size="${cell.h}" bold="0" italic="0" charset="" unicode="1" stretchH="100" smooth="0" aa="1" padding="0,0,0,0" spacing="0,0"/>
  <common lineHeight="${cell.h}" base="${cell.h - 1}" scaleW="${bmp.width}" scaleH="${bmp.height}" pages="1" packed="0"/>
  <pages><page id="0" file="prince_0.png"/></pages>
  <chars count="${chars.length}">
    ${chars.join('\n    ')}
  </chars>
</font>
`;
  return { png: bmp.png(), fnt };
}

// ---------------------------------------------------------------- the atlases

/** Draws regions on one bitmap and maps frame names onto them. */
function atlas(regions, names, pick) {
  let x = 0;
  const placed = {};
  const height = Math.max(...Object.values(regions).map((r) => r.h));
  const width = Object.values(regions).reduce((n, r) => n + r.w + 1, 0);
  const bmp = new Bitmap(width, height);
  for (const [key, r] of Object.entries(regions)) {
    placed[key] = { x, y: 0, w: r.w, h: r.h };
    for (const [dx, dy, w, h, color] of r.draw) bmp.rect(x + dx, dy, w, h, color);
    x += r.w + 1;
  }
  const frames = {};
  for (const name of [...new Set(names)].sort()) {
    const p = placed[pick(name)];
    frames[name] = {
      frame: { x: p.x, y: p.y, w: p.w, h: p.h },
      rotated: false,
      trimmed: false,
      spriteSourceSize: { x: 0, y: 0, w: p.w, h: p.h },
      sourceSize: { w: p.w, h: p.h },
    };
  }
  return {
    png: bmp.png(),
    json: { frames, meta: { app: 'ludexa practice pack generator', image: 'atlas.png', format: 'RGBA8888', size: { w: width, h: height }, scale: '1' } },
  };
}

const C = {
  stone: [96, 104, 120],
  stoneDark: [64, 70, 84],
  floor: [176, 148, 108],
  floorEdge: [120, 96, 66],
  hero: [236, 232, 214],
  heroAccent: [48, 160, 200],
  guard: [200, 72, 64],
  door: [40, 34, 30],
  gold: [232, 196, 72],
  red: [220, 60, 60],
  green: [60, 180, 90],
  blue: [60, 90, 200],
  night: [18, 22, 44],
  clear: [0, 0, 0, 0],
};

const actorRegions = (body) => ({
  body: {
    w: 14,
    h: 40,
    draw: [
      [4, 0, 6, 8, C.hero],
      [2, 8, 10, 20, body],
      [3, 28, 3, 12, body],
      [8, 28, 3, 12, body],
    ],
  },
  low: { w: 18, h: 22, draw: [[0, 4, 18, 18, body]] },
  dot: { w: 6, h: 6, draw: [[0, 0, 6, 6, body]] },
});

const range = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => from + i);

function tileAtlas(key, tint) {
  const regions = {
    empty: { w: 32, h: 63, draw: [] },
    floor: { w: 32, h: 63, draw: [[0, 53, 32, 6, C.floor], [0, 59, 32, 4, C.floorEdge]] },
    wall: { w: 32, h: 63, draw: [[0, 0, 32, 63, tint], [0, 20, 32, 2, C.stoneDark], [0, 41, 32, 2, C.stoneDark], [15, 0, 2, 20, C.stoneDark]] },
    pillar: { w: 32, h: 63, draw: [[10, 0, 12, 55, tint], [0, 53, 32, 6, C.floor], [0, 59, 32, 4, C.floorEdge]] },
    button: { w: 32, h: 63, draw: [[0, 53, 32, 6, C.floor], [0, 59, 32, 4, C.floorEdge], [8, 50, 16, 3, C.gold]] },
    spikes: { w: 32, h: 63, draw: [[0, 53, 32, 6, C.floor], [0, 59, 32, 4, C.floorEdge], [4, 40, 3, 13, C.hero], [14, 40, 3, 13, C.hero], [24, 40, 3, 13, C.hero]] },
    exit: { w: 32, h: 63, draw: [[0, 53, 32, 6, C.floor], [0, 59, 32, 4, C.floorEdge], [0, 0, 32, 6, tint], [0, 0, 4, 53, tint], [28, 0, 4, 53, tint]] },
    door: { w: 24, h: 46, draw: [[0, 0, 24, 46, C.door], [0, 0, 24, 3, C.gold]] },
    gate: { w: 8, h: 50, draw: [[0, 0, 2, 50, C.stoneDark], [6, 0, 2, 50, C.stoneDark], [0, 10, 8, 2, C.stoneDark], [0, 30, 8, 2, C.stoneDark]] },
    item: { w: 10, h: 12, draw: [[2, 0, 6, 12, C.gold]] },
  };
  const names = [];
  for (const e of range(0, 32)) {
    names.push(`${key}_${e}`, `${key}_${e}_fg`, `${key}_${e}_down`);
    for (const m of range(0, 9)) names.push(`${key}_${e}_${m}`, `${key}_${e}_${m}_fg`, `${key}_${e}_${m}_low`, `${key}_${e}_${m}_fg_low`);
  }
  names.push(`${key}_13_mirror`, `${key}_13_fg_mirror`, `${key}_13_mirror_cover`, `${key}_22_bright`);
  for (const m of range(0, 9)) names.push(`${key}_10_fg_${m}`);
  for (const m of range(0, 15)) names.push(`${key}_wall_${m}`);
  for (const s of range(0, 12)) names.push(`${key}_chopper_${s}`, `${key}_chopper_${s}_fg`);
  for (const s of range(1, 8)) names.push(`${key}_loose_${s}`);
  for (const t of ['WW', 'WS', 'SW', 'SS']) for (const s of range(0, 80)) names.push(`${t}_${s}`);
  names.push(`${key}_door`, `${key}_door_fg`, `${key}_falling`, `${key}_gate`, `${key}_gate_fg`, `${key}_wall_0`);
  const pick = (name) => {
    if (/^(WW|WS|SW|SS)_/.test(name) || name.startsWith(`${key}_wall`) || name.startsWith(`${key}_20`)) return 'wall';
    if (name === `${key}_door`) return 'door';
    if (name === `${key}_gate`) return 'gate';
    // Potion bottles and the sword are drawn over a floor tile.
    if (new RegExp(`^${key}_10_fg_\\d+$`).test(name) || new RegExp(`^${key}_22_\\d+$`).test(name)) return 'item';
    if (/_fg|_mirror|_door_fg|_gate_fg/.test(name)) return 'empty';
    const e = Number(name.slice(key.length + 1).split('_')[0]);
    if (name.includes('chopper')) return 'pillar';
    if (e === 0 || e === 32) return 'empty';
    if ([3, 8, 9, 25, 26].includes(e)) return 'pillar';
    if ([5, 6, 15].includes(e)) return 'button';
    if (e === 2) return 'spikes';
    if ([16, 17].includes(e)) return 'exit';
    return 'floor';
  };
  return atlas(regions, names, pick);
}

function actorAtlas(key, color, frameCount = key === 'kid' ? 241 : 60) {
  const names = range(0, frameCount - 1).flatMap((n) => (key === 'kid' ? [`${key}-${n}`, `${key}-${n}r`] : [`${key}-${n}`]));
  const low = new Set([...range(107, 112), ...range(185, 190)]);
  return atlas(actorRegions(color), names, (name) => (low.has(Number(name.split('-').pop().replace('r', ''))) ? 'low' : 'body'));
}

function generalAtlas() {
  const regions = {
    heart: { w: 6, h: 6, draw: [[0, 1, 6, 4, C.red], [1, 0, 1, 1, C.red], [4, 0, 1, 1, C.red], [2, 5, 2, 1, C.red]] },
    emptyheart: { w: 6, h: 6, draw: [[0, 1, 6, 1, C.red], [0, 4, 6, 1, C.red], [0, 1, 1, 4, C.red], [5, 1, 1, 4, C.red]] },
    flame: { w: 8, h: 14, draw: [[2, 2, 4, 10, C.gold], [3, 0, 2, 4, C.red]] },
    bubble: { w: 4, h: 4, draw: [[0, 0, 4, 4, C.blue]] },
    splash: { w: 16, h: 10, draw: [[0, 2, 16, 6, C.red]] },
    blade: { w: 20, h: 3, draw: [[0, 1, 20, 1, C.hero]] },
    clock: { w: 10, h: 16, draw: [[0, 0, 10, 16, C.gold]] },
  };
  const names = ['kid-live', 'kid-emptylive', 'guard-live', 'guard-emptylive'];
  for (const n of range(1, 9)) names.push(`fire_${n}`);
  for (const n of range(1, 7)) for (const c of ['red', 'blue', 'green', '0', '1', '2']) names.push(`bubble_${n}_${c}`);
  for (const n of range(1, 3)) names.push(`clocksand0${n}`);
  for (const n of range(1, 7)) names.push(`clock0${n}`);
  for (const a of ['kid', 'guard', 'guard-1', 'guard-2', 'guard-3', 'guard-4', 'guard-5', 'guard-6', 'guard-7', 'fatguard', 'jaffar', 'skeleton', 'shadow']) names.push(`${a}-splash`, `${a}-live`, `${a}-emptylive`);
  for (const n of range(0, 50)) names.push(`sword${n}`);
  for (const n of range(0, 12)) names.push(`chopper-blood_${n}`);
  const pick = (name) => {
    if (name.endsWith('-emptylive')) return 'emptyheart';
    if (name.endsWith('-live')) return 'heart';
    if (name.startsWith('fire_')) return 'flame';
    if (name.startsWith('bubble_')) return 'bubble';
    if (name.startsWith('clock')) return 'clock';
    if (name.startsWith('sword')) return 'blade';
    return 'splash';
  };
  return atlas(regions, names, pick);
}

function screenAtlas(names) {
  const regions = {
    screen: { w: 320, h: 200, draw: [[0, 0, 320, 200, C.night], [0, 150, 320, 50, C.stoneDark], [150, 60, 20, 90, C.stone]] },
    banner: { w: 200, h: 20, draw: [[0, 0, 200, 20, C.clear]] },
    piece: { w: 40, h: 60, draw: [[0, 0, 40, 60, C.stone]] },
    star: { w: 2, h: 2, draw: [[0, 0, 2, 2, C.hero]] },
  };
  const pick = (name) => {
    if (/^star/.test(name)) return 'star';
    if (['presents', 'author', 'credits', 'in_the_absence', 'marry_jaffar', 'the_tyrant'].includes(name)) return 'banner';
    if (/pillar|bed/.test(name)) return 'piece';
    return 'screen';
  };
  return atlas(regions, names, pick);
}

// ------------------------------------------------------------ the animations

const F = (p1) => ({ cmd: 0, p1 });
const ACT = (p1) => ({ cmd: 249, p1 });
const CHX = (p1) => ({ cmd: 251, p1 });
const GOTO = (p1, p2 = 1) => ({ cmd: 255, p1, p2 });
const ABOUTFACE = { cmd: 254 };
const NEXTLEVEL = { cmd: 241 };
const DIE = { cmd: 246 };
/** A death: the engine's die command reports it, then the body stays down. */
const dying = () => [ACT(0), F(185), DIE, F(186)];

/** A sequence: an action code, frames with forward steps, then where it goes. */
const seq = (code, frames, next) => {
  const out = [ACT(code)];
  for (const [frame, dx = 0] of frames) {
    if (dx) out.push(CHX(dx));
    out.push(F(frame));
  }
  out.push(GOTO(next[0], next[1] ?? 1));
  return out;
};
/** A sequence that stays on its last frame (`finalize` adds the loop). */
const hold = (code, frames) => {
  const out = [ACT(code)];
  for (const [frame, dx = 0] of frames) {
    if (dx) out.push(CHX(dx));
    out.push(F(frame));
  }
  return out;
};

/** Every action the engine names (from the vendored code), so none is missing. */
export function engineActionNames() {
  const names = new Set();
  for (const file of walk(SRC)) {
    const text = readFileSync(file, 'utf8');
    for (const m of text.matchAll(/action\s*(?:===|!==|=)\s*"([a-z0-9_]+)"/gi)) names.add(m[1]);
    for (const m of text.matchAll(/\[((?:\s*"[a-z0-9_]+"\s*,?)+)\]\.includes\(this\.action\)/gi)) for (const n of m[1].matchAll(/"([a-z0-9_]+)"/gi)) names.add(n[1]);
  }
  for (const n of range(1, 14)) names.add(`step${n}`);
  return [...names].sort();
}

/** Every sequence must end in a jump: a hold loops on its last frame. */
function finalize(sequence) {
  for (const [name, list] of Object.entries(sequence)) {
    if (list[list.length - 1].cmd === 255) continue;
    const last = list.map((c) => c.cmd).lastIndexOf(0);
    list.push(GOTO(name, last));
  }
  return sequence;
}

function kidAnims() {
  const sequence = {
    stand: seq(0, [[15]], ['stand']),
    startrun: seq(1, [[1, 1], [2, 1], [3, 2], [4, 2], [5, 2], [6, 3]], ['running']),
    running: seq(1, [[7, 3], [8, 3], [9, 3], [10, 3], [11, 3], [12, 3]], ['running']),
    runstop: seq(0, [[13, 2], [14, 1]], ['stand']),
    runturn: [ACT(1), F(13), ABOUTFACE, F(44), F(45), GOTO('running')],
    turn: [ACT(7), ABOUTFACE, F(45), F(46), F(47), F(48), GOTO('stand')],
    turnrun: seq(1, [[48, 1], [6, 2]], ['running']),
    runjump: seq(1, [[34, 4], [35, 4], [36, 4], [37, 4], [38, 3]], ['running']),
    standjump: seq(0, [[16, 2], [17, 3], [18, 3], [19, 3], [20, 3], [21, 2], [22, 1]], ['stand']),
    jumpup: seq(0, [[67], [68], [69], [70]], ['stand']),
    highjump: seq(0, [[67], [68], [69], [70]], ['stand']),
    superhighjump: seq(0, [[67], [68], [69], [70]], ['stand']),
    stoop: hold(0, [[107], [108], [109]]),
    standup: seq(0, [[110], [111], [112]], ['stand']),
    crawl: seq(0, [[109, 2]], ['stoop', 3]),
    climbstairs: [ACT(0), F(217), F(218), F(219), F(220), NEXTLEVEL, F(221), GOTO('climbstairs', 6)],
    freefall: hold(4, [[106]]),
    softland: seq(0, [[107]], ['stand']),
    medland: seq(0, [[108], [109]], ['stand']),
    impale: dying(),
    halve: dying(),
    dropdead: dying(),
    stabkill: dying(),
    falldead: dying(),
    drinkpotion: seq(0, [[191], [192], [193]], ['stand']),
    pickupsword: seq(0, [[229], [230]], ['stand']),
    bump: seq(5, [[41]], ['stand']),
  };
  for (const n of range(1, 14)) sequence[`step${n}`] = seq(0, [[121, Math.max(1, Math.round(n / 2))], [122, Math.ceil(n / 2)]], ['stand']);
  sequence.step = sequence.step11;
  for (const name of engineActionNames()) if (!sequence[name]) sequence[name] = seq(0, [[15]], ['stand']);
  finalize(sequence);
  const framedef = range(0, 240).map((n) => {
    const airborne = (n >= 16 && n <= 22) || (n >= 34 && n <= 38) || (n >= 67 && n <= 70) || n === 106;
    // fdy lifts the 40-pixel figure so its feet meet the practice floor's top edge.
    return { fdx: 0, fdy: -15, fcheck: airborne ? '00' : '40' };
  });
  return { sequence, framedef };
}

function simpleAnims(frames = 60) {
  const sequence = {};
  for (const name of engineActionNames()) sequence[name] = seq(0, [[1]], ['stand']);
  sequence.stand = seq(0, [[1]], ['stand']);
  const framedef = range(0, frames - 1).map(() => ({ fdx: 0, fdy: 0, fcheck: '40' }));
  return { sequence, framedef };
}

// ----------------------------------------------------------------- the levels

const T = { space: 0, floor: 1, spikes: 2, pillar: 3, gate: 4, potion: 10, loose: 11, raise: 15, exitL: 16, exitR: 17, torch: 19, wall: 20 };
const tile = (element, modifier = 0) => ({ element, modifier });
/** A room from three ten-character rows: . space, _ floor, # wall, ^ spikes, b raise button, [ ] exit, t torch, g gate, l loose tile, p potion. */
function room(id, rows, modifiers = {}) {
  const map = { '.': T.space, _: T.floor, '#': T.wall, '^': T.spikes, b: T.raise, '[': T.exitL, ']': T.exitR, t: T.torch, '|': T.pillar, g: T.gate, l: T.loose, p: T.potion };
  const tiles = rows.join('').split('').map((c, i) => tile(map[c], modifiers[i + 1] ?? 0));
  if (tiles.length !== 30) throw new Error(`room ${id} must have 30 tiles`);
  return { id, tile: tiles };
}

function levels() {
  // Locations are 1-based, row-major, ten per row.
  const training = {
    number: 1,
    name: 'Training room',
    type: 0,
    size: { width: 2, height: 1 },
    room: [
      room(1, ['##########', '..........', '___t__b___'], { 27: 0 }),
      room(2, ['##########', '..........', '_______[]#'], {}),
    ],
    events: [{ room: 2, location: 28, next: false }],
    prince: { room: 1, location: 22, direction: 1, turn: false },
    guards: [],
  };
  const spikes = {
    number: 2,
    name: 'Spike hall',
    type: 1,
    size: { width: 2, height: 1 },
    room: [
      room(1, ['##########', '..........', '__b__^^___'], {}),
      room(2, ['##########', '..........', '_______[]#'], {}),
    ],
    events: [{ room: 2, location: 28, next: false }],
    prince: { room: 1, location: 21, direction: 1, turn: false },
    guards: [],
  };
  const objects = {
    number: 3,
    name: 'Gate room',
    type: 0,
    size: { width: 1, height: 1 },
    // Potion modifier 1 restores health; the button (location 23) raises the gate (29), then
    // opens the exit (27–28), which comes before the gate: the practice gate's drawing makes
    // the engine treat its whole tile as a wall even when raised (#82), so it is shown, not crossed.
    room: [room(1, ['##########', '..........', '__b_p_[]gl'], { 25: 1 })],
    events: [
      { room: 1, location: 29, next: true },
      { room: 1, location: 27, next: false },
    ],
    prince: { room: 1, location: 21, direction: 1, turn: false },
    guards: [],
  };
  return [training, spikes, objects];
}

// ------------------------------------------------------------------ assemble

function* walk(dir) {
  for (const e of readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
    const p = join(dir, e.name);
    if (e.isDirectory()) yield* walk(p);
    else yield p;
  }
}

/** Every sound name the engine loads, with the path it asks for. */
export function engineSounds() {
  const sounds = new Map();
  for (const file of walk(SRC)) {
    for (const m of readFileSync(file, 'utf8').matchAll(/load\.audio\("([A-Za-z0-9_]+)",\s*"([^"]+)"\)/g)) sounds.set(m[2], m[1]);
  }
  return sounds;
}

const json = (value) => Buffer.from(`${JSON.stringify(value)}\n`);

export function buildPack() {
  const files = new Map();
  const { png, fnt } = font();
  files.set('assets/font/prince_0.png', png);
  files.set('assets/font/prince.fnt', Buffer.from(fnt));

  const actors = {
    kid: C.heroAccent,
    princess: C.gold,
    vizier: [120, 60, 160],
    mouse: C.hero,
    'guard-1': C.guard,
    'guard-2': C.guard,
    'guard-3': C.guard,
    'guard-4': C.guard,
    'guard-5': C.guard,
    'guard-6': C.guard,
    'guard-7': C.guard,
    fatguard: C.guard,
    jaffar: [150, 40, 120],
    skeleton: C.hero,
    shadow: [30, 30, 30],
  };
  for (const [key, color] of Object.entries(actors)) {
    const a = actorAtlas(key, color);
    files.set(`assets/gfx/${key}.png`, a.png);
    files.set(`assets/gfx/${key}.json`, json(a.json));
  }
  for (const [key, tint] of [['dungeon', C.stone], ['palace', [110, 120, 150]]]) {
    const a = tileAtlas(key, tint);
    files.set(`assets/gfx/${key}.png`, a.png);
    files.set(`assets/gfx/${key}.json`, json(a.json));
  }
  const general = generalAtlas();
  files.set('assets/gfx/general.png', general.png);
  files.set('assets/gfx/general.json', json(general.json));
  const sword = atlas({ blade: { w: 20, h: 3, draw: [[0, 1, 20, 1, C.hero]] } }, range(0, 50).map((n) => `sword${n}`), () => 'blade');
  files.set('assets/gfx/sword.png', sword.png);
  files.set('assets/gfx/sword.json', json(sword.json));
  const title = screenAtlas(['main_background', 'presents', 'author', 'prince', 'in_the_absence', 'the_tyrant', 'marry_jaffar', 'credits']);
  files.set('assets/gfx/title.png', title.png);
  files.set('assets/gfx/title.json', json(title.json));
  const cutscene = screenAtlas(['room', 'room_bed', 'room_pillar', ...range(0, 3).map((n) => `star${n}`)]);
  files.set('assets/gfx/cutscene.png', cutscene.png);
  files.set('assets/gfx/cutscene.json', json(cutscene.json));
  const cover = new Bitmap(320, 200);
  cover.rect(0, 0, 320, 200, C.night);
  files.set('assets/gfx/cover.png', cover.png());

  files.set('assets/anims/kid.json', json(kidAnims()));
  for (const key of ['fighter', 'princess', 'shadow', 'vizier', 'mouse']) files.set(`assets/anims/${key}.json`, json(simpleAnims()));
  files.set('assets/anims/sword.json', json({ swordtab: range(0, 50).map((id) => ({ id, dx: 0, dy: 0 })) }));

  let i = 0;
  for (const [path] of engineSounds()) files.set(path.replace(/\.mp3$/, '.wav'), tone(i++));

  for (const level of levels()) files.set(`assets/maps/level${level.number}.json`, json(level));

  const list = [...files.keys()].sort();
  const manifest = {
    format: PACK_FORMAT,
    contentPackId: PACK_ID,
    contentVersion: PACK_VERSION,
    title: 'Practice pack',
    kind: 'practice',
    license: 'CC0-1.0',
    notice: 'Original content made by games/retro-adventure/scripts/generate-fixture-pack.mjs. Not the classic game: small levels for learning the controls and for tests.',
    levels: levels().map((l) => ({ number: l.number, name: l.name })),
    files: list.map((path) => ({ path, bytes: files.get(path).length, sha256: createHash('sha256').update(files.get(path)).digest('hex') })),
  };
  files.set('pack.json', Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`));
  return files;
}

export function writePack(files, out = OUT) {
  rmSync(out, { recursive: true, force: true });
  for (const [path, bytes] of files) {
    mkdirSync(dirname(join(out, path)), { recursive: true });
    writeFileSync(join(out, path), bytes);
  }
}

export function stalePaths(files, out = OUT) {
  const stale = [];
  const present = existsSync(out) ? [...walk(out)].map((p) => relative(out, p).split(sep).join('/')) : [];
  for (const [path, bytes] of files) {
    if (!existsSync(join(out, path)) || !readFileSync(join(out, path)).equals(bytes)) stale.push(path);
  }
  for (const path of present) if (!files.has(path)) stale.push(path);
  return stale;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const files = buildPack();
  if (process.argv.includes('--check')) {
    const stale = stalePaths(files);
    if (stale.length > 0) {
      console.error(`The fixture pack is out of date (${stale.length} files, e.g. ${stale.slice(0, 3).join(', ')}). Run: node games/retro-adventure/scripts/generate-fixture-pack.mjs`);
      process.exit(1);
    }
    console.log(`The fixture pack is reproducible: ${files.size} files.`);
  } else {
    writePack(files);
    const bytes = [...files.values()].reduce((n, b) => n + b.length, 0);
    console.log(`Wrote the fixture pack (Practice pack): ${files.size} files, ${(bytes / 1024).toFixed(0)} KiB.`);
  }
}
