import { beforeEach, expect, test, vi } from 'vitest';
import { fromAscii, levelFingerprint, type Dir } from '@puzzlecave/core';

// a corridor: the exit 3 moves right of the start
const level = fromAscii(['#######', '#@...E#', '#######'], { id: 'a' });
const state = vi.hoisted(() => ({
  proven: undefined as number | undefined,
  record: undefined as { moves: number; by?: string } | undefined,
  enters: undefined as { record: boolean } | undefined,
  asked: [] as [string, number][],
}));
vi.mock('../levels', () => ({
  levelById: () => level,
  provenOptimum: () => state.proven,
}));
vi.mock('./liveRecords', () => ({
  effectiveRecord: () => state.record,
  entersRanking: (id: string, moves: number) => {
    state.asked.push([id, moves]);
    return state.enters;
  },
}));

import { offerMessage, recordOffer } from './offer';

const R: Dir = 'right';
const won: Dir[] = [R, R, R, R];

beforeEach(() => {
  state.proven = undefined;
  state.record = { moves: 6, by: 'XYZ' };
  state.enters = { record: true };
  state.asked = [];
});

test('a new record: from the best known to the run', () => {
  expect(recordOffer('a', 'normal', won, true)).toEqual({
    kind: 'new',
    from: 6,
    to: 4,
    submission: { level: 'a', mode: 'normal', moves: 'RRRR', fp: levelFingerprint(level) },
  });
});

test('entering the top 10 without a record, whatever the medal', () => {
  state.enters = { record: false };
  expect(recordOffer('a', 'normal', won, true)).toMatchObject({ kind: 'top', to: 4 });
});

test('the ranking is asked with the counted moves', () => {
  recordOffer('a', 'normal', won, true);
  expect(state.asked).toEqual([['a', 4]]);
});

test('none when the run does not enter the ranking (or the level has none)', () => {
  state.enters = undefined;
  expect(recordOffer('a', 'normal', won, true)).toBeUndefined();
});

test('none when the run is not won', () => {
  expect(recordOffer('a', 'normal', won, false)).toBeUndefined();
});

test('none when the moves do not win the level', () => {
  expect(recordOffer('a', 'normal', [R, R], true)).toBeUndefined();
});

test('a proven level: the optimum found', () => {
  state.proven = 4;
  state.enters = { record: false };
  expect(recordOffer('a', 'normal', won, true)).toMatchObject({ kind: 'optimum', to: 4 });
});

test('a proven level above its optimum: only the top 10', () => {
  state.proven = 3;
  state.enters = { record: false };
  expect(recordOffer('a', 'normal', won, true)).toMatchObject({ kind: 'top', to: 4 });
});

test('a record without a known best: the top 10', () => {
  state.record = undefined;
  expect(recordOffer('a', 'normal', won, true)).toMatchObject({ kind: 'top', to: 4 });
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

test('the panel text for each kind', () => {
  const submission = { level: 'a', mode: 'normal' as const, moves: 'RRRR', fp: 'x' };
  expect(offerMessage({ kind: 'new', from: 6, to: 4, submission })).toEqual({
    key: 'recordOfferNew',
    vars: { from: 6, to: 4 },
  });
  expect(offerMessage({ kind: 'top', to: 4, submission })).toEqual({
    key: 'recordOfferTop',
    vars: { to: 4 },
  });
  expect(offerMessage({ kind: 'optimum', to: 4, submission })).toEqual({
    key: 'recordOfferOptimum',
    vars: { to: 4 },
  });
});
