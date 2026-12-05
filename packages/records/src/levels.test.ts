import { expect, test } from 'vitest';
import type { Chapter, LevelData } from '@puzzlecave/core';
import { levelEntries } from './levels';

const level = (id: string) =>
  ({ id, name: id, width: 1, height: 1, tiles: [] }) as unknown as LevelData;
const name = { en: 'x', fr: 'x' };

test('an entry carries the author label of its saved solution, none without an author line', () => {
  const facts = { best: { a: 10, b: 12 }, authors: { a: 'ABC+' }, proven: {}, solutions: {} };
  const out = levelEntries([level('a'), level('b')], facts, []);
  expect(out.a?.by).toBe('ABC+');
  expect(out.b?.best).toBe(12);
  expect(out.b).not.toHaveProperty('by');
});

test('an entry is ranked when its chapter has a ranking', () => {
  const chapters: Chapter[] = [
    { id: 'easy', name, unlockAfter: 0, levels: ['a'] },
    { id: 'hard', name, unlockAfter: 1, levels: ['b'], ranking: true },
    { id: 'off', name, unlockAfter: 1, levels: ['c'], ranking: false },
  ];
  const facts = { best: {}, authors: {}, proven: {}, solutions: {} };
  const out = levelEntries([level('a'), level('b'), level('c'), level('d')], facts, chapters);
  expect([out.a?.ranked, out.b?.ranked, out.c?.ranked, out.d?.ranked]).toEqual([
    false,
    true,
    false,
    false,
  ]);
});
