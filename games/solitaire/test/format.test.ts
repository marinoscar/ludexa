import { describe, expect, it } from 'vitest';
import { formatScore, formatTime } from '../src';

describe('formatScore', () => {
  it.each([
    ['standard', 0, '0'],
    ['standard', 6176, '6176'],
    ['vegas', -52, '\u221252 points'],
    ['vegas', 208, '+208 points'],
    ['vegas', 0, '0 points'],
    ['none', 10, ''],
    ['standard', null, ''],
  ] as const)('%s %s → %j', (mode, score, text) => {
    expect(formatScore(mode, score)).toBe(text);
  });
  it('never shows money', () => {
    for (const s of [-52, 0, 208]) expect(formatScore('vegas', s)).not.toMatch(/[$€£¥]|money|bet/i);
  });
});

describe('formatTime', () => {
  it.each([
    [0, '0:00'],
    [999, '0:00'],
    [1000, '0:01'],
    [65_500, '1:05'],
    [599_999, '9:59'],
    [3_600_000, '1:00:00'],
    [3_725_000, '1:02:05'],
    [-5, '0:00'],
    [Number.NaN, '0:00'],
  ])('%i ms → %s', (ms, text) => {
    expect(formatTime(ms)).toBe(text);
  });
});
