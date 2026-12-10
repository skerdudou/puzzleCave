import { arcade } from '@puzzlecave/core';
import { expect, test } from 'vitest';
import { formatTime } from '../format';
import { arcadeRows } from './arcadeBoard';

const at = Date.UTC(2026, 11, 9, 12, 30);
const entries = [
  { by: 'ABC', ticks: 1200, at },
  { by: '???', ticks: 1500, at: at + 1 },
  { by: '', ticks: 1500, at: at + 2 },
];

test('rows are numbered from 1 with the time of their ticks', () => {
  const rows = arcadeRows(entries, 'en', null);
  expect(rows.map((r) => r.rank)).toEqual([1, 2, 3]);
  expect(rows[0]!.label).toBe('ABC');
  expect(rows[0]!.time).toBe(formatTime(1200 * arcade.TICK_MS));
  expect(rows[2]!.label).toBe('???');
  expect(rows.some((r) => r.mine)).toBe(false);
});

test('the last accepted run is lit by its date and its ticks', () => {
  const rows = arcadeRows(entries, 'en', { ticks: 1500, at: at + 2 });
  expect(rows.map((r) => r.mine)).toEqual([false, false, true]);
});

test('a run with the same date but other ticks is not lit', () => {
  expect(arcadeRows(entries, 'en', { ticks: 999, at }).some((r) => r.mine)).toBe(false);
});

test('only the first match is lit', () => {
  const twice = [entries[0]!, entries[0]!];
  expect(arcadeRows(twice, 'en', { ticks: 1200, at }).map((r) => r.mine)).toEqual([true, false]);
});

test('an empty board has no rows', () => {
  expect(arcadeRows([], 'en', { ticks: 1, at: 1 })).toEqual([]);
});
