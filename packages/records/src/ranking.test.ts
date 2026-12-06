import { describe, expect, it } from 'vitest';
import type { LevelData } from '@puzzlecave/core';
import type { LevelEntry } from './levels';
import { cutoffOf, rankingFor, TOP } from './ranking';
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
  ...over,
});

describe('rankingFor', () => {
  it('lists the baseline alone when nothing is stored, with rank 1 and no date', () => {
    expect(rankingFor(entry, [])).toEqual([
      { rank: 1, moves: 50, by: 'PFO', at: null, mode: 'normal' },
    ]);
  });

  it('gives a baseline without an author a null author, and none without a baseline', () => {
    const { by: _by, ...anonymous } = entry;
    expect(rankingFor(anonymous, [])[0]?.by).toBeNull();
    const { best: _best, by: _by2, ...bare } = entry;
    expect(rankingFor(bare, [])).toEqual([]);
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

  it('drops the entries of another layout', () => {
    const ranking = rankingFor(entry, [stored(10, { fp: 'old' }), stored(55)]);
    expect(ranking.map((r) => r.moves)).toEqual([50, 55]);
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

  it('lists an anonymous entry brought into the repository (no `# by`) once', () => {
    const { by: _by, ...anonymous } = entry;
    const same = stored(50, { by: '???', at: 7 });
    expect(rankingFor(anonymous, [same])).toEqual([
      { rank: 1, moves: 50, by: '???', at: 7, mode: 'normal' },
    ]);
    // a signed entry of the same moves is another solution
    expect(rankingFor(anonymous, [stored(50, { by: 'ABC' })])).toHaveLength(2);
  });

  it('hides an optimized baseline once a stored entry equals or beats it', () => {
    const optimized: LevelEntry = { ...entry, best: 253, by: 'PFO+' };
    for (const moves of [253, 240]) {
      expect(rankingFor(optimized, [stored(moves)]).map((r) => r.by)).toEqual(['ABC']);
    }
    expect(rankingFor(optimized, [stored(254)]).map((r) => r.by)).toEqual(['PFO+', 'ABC']);
    // an entry of another layout does not count
    expect(rankingFor(optimized, [stored(200, { fp: 'old' })]).map((r) => r.by)).toEqual(['PFO+']);
  });

  it('keeps a plain or unknown baseline in place', () => {
    const plain: LevelEntry = { ...entry, best: 253 };
    expect(rankingFor(plain, [stored(240)]).map((r) => r.by)).toEqual(['ABC', 'PFO']);
    const { by: _by, ...unknown } = plain;
    expect(rankingFor(unknown, [stored(253)]).map((r) => r.by)).toEqual([null, 'ABC']);
  });
});

describe('cutoffOf', () => {
  it("is the 10th's moves when the ranking is full, else null", () => {
    expect(cutoffOf(rankingFor(entry, []))).toBeNull();
    const nine = Array.from({ length: 9 }, (_, i) => stored(41 + i));
    expect(cutoffOf(rankingFor(entry, nine))).toBe(50);
  });
});
