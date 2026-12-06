import { expect, test } from 'vitest';
import { formatMoves, parseMoves } from './replay';
import {
  authorLabel,
  carryAuthor,
  withOptimizedAuthor,
  decodeMoves,
  encodeMoves,
  formatSolution,
  parseSolution,
  solutionAuthor,
  solutionToLetters,
} from './solutionFile';

test('moves encoded and decoded back, of any length', () => {
  for (const letters of ['', 'U', 'DL', 'RRR', 'UDLRUDLRL', 'R'.repeat(1301)]) {
    const moves = parseMoves(letters);
    const line = encodeMoves(moves);
    expect(line.startsWith('v1:')).toBe(true);
    expect(line).toMatch(/^v1:[A-Za-z0-9_-]*$/);
    expect(decodeMoves(line)).toEqual(moves);
  }
});

test('4 bits a move: two moves a byte, about 1.33 characters a move', () => {
  expect(encodeMoves(parseMoves('R'.repeat(300))).length).toBe(3 + 200);
});

test('an encoded file is not letters: the replay import cannot read it', () => {
  const text = formatSolution(parseMoves('RRDDLLUU'), '# optimal (proven)');
  expect(text.split('\n')[0]).toBe('# optimal (proven)');
  expect(() => parseMoves(text)).toThrow();
});

test('a solution file: comments skipped, encoded or letters (written by hand)', () => {
  const moves = parseMoves('RRDDL');
  expect(parseSolution(formatSolution(moves, '# best known'))).toEqual(moves);
  expect(parseSolution('# by hand\nRRD\nDL\n')).toEqual(moves);
});

test('readable: the encoded line shown as letters, the header kept', () => {
  const moves = parseMoves('UUDDLRLR');
  expect(solutionToLetters(formatSolution(moves, '# optimal (proven)'))).toBe(
    `# optimal (proven)\n${formatMoves(moves).trimEnd()}\n`,
  );
});

test('a damaged line is refused', () => {
  expect(() => decodeMoves('v1:@@')).toThrow(/invalid character/);
  expect(() => decodeMoves('RRR')).toThrow(/not encoded/);
  // one character too many: cut short
  expect(() => decodeMoves(`${encodeMoves(parseMoves('RRRRRR'))}A`)).toThrow(/cut short/);
  // the padding code in a move's place
  expect(() => decodeMoves('v1:8w')).toThrow(/unknown move code/);
  // a code no move has yet (5)
  expect(() => decodeMoves('v1:VQ')).toThrow(/unknown move code/);
});

test('the author of a solution file: its "# by" line', () => {
  expect(solutionAuthor('# optimal (proven)\n# by ABC\nv1:AAAA\n')).toEqual({
    by: 'ABC',
    optimized: false,
  });
  expect(solutionAuthor('# optimal (proven)\nv1:AAAA\n')).toBeUndefined();
  expect(solutionAuthor('# optimal (proven)\r\n# by ABC\r\nv1:AAAA\r\n')).toEqual({
    by: 'ABC',
    optimized: false,
  });
  expect(solutionAuthor('# optimal (proven)\n# by ABC optimized\nv1:AAAA\n')).toEqual({
    by: 'ABC',
    optimized: true,
  });
  // initials with a separator, as the game accepts them
  expect(solutionAuthor('# 9 moves\n# by J.P optimized\nv1:AAAA\n')).toEqual({
    by: 'J.P',
    optimized: true,
  });
  expect(solutionAuthor('# 9 moves\n# by JP-\nv1:AAAA\n')?.by).toBe('JP-');
  expect(solutionAuthor('# 9 moves\n# by .JP\nv1:AAAA\n')).toBeUndefined();
});

test('authorLabel: ABC, or ABC+ when optimized', () => {
  expect(authorLabel({ by: 'ABC', optimized: false })).toBe('ABC');
  expect(authorLabel({ by: 'ABC', optimized: true })).toBe('ABC+');
});

test('solutionAuthor reads the date after the initials', () => {
  expect(solutionAuthor('# 9 moves\n# by PFO 2026-11-13\nv1:AAAA\n')).toEqual({
    by: 'PFO',
    optimized: false,
    date: '2026-11-13',
  });
  expect(solutionAuthor('# 9 moves\r\n# by J.P optimized 2026-11-23\r\nv1:AAAA\r\n')).toEqual({
    by: 'J.P',
    optimized: true,
    date: '2026-11-23',
  });
  // a date of another shape makes no author line
  expect(solutionAuthor('# 9 moves\n# by PFO 13/11/2026\nv1:AAAA\n')).toBeUndefined();
});

test('solutionAuthor rejects an impossible date: no author line', () => {
  for (const date of ['2026-13-45', '2026-02-30', '2026-00-10', '2026-04-31'])
    expect(solutionAuthor(`# 9 moves\n# by PFO ${date}\nv1:AAAA\n`)).toBeUndefined();
  expect(solutionAuthor('# 9 moves\n# by PFO 2028-02-29\nv1:AAAA\n')?.date).toBe('2028-02-29');
  expect(solutionAuthor('# 9 moves\n# by PFO\nv1:AAAA\n')).toEqual({ by: 'PFO', optimized: false });
});

test('withOptimizedAuthor: credits an improvement to the previous author, dated today', () => {
  const today = new Date(Date.UTC(2026, 11, 6, 15));
  const next = formatSolution(parseMoves('RRDD'), '# optimal (proven)');
  const credited = formatSolution(
    parseMoves('RRDD'),
    '# optimal (proven)\n# by ABC optimized 2026-12-06',
  );
  expect(withOptimizedAuthor('# 9 moves\n# by ABC\nv1:AAAA\n', next, today)).toBe(credited);
  expect(
    withOptimizedAuthor('# 9 moves\n# by ABC optimized 2026-01-02\nv1:AAAA\n', next, today),
  ).toBe(credited);
  expect(withOptimizedAuthor('# 9 moves\nv1:AAAA\n', next, today)).toBe(next);
  expect(withOptimizedAuthor(undefined, next, today)).toBe(next);
});

test('carryAuthor keeps an "optimized" line as it is', () => {
  const moves = parseMoves('RRDD');
  const previous = formatSolution(moves, '# 4 moves\n# by ABC optimized');
  expect(carryAuthor(previous, formatSolution(moves, '# optimal (proven)'))).toBe(
    formatSolution(moves, '# optimal (proven)\n# by ABC optimized'),
  );
});

test('carryAuthor keeps a dated line as it is', () => {
  const moves = parseMoves('RRDD');
  const previous = formatSolution(moves, '# 4 moves\n# by ABC optimized 2026-11-14');
  expect(carryAuthor(previous, formatSolution(moves, '# optimal (proven)'))).toBe(
    formatSolution(moves, '# optimal (proven)\n# by ABC optimized 2026-11-14'),
  );
});

test('the author line follows the same moves into a new header, after its first line', () => {
  const moves = parseMoves('RRDDLLUU');
  const previous = formatSolution(moves, '# 8 moves\n# by ABC');
  const next = formatSolution(moves, '# optimal (proven)');
  expect(carryAuthor(previous, next)).toBe(formatSolution(moves, '# optimal (proven)\n# by ABC'));
});

test('the author line stays behind when the moves differ or there is no previous file', () => {
  const previous = formatSolution(parseMoves('RRDD'), '# 4 moves\n# by ABC');
  const next = formatSolution(parseMoves('RDRD'), '# 4 moves');
  expect(carryAuthor(previous, next)).toBe(next);
  expect(carryAuthor(undefined, next)).toBe(next);
  expect(carryAuthor(formatSolution(parseMoves('RDRD'), '# 4 moves'), next)).toBe(next);
});

test('a damaged previous file keeps nothing and does not throw', () => {
  const next = formatSolution(parseMoves('RRDD'), '# 4 moves');
  expect(carryAuthor('# 4 moves\n# by ABC\nv1:!!!!\n', next)).toBe(next);
});
