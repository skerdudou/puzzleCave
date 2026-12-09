import { describe, expect, it } from 'vitest';
import type { LevelData } from '@puzzlecave/core';
import type { LevelEntry } from './levels';
import { cutoffOf, rankingFor, recordTop, TOP } from './ranking';
import type { StoredEntry } from './store';

const entry: LevelEntry = {
  level: {} as LevelData,
  fp: 'f1',
  best: 50,
  by: 'PFO',
  proven: false,
  ranked: true,
};

let nextId = 1;
const stored = (moves: number, over: Partial<StoredEntry> = {}): StoredEntry => ({
  id: nextId++,
  level: 'pc-04',
  moves,
  mode: 'normal',
  by: 'ABC',
  at: 1000,
  solution: 'U',
  fp: 'f1',
  owner: `owner-${nextId}`,
  ...over,
});

describe('rankingFor', () => {
  it('lists a credited baseline alone when nothing is stored, with rank 1 and its date', () => {
    expect(rankingFor(entry, [])).toEqual([
      { rank: 1, moves: 50, by: 'PFO', at: null, mode: 'normal' },
    ]);
    expect(rankingFor({ ...entry, bestAt: 86_400_000 }, [])[0]?.at).toBe(86_400_000);
  });

  it('does not list an uncredited baseline (no `# by` line), nor a missing one', () => {
    const { by: _by, ...anonymous } = entry;
    expect(rankingFor(anonymous, [])).toEqual([]);
    expect(rankingFor(anonymous, [stored(60)]).map((r) => [r.rank, r.moves])).toEqual([[1, 60]]);
    const { best: _best, by: _by2, ...bare } = entry;
    expect(rankingFor(bare, [])).toEqual([]);
  });

  it('orders a dated baseline by its date among equal moves', () => {
    const dated: LevelEntry = { ...entry, bestAt: 5000 };
    const ranking = rankingFor(dated, [
      stored(50, { at: 9000, by: 'LAT' }),
      stored(50, { at: 10, by: 'EAR' }),
    ]);
    expect(ranking.map((r) => r.by)).toEqual(['EAR', 'PFO', 'LAT']);
    // same moves and date: the fixed row first
    expect(rankingFor(dated, [stored(50, { at: 5000, by: 'SAM' })]).map((r) => r.by)).toEqual([
      'PFO',
      'SAM',
    ]);
  });

  it('lists the credited archived solutions as fixed rows, uncredited baseline or not', () => {
    const { by: _by, ...anonymous } = entry;
    const withArchive: LevelEntry = {
      ...anonymous,
      best: 253,
      archived: [
        { moves: 263, by: 'PFO', at: 2000 },
        { moves: 270, by: 'OLD', at: null },
      ],
    };
    expect(rankingFor(withArchive, [stored(263, { at: 1000, by: 'EAR' })])).toEqual([
      { rank: 1, moves: 263, by: 'EAR', at: 1000, mode: 'normal' },
      { rank: 2, moves: 263, by: 'PFO', at: 2000, mode: 'normal' },
      { rank: 3, moves: 270, by: 'OLD', at: null, mode: 'normal' },
    ]);
  });

  it('pc-44: the optimized baseline, then the archived original', () => {
    const pc44: LevelEntry = {
      ...entry,
      best: 253,
      by: 'PFO+',
      bestAt: 3000,
      archived: [{ moves: 263, by: 'PFO', at: 3000 }],
    };
    expect(rankingFor(pc44, []).map((r) => [r.moves, r.by, r.at])).toEqual([
      [253, 'PFO+', 3000],
      [263, 'PFO', 3000],
    ]);
    // a player equals the 253: PFO+ makes way, PFO's original stays
    expect(rankingFor(pc44, [stored(253)]).map((r) => [r.moves, r.by])).toEqual([
      [253, 'ABC'],
      [263, 'PFO'],
    ]);
  });

  it('hides an optimized archived row once a stored entry equals or beats it; dedupes any fixed row', () => {
    const e: LevelEntry = {
      ...entry,
      archived: [
        { moves: 60, by: 'XYZ+', at: null },
        { moves: 70, by: 'QRS', at: null },
      ],
    };
    expect(rankingFor(e, [stored(60)]).map((r) => r.by)).toEqual(['PFO', 'ABC', 'QRS']);
    expect(rankingFor(e, [stored(61)]).map((r) => r.by)).toEqual(['PFO', 'XYZ+', 'ABC', 'QRS']);
    // the same author and moves as a fixed row: listed once, as the stored entry
    const same = stored(70, { by: 'QRS', at: 9 });
    expect(rankingFor(e, [same]).map((r) => [r.by, r.at])).toEqual([
      ['PFO', null],
      ['XYZ+', null],
      ['QRS', 9],
    ]);
  });

  it('orders by moves, then by date, keeping the baseline first among equal moves', () => {
    const ranking = rankingFor(entry, [
      stored(50, { at: 3000, by: 'LAT' }),
      stored(50, { at: 2000, by: 'EAR' }),
      stored(40, { at: 9000, by: 'TOP' }),
      stored(60, { at: 1, by: 'SLO' }),
    ]);
    expect(ranking.map((r) => [r.rank, r.moves, r.by])).toEqual([
      [1, 40, 'TOP'],
      [2, 50, 'PFO'],
      [3, 50, 'EAR'],
      [4, 50, 'LAT'],
      [5, 60, 'SLO'],
    ]);
  });

  it('orders equal moves and dates by id', () => {
    const a = stored(45, { at: 5, by: 'AAA' });
    const b = stored(45, { at: 5, by: 'BBB' });
    expect(rankingFor(entry, [b, a]).map((r) => r.by)).toEqual(['AAA', 'BBB', 'PFO']);
  });

  it('keeps the first 10: a tie with the 10th does not enter', () => {
    const nine = Array.from({ length: 9 }, (_, i) => stored(41 + i, { at: 1000 + i }));
    // ties with the baseline, the 10th
    const late = stored(50, { at: 99999, by: 'LAT' });
    const ranking = rankingFor(entry, [late, ...nine]);
    expect(ranking).toHaveLength(TOP);
    expect(ranking.map((r) => r.moves)).toEqual([41, 42, 43, 44, 45, 46, 47, 48, 49, 50]);
    expect(ranking[8]?.at).toBe(1008);
    expect(ranking.some((r) => r.by === 'LAT')).toBe(false);
  });

  it('keeps the entries of another layout (a level does not change its play)', () => {
    const ranking = rankingFor(entry, [stored(10, { fp: 'old' }), stored(55)]);
    expect(ranking.map((r) => r.moves)).toEqual([10, 50, 55]);
  });

  it('lists a baseline already present as a player entry once', () => {
    const same = stored(50, { by: 'PFO', at: 7 });
    expect(rankingFor(entry, [same])).toEqual([
      { rank: 1, moves: 50, by: 'PFO', at: 7, mode: 'normal' },
    ]);
    // another author or another count is another entry
    expect(rankingFor(entry, [stored(50, { by: 'ABC' })])).toHaveLength(2);
    expect(rankingFor(entry, [stored(49, { by: 'PFO' })])).toHaveLength(2);
  });

  it('hides an optimized baseline once a stored entry equals or beats it', () => {
    const optimized: LevelEntry = { ...entry, best: 253, by: 'PFO+' };
    for (const moves of [253, 240]) {
      expect(rankingFor(optimized, [stored(moves)]).map((r) => r.by)).toEqual(['ABC']);
    }
    expect(rankingFor(optimized, [stored(254)]).map((r) => r.by)).toEqual(['PFO+', 'ABC']);
    // an entry of another layout counts too
    expect(rankingFor(optimized, [stored(200, { fp: 'old' })]).map((r) => r.by)).toEqual(['ABC']);
  });

  it('keeps a plain baseline in place', () => {
    const plain: LevelEntry = { ...entry, best: 253 };
    expect(rankingFor(plain, [stored(240)]).map((r) => r.by)).toEqual(['ABC', 'PFO']);
  });
});

describe('cutoffOf', () => {
  it("is the 10th's moves when the ranking is full, else null", () => {
    expect(cutoffOf(rankingFor(entry, []))).toBeNull();
    const nine = Array.from({ length: 9 }, (_, i) => stored(41 + i));
    expect(cutoffOf(rankingFor(entry, nine))).toBe(50);
  });

  it('counts the listed rows only: an uncredited baseline takes no place', () => {
    const { by: _by, ...anonymous } = entry;
    const nine = Array.from({ length: 9 }, (_, i) => stored(41 + i));
    expect(cutoffOf(rankingFor(anonymous, nine))).toBeNull();
    expect(cutoffOf(rankingFor(anonymous, [...nine, stored(60)]))).toBe(60);
  });
});

describe('recordTop', () => {
  const { by: _by, ...anonymous } = entry;

  it('is the baseline while no listed row is below it, named only when credited', () => {
    expect(recordTop(entry, rankingFor(entry, []))).toEqual({ moves: 50, by: 'PFO' });
    expect(recordTop(anonymous, rankingFor(anonymous, []))).toEqual({ moves: 50, by: null });
    expect(recordTop(anonymous, rankingFor(anonymous, [stored(60)]))).toEqual({
      moves: 50,
      by: null,
    });
  });

  it('is the first listed row when it equals or beats the baseline', () => {
    expect(recordTop(anonymous, rankingFor(anonymous, [stored(50, { by: 'EQU' })]))).toEqual({
      moves: 50,
      by: 'EQU',
    });
    expect(recordTop(entry, rankingFor(entry, [stored(40, { by: 'TOP' })]))).toEqual({
      moves: 40,
      by: 'TOP',
    });
  });

  it('is the first listed row without a baseline, none without any', () => {
    const { best: _best, by: _b, ...bare } = entry;
    expect(recordTop(bare, rankingFor(bare, [stored(70)]))).toEqual({ moves: 70, by: 'ABC' });
    expect(recordTop(bare, [])).toBeUndefined();
  });
});
