import { contrastRatio } from '@ludexa/game-sdk';
import { describe, expect, it } from 'vitest';
import { APPEARANCE_KEYS, CARD_BACKS, DEFAULT_APPEARANCE, FELT, FOUR_COLOR, readAppearance, suitColor, TABLE_COLORS } from '../../src/view/appearance';

const settings = (values: Record<string, unknown>) => ({ get: <T,>(key: string, fallback: T): T => (key in values ? (values[key] as T) : fallback) });

describe('table colours', () => {
  it('offers at least three, the brand Felt first', () => {
    expect(TABLE_COLORS.length).toBeGreaterThanOrEqual(3);
    expect(TABLE_COLORS[0]).toMatchObject({ table: FELT.felt, bar: FELT.deepFelt });
    expect(new Set(TABLE_COLORS.map((t) => t.id)).size).toBe(TABLE_COLORS.length);
  });

  it.each(TABLE_COLORS.map((t) => [t.id, t] as const))('%s keeps the record\'s contrast (section 9, A6)', (_id, t) => {
    for (const ground of [t.table, t.bar]) {
      expect(contrastRatio(FELT.text, ground)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(FELT.muted, ground)).toBeGreaterThanOrEqual(4.5);
    }
    expect(contrastRatio(FELT.token, t.table)).toBeGreaterThanOrEqual(3);
    expect(contrastRatio(FELT.cardFace, t.table)).toBeGreaterThanOrEqual(3);
  });
});

describe('card backs', () => {
  it('offers at least three, the record\'s back first', () => {
    expect(CARD_BACKS.length).toBeGreaterThanOrEqual(3);
    expect(CARD_BACKS[0]).toMatchObject({ base: FELT.cardBack, ink: FELT.deepFelt });
  });

  it.each(CARD_BACKS.map((b) => [b.id, b] as const))('%s keeps its Card face outline visible on every table', (_id, b) => {
    // The outline separates the back from the table; the back itself also differs from the card face.
    expect(contrastRatio(FELT.cardFace, b.base)).toBeGreaterThanOrEqual(3);
  });
});

describe('suit colours', () => {
  it('is red and black by default (A2) and four colours on request (A3)', () => {
    expect(suitColor('H', false)).toBe(FELT.suitRed);
    expect(suitColor('D', false)).toBe(FELT.suitRed);
    expect(suitColor('S', false)).toBe(FELT.suitBlack);
    expect(suitColor('C', false)).toBe(FELT.suitBlack);
    expect(new Set((['C', 'D', 'H', 'S'] as const).map((s) => suitColor(s, true))).size).toBe(4);
  });

  it('keeps every suit colour at 4.5:1 on the card face', () => {
    for (const color of [...Object.values(FOUR_COLOR), FELT.suitRed, FELT.suitBlack]) {
      expect(contrastRatio(color, FELT.cardFace)).toBeGreaterThanOrEqual(4.5);
    }
  });
});

describe('readAppearance', () => {
  it('defaults with no settings', () => {
    expect(readAppearance(settings({}))).toEqual(DEFAULT_APPEARANCE);
  });

  it('reads the saved choices', () => {
    const a = readAppearance(
      settings({ [APPEARANCE_KEYS.table]: 'ocean', [APPEARANCE_KEYS.back]: 'ruby', [APPEARANCE_KEYS.fourColor]: true, [APPEARANCE_KEYS.leftHanded]: true }),
    );
    expect(a.table.id).toBe('ocean');
    expect(a.back.id).toBe('ruby');
    expect(a.fourColor).toBe(true);
    expect(a.leftHanded).toBe(true);
  });

  it('falls back to the default for an unknown or malformed value (recovery)', () => {
    const a = readAppearance(settings({ [APPEARANCE_KEYS.table]: 'plaid', [APPEARANCE_KEYS.back]: 42, [APPEARANCE_KEYS.fourColor]: 'yes', [APPEARANCE_KEYS.leftHanded]: 1 }));
    expect(a).toEqual(DEFAULT_APPEARANCE);
  });
});
