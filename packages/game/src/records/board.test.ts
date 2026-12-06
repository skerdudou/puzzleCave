import { expect, test } from 'vitest';
import type { RankedEntry } from './api';
import { boardRows, entryLabel, shortDate } from './board';

const e = (rank: number, by: string | null, at: number | null): RankedEntry => ({
  rank,
  moves: 20 + rank,
  by,
  at,
  mode: 'normal',
});
const AT = Date.UTC(2026, 11, 5, 12);

test('labels: the initials, ??? anonymous or without a known author', () => {
  expect(entryLabel('ABC')).toBe('ABC');
  expect(entryLabel('J.P')).toBe('J.P');
  expect(entryLabel('ABC+')).toBe('ABC+');
  expect(entryLabel('???')).toBe('???');
  expect(entryLabel(null)).toBe('???');
});

test('a short date in the game language, — without one', () => {
  expect(shortDate(AT, 'fr')).toBe(
    new Intl.DateTimeFormat('fr', { dateStyle: 'short' }).format(AT),
  );
  expect(shortDate(AT, 'fr')).toBe('05/12/2026');
  expect(shortDate(null, 'fr')).toBe('—');
});

test('rows: rank, moves, label, date, and the player own entries', () => {
  const { rows, optimized } = boardRows(
    [e(1, null, null), e(2, '???', AT), e(3, 'ABC', AT + 1)],
    'en',
    (at) => at === AT + 1,
  );
  expect(rows).toEqual([
    { rank: 1, moves: 21, label: '???', date: '—', mine: false },
    { rank: 2, moves: 22, label: '???', date: shortDate(AT, 'en'), mine: false },
    { rank: 3, moves: 23, label: 'ABC', date: shortDate(AT + 1, 'en'), mine: true },
  ]);
  expect(optimized).toBe(false);
});

test('the baseline (no date) is never the player own entry', () => {
  const { rows } = boardRows([e(1, 'ABC', null)], 'en', () => true);
  expect(rows[0]!.mine).toBe(false);
});

test('an optimized label calls for the legend', () => {
  expect(boardRows([e(1, 'ABC+', null)], 'en', () => false).optimized).toBe(true);
});
