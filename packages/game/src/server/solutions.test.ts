import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import {
  bestAuthors,
  bestKnownMoves,
  provenOptima,
  readArchives,
  readSolutions,
} from './solutions';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
const levelsDir = () => {
  const d = mkdtempSync(join(tmpdir(), 'pc-solutions-'));
  dirs.push(d);
  return d;
};

test('archived solutions: their text by level id, in file name order, .sol files only', () => {
  const d = levelsDir();
  expect(readArchives(d)).toEqual({});
  const a = join(d, 'solutions', 'archive');
  mkdirSync(join(a, 'pc-02'), { recursive: true });
  mkdirSync(join(a, 'pc-01'), { recursive: true });
  writeFileSync(join(a, 'pc-01', '30-b.sol'), '# archived\n# by ABC 2026-11-23\nRR');
  writeFileSync(join(a, 'pc-01', '12-a.sol'), '# archived\nLL');
  writeFileSync(join(a, 'pc-01', 'notes.md'), 'x');
  writeFileSync(join(a, 'pc-02', '5-c.sol'), '# archived\nUU');
  expect(readArchives(d)).toEqual({
    'pc-01': ['# archived\nLL', '# archived\n# by ABC 2026-11-23\nRR'],
    'pc-02': ['# archived\nUU'],
  });
});

test('no solutions folder: none', () => {
  expect(readSolutions(levelsDir())).toEqual({});
});

test('the saved solutions by id; not the .prev.sol, the sub-folders or other files', () => {
  const d = levelsDir();
  const s = join(d, 'solutions');
  mkdirSync(join(s, 'gold'), { recursive: true });
  writeFileSync(join(s, 'pc-01.sol'), '# optimal (proven)\nRRDD');
  writeFileSync(join(s, 'pc-02.sol'), '# best known\nLLUU');
  writeFileSync(join(s, 'pc-02.prev.sol'), '# optimal (proven)\nLU');
  writeFileSync(join(s, 'gold', 'pc-01.sol'), 'RRDDLL');
  writeFileSync(join(s, 'notes.md'), 'x');
  expect(readSolutions(d)).toEqual({
    'pc-01': '# optimal (proven)\nRRDD',
    'pc-02': '# best known\nLLUU',
  });
});

test('proven optima: the moves of the solutions marked "# optimal (proven)" only', () => {
  const d = levelsDir();
  const s = join(d, 'solutions');
  mkdirSync(s, { recursive: true });
  writeFileSync(join(s, 'pc-01.sol'), '# optimal (proven)\r\nRRDD\r\nLU\r\n');
  writeFileSync(join(s, 'pc-02.sol'), '# best known — not proven optimal\nLLUU');
  writeFileSync(join(s, 'pc-03.prev.sol'), '# optimal (proven)\nLU');
  expect(provenOptima(d)).toEqual({ 'pc-01': 6 });
});

test('best known: the moves of every saved solution, proven optimal or not', () => {
  const d = levelsDir();
  const s = join(d, 'solutions');
  mkdirSync(s, { recursive: true });
  writeFileSync(join(s, 'pc-01.sol'), '# optimal (proven)\nRRDD');
  writeFileSync(join(s, 'pc-02.sol'), '# best known — not proven optimal\nLLUU\nRR');
  writeFileSync(join(s, 'pc-03.prev.sol'), '# optimal (proven)\nLU');
  expect(bestKnownMoves(d)).toEqual({ 'pc-01': 4, 'pc-02': 6 });
});

test('best authors: the # by trigram of the saved solutions that have one', () => {
  const d = levelsDir();
  const s = join(d, 'solutions');
  mkdirSync(s, { recursive: true });
  writeFileSync(join(s, 'pc-x.sol'), '# best known — not proven optimal\n# by ABC\nv1:AAAA\n');
  writeFileSync(join(s, 'pc-y.sol'), '# best known — not proven optimal\nv1:AAAA\n');
  writeFileSync(join(s, 'pc-z.sol'), '# optimal (proven)\n# by DEF optimized\nv1:AAAA\n');
  expect(bestAuthors(d)).toEqual({ 'pc-x': 'ABC', 'pc-z': 'DEF+' });
});

test('proven optima: a proven file with a # by line is still found', () => {
  const d = levelsDir();
  const s = join(d, 'solutions');
  mkdirSync(s, { recursive: true });
  writeFileSync(join(s, 'pc-x.sol'), '# optimal (proven)\n# by ABC\nRRDD\n');
  expect(provenOptima(d)).toEqual({ 'pc-x': 4 });
});

test('the repository: every level with a saved solution is there', () => {
  const real = readSolutions(join(__dirname, '../../../../levels'));
  expect(Object.keys(real).length).toBeGreaterThan(20);
  expect(real['pc-01']).toMatch(/^# /);
});
