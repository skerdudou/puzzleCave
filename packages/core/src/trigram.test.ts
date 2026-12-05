import { expect, test } from 'vitest';
import { BLOCKED_TRIGRAMS, isTrigramAllowed } from './trigram';

test('three capital letters are allowed', () => {
  expect(isTrigramAllowed('ABC')).toBe(true);
  for (const bad of ['abc', 'AB', 'ABCD', 'A1C', 'ÉTÉ', '']) {
    expect(isTrigramAllowed(bad)).toBe(false);
  }
});

test('blocked trigrams are refused', () => {
  for (const t of 'FDP NTM KKK SEX FUK NIK ASS PUT CUL PDS'.split(' ')) {
    expect(BLOCKED_TRIGRAMS.has(t)).toBe(true);
  }
  for (const t of BLOCKED_TRIGRAMS) expect(isTrigramAllowed(t)).toBe(false);
});
