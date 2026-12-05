import { beforeEach, expect, test, vi } from 'vitest';
import { fromAscii, levelFingerprint, type Dir } from '@puzzlecave/core';

// a corridor: the exit 3 moves right of the start
const level = fromAscii(['#######', '#@...E#', '#######'], { id: 'a' });
const state = vi.hoisted(() => ({
  proven: undefined as number | undefined,
  record: undefined as { moves: number; by: string } | undefined,
}));
vi.mock('../levels', () => ({
  levelById: () => level,
  provenOptimum: () => state.proven,
}));
vi.mock('./liveRecords', () => ({ effectiveRecord: () => state.record }));

import { recordOffer } from './offer';

const R: Dir = 'right';
const won: Dir[] = [R, R, R, R];

beforeEach(() => {
  state.proven = undefined;
  state.record = { moves: 6, by: 'PFO' };
});

test('offered with from/to when the run beats the record', () => {
  expect(recordOffer('a', 'normal', won, true)).toEqual({
    from: 6,
    to: 4,
    submission: { level: 'a', mode: 'normal', moves: 'RRRR', fp: levelFingerprint(level) },
  });
});

test('none when the run is not won', () => {
  expect(recordOffer('a', 'normal', won, false)).toBeUndefined();
});

test('none when the moves do not win the level', () => {
  expect(recordOffer('a', 'normal', [R, R], true)).toBeUndefined();
});

test('none on a level proven optimal', () => {
  state.proven = 4;
  expect(recordOffer('a', 'normal', won, true)).toBeUndefined();
});

test('none without a record', () => {
  state.record = undefined;
  expect(recordOffer('a', 'normal', won, true)).toBeUndefined();
});

test('none when equal to the record', () => {
  state.record = { moves: 4, by: 'PFO' };
  expect(recordOffer('a', 'normal', won, true)).toBeUndefined();
});

test('refused moves (into a wall) do not count', () => {
  const log: Dir[] = ['up', 'down', R, R, 'up', R, R];
  expect(recordOffer('a', 'normal', log, true)).toMatchObject({
    to: 4,
    submission: { moves: 'RRRR' },
  });
});

test('master mode is passed through', () => {
  expect(recordOffer('a', 'master', won, true)?.submission.mode).toBe('master');
});
