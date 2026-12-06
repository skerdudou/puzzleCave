import { expect, test } from 'vitest';
import { formatSolution, parseMoves, type Chapter, type LevelData } from '@puzzlecave/core';
import { levelEntries } from './levels';
import { packEntries } from './testing';

const level = (id: string) =>
  ({ id, name: id, width: 1, height: 1, tiles: [] }) as unknown as LevelData;
const name = { en: 'x', fr: 'x' };
const facts = (over: Partial<Parameters<typeof levelEntries>[1]> = {}) => ({
  best: {},
  proven: {},
  solutions: {},
  ...over,
});

test("an entry carries its saved solution's author label and date, none without an author line", () => {
  const out = levelEntries(
    [level('a'), level('b'), level('c')],
    facts({
      best: { a: 10, b: 12, c: 14 },
      solutions: {
        a: '# best known\n# by ABC optimized 2026-11-23\nv1:AA\n',
        b: '# best known\nv1:AA\n',
        c: '# best known\n# by XYZ\nv1:AA\n',
      },
    }),
    [],
  );
  expect(out.a?.by).toBe('ABC+');
  expect(out.a?.bestAt).toBe(Date.UTC(2026, 10, 23));
  expect(out.b?.best).toBe(12);
  expect(out.b).not.toHaveProperty('by');
  expect(out.b).not.toHaveProperty('bestAt');
  // credited, undated
  expect(out.c?.by).toBe('XYZ');
  expect(out.c).not.toHaveProperty('bestAt');
});

test('an entry is ranked when its chapter has a ranking', () => {
  const chapters: Chapter[] = [
    { id: 'easy', name, unlockAfter: 0, levels: ['a'] },
    { id: 'hard', name, unlockAfter: 1, levels: ['b'], ranking: true },
    { id: 'off', name, unlockAfter: 1, levels: ['c'], ranking: false },
  ];
  const out = levelEntries([level('a'), level('b'), level('c'), level('d')], facts(), chapters);
  expect([out.a?.ranked, out.b?.ranked, out.c?.ranked, out.d?.ranked]).toEqual([
    false,
    true,
    false,
    false,
  ]);
});

test('archived solutions with an author line that win on the current layout are fixed rows', () => {
  const { entries } = packEntries();
  const pc04 = entries['pc-04']!;
  const saved = packEntries().solutions['pc-04']!;
  // pc-04's saved solution under another header
  const won = (header: string) =>
    `${header}\n${saved.split('\n').filter((l) => l.startsWith('v1:'))[0]}\n`;
  const lose = formatSolution(parseMoves('R'), '# archived\n# by LOS');
  const out = levelEntries(
    [pc04.level],
    facts({
      best: { 'pc-04': 100 },
      solutions: { 'pc-04': '# x\nv1:AA\n' },
      archives: {
        'pc-04': [
          won('# archived\n# by PFO 2026-11-13'),
          won('# archived\n# by ABC optimized'),
          won('# archived, no author'),
          lose,
          '# archived\n# by BAD\nv1:!!!!',
        ],
      },
    }),
    [],
  );
  const moves = pc04.best!;
  expect(out['pc-04']?.archived).toEqual([
    { moves, by: 'PFO', at: Date.UTC(2026, 10, 13) },
    { moves, by: 'ABC+', at: null },
  ]);
});

test("the repository's data: pc-44 lists PFO's archived 263, dated", () => {
  const { entries } = packEntries();
  expect(entries['pc-44']?.archived).toEqual([
    { moves: 263, by: 'PFO', at: Date.UTC(2026, 10, 23) },
  ]);
  expect(entries['pc-44']).toMatchObject({ by: 'PFO+', bestAt: Date.UTC(2026, 10, 23) });
  expect(entries['pc-04']).toMatchObject({ by: 'PFO', bestAt: Date.UTC(2026, 10, 13) });
  // an uncredited archive is no row
  expect(entries['pc-13']?.archived ?? []).toEqual([]);
});
