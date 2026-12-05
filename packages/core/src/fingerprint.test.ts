import { expect, test } from 'vitest';
import { fromAscii } from './ascii';
import { levelFingerprint } from './fingerprint';

const level = fromAscii(['#####', '#@.E#', '#####']);

test('8 lowercase hex characters', () => {
  expect(levelFingerprint(level)).toMatch(/^[0-9a-f]{8}$/);
});

test('name, author and thresholds do not count', () => {
  expect(levelFingerprint({ ...level, name: 'x', author: 'ABC', thresholds: {} })).toBe(
    levelFingerprint(level),
  );
});

test('one changed terrain cell changes it', () => {
  const terrain = [...level.terrain];
  terrain[6] = terrain[6] === 'wall' ? 'floor' : 'wall';
  expect(levelFingerprint({ ...level, terrain })).not.toBe(levelFingerprint(level));
});
