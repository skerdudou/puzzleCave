import { expect, test } from 'vitest';
import { formatMoves, parseMoves } from './replay';
import {
  carryAuthor,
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
  expect(solutionAuthor('# optimal (proven)\n# by ABC\nv1:AAAA\n')).toBe('ABC');
  expect(solutionAuthor('# optimal (proven)\nv1:AAAA\n')).toBeUndefined();
  expect(solutionAuthor('# optimal (proven)\r\n# by ABC\r\nv1:AAAA\r\n')).toBe('ABC');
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
