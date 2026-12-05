import { expect, test } from 'vitest';
import type { LevelData } from '@puzzlecave/core';
import { levelEntries } from './levels';

const level = (id: string) =>
  ({ id, name: id, width: 1, height: 1, tiles: [] }) as unknown as LevelData;

test('an entry carries the author label of its saved solution, none without an author line', () => {
  const facts = { best: { a: 10, b: 12 }, authors: { a: 'ABC+' }, proven: {}, solutions: {} };
  const out = levelEntries([level('a'), level('b')], facts);
  expect(out.a?.by).toBe('ABC+');
  expect(out.b?.best).toBe(12);
  expect(out.b).not.toHaveProperty('by');
});
