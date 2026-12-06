import { expect, test } from 'vitest';
import { BLOCKED_TRIGRAMS, isTrigramAllowed, setTrigramChar, turnTrigram } from './trigram';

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

test('one separator, . or -, in the middle or last position', () => {
  for (const ok of ['J.P', 'J-P', 'JP.', 'JP-']) expect(isTrigramAllowed(ok)).toBe(true);
  for (const bad of ['.JP', '-JP', 'J..', 'J.-', 'J-.', 'J--', '...', 'J P', 'J_P', 'j.p', '???']) {
    expect(isTrigramAllowed(bad)).toBe(false);
  }
});

test('the separated forms of blocked trigrams are refused', () => {
  for (const t of ['S.S', 'S-S', 'SS.', 'SS-', 'P.D', 'PD.', 'K.K', 'KK-', 'FU.', 'F-K']) {
    expect(BLOCKED_TRIGRAMS.has(t)).toBe(true);
    expect(isTrigramAllowed(t)).toBe(false);
  }
});

test('the entry cycles A-Z first, then . and - on the second and third, one separator at most', () => {
  expect(turnTrigram('ZBC', 0, 1)).toBe('ABC');
  expect(turnTrigram('ABC', 0, -1)).toBe('ZBC');
  expect(turnTrigram('AZC', 1, 1)).toBe('A.C');
  expect(turnTrigram('A.C', 1, 1)).toBe('A-C');
  expect(turnTrigram('A-C', 1, 1)).toBe('AAC');
  expect(turnTrigram('AAC', 1, -1)).toBe('A-C');
  expect(turnTrigram('ABZ', 2, 1)).toBe('AB.');
  expect(turnTrigram('AB-', 2, 1)).toBe('ABA');
  // the middle is a separator: the last skips them, and the other way round
  expect(turnTrigram('A.Z', 2, 1)).toBe('A.A');
  expect(turnTrigram('A.A', 2, -1)).toBe('A.Z');
  expect(turnTrigram('AZ.', 1, 1)).toBe('AA.');
  // a typed character: refused where it does not fit
  expect(setTrigramChar('ABC', 1, '.')).toBe('A.C');
  expect(setTrigramChar('ABC', 0, '.')).toBeUndefined();
  expect(setTrigramChar('A.C', 2, '-')).toBeUndefined();
  expect(setTrigramChar('ABC', 2, 'x')).toBe('ABX');
});
