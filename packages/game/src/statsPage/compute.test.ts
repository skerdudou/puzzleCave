import { describe, expect, it } from 'vitest';
import type { Chapter, LevelData } from '@puzzlecave/core';
import {
  DETAIL_SETTINGS,
  FEW_DATA,
  SUMMARY_SETTINGS,
  arcadeBucket,
  arcadeView,
  deathTimes,
  binHistogram,
  displayCap,
  formCounts,
  formTotals,
  formShares,
  goldTimeLimitDs,
  levelRows,
  median,
  quantile,
  settingRows,
  settingShares,
  shareAtMost,
  type Binned,
  type Histogram,
  type StatsAggregates,
} from './compute';

type Level = StatsAggregates['levels'][string];

const level = (over: Partial<Level>): Level => ({
  players: 0,
  completed: 0,
  firstWinMedian: null,
  grandMasters: 0,
  moves: [],
  timeDs: [],
  masterMoves: [],
  firstWin: [],
  ...over,
});

const agg = (levels: StatsAggregates['levels']): StatsAggregates => ({
  players: { active7: 0, active30: 0, total: 0 },
  medianLaunches: null,
  medianPlayMs: null,
  levels,
  chapters: [],
});

const data = (id: string, thresholds: LevelData['thresholds']): LevelData =>
  ({ id, name: `Level ${id}`, thresholds }) as LevelData;

const chapter = { id: 'c', name: { en: 'C', fr: 'C' }, unlockAfter: 0, levels: ['a'] } as Chapter;

describe('median', () => {
  it('median of a histogram', () => {
    expect(median([])).toBeNull();
    expect(median([[5, 3]])).toBe(5);
    // values 1, 2, 2, 9: the one at index count/2 = 2
    expect(
      median([
        [1, 1],
        [2, 2],
        [9, 1],
      ]),
    ).toBe(2);
  });
});

describe('shareAtMost', () => {
  it('counts values ≤ limit', () => {
    const h: [number, number][] = [
      [10, 1],
      [12, 2],
      [20, 1],
    ];
    expect(shareAtMost(h, 12)).toBe(0.75);
    expect(shareAtMost(h, 9)).toBe(0);
    expect(shareAtMost(h, 99)).toBe(1);
    expect(shareAtMost([], 5)).toBeNull();
  });
});

describe('levelRows', () => {
  it('flags warnMoves under 15 % gold and fewData under 10 finishers', () => {
    // gold at 10 moves: 1 of 20 finishers (5 %)
    const rows = levelRows(
      agg({
        a: level({
          completed: 20,
          moves: [
            [10, 1],
            [15, 19],
          ],
        }),
      }),
      chapter,
      () => data('a', { goldMoves: 10 }),
    );
    expect(rows[0]!.warnMoves).toBe(true);
    expect(rows[0]!.fewData).toBe(false);
    expect(rows[0]!.warnTime).toBe(false);

    const few = levelRows(
      agg({ a: level({ completed: FEW_DATA - 1, moves: [[10, 9]] }) }),
      chapter,
      () => data('a', { goldMoves: 10 }),
    );
    expect(few[0]!.fewData).toBe(true);
    expect(few[0]!.warnMoves).toBe(false);
  });

  it('uses the current thresholds, not stored medals', () => {
    const l = level({
      completed: 10,
      moves: [
        [10, 5],
        [14, 5],
      ],
      timeDs: [
        [300, 4],
        [600, 6],
      ],
    });
    const tight = levelRows(agg({ a: l }), chapter, () =>
      data('a', { goldMoves: 10, platinumMoves: 9, goldTime: 40 }),
    )[0]!;
    expect(tight.goldMovesShare).toBe(0.5);
    expect(tight.platinumShare).toBe(0);
    expect(tight.goldTimeShare).toBe(0.4);
    const loose = levelRows(agg({ a: l }), chapter, () =>
      data('a', { goldMoves: 14, goldTime: 61 }),
    )[0]!;
    expect(loose.goldMovesShare).toBe(1);
    expect(loose.platinumShare).toBe(1);
    expect(loose.goldTimeShare).toBe(1);
  });

  it('never counts a time bucket as gold unless all of it is', () => {
    // the bucket 165 holds 16.5 to 16.599 s, 166 holds 16.6 to 16.699 s: only 165 is within 16.6
    const l = level({
      completed: 3,
      timeDs: [
        [165, 1],
        [166, 1],
        [167, 1],
      ],
    });
    const row = levelRows(agg({ a: l }), chapter, () => data('a', { goldTime: 16.6 }))[0]!;
    expect(row.goldTimeShare).toBeCloseTo(1 / 3);
    expect(row.timeMedianS).toBe(16.6);
  });
});

describe('quantile', () => {
  it('the value at index floor(count × q)', () => {
    const h: Histogram = [
      [1, 1],
      [2, 2],
      [9, 1],
    ];
    expect(quantile([], 0.5)).toBeNull();
    expect(quantile(h, 0)).toBe(1);
    expect(quantile(h, 0.5)).toBe(median(h));
    expect(quantile(h, 0.9)).toBe(9);
    expect(quantile(h, 1)).toBe(9);
  });
});

describe('goldTimeLimitDs', () => {
  it('the last tenth bucket wholly within the gold time', () => {
    expect(goldTimeLimitDs(16.6)).toBe(165);
    expect(goldTimeLimitDs(20)).toBe(199);
  });
});

const sum = (b: Binned) => b.bins.reduce((s, x) => s + x.count, 0) + (b.over?.count ?? 0);

/** The bins are contiguous, step wide, their edges on anchor + k × step. */
function expectWellFormed(b: Binned, anchor = 0) {
  b.bins.forEach((x, i) => {
    expect(Number.isInteger(x.lo)).toBe(true);
    expect(x.hi - x.lo + 1).toBe(b.step);
    expect((((x.lo - anchor) % b.step) + b.step) % b.step).toBe(0);
    if (i > 0) expect(x.lo).toBe(b.bins[i - 1]!.hi + 1);
  });
  if (b.over) expect(b.over.from).toBe(b.bins.at(-1)!.hi + 1);
}

describe('binHistogram', () => {
  it('keeps one bin per value when they fit, empty values included', () => {
    const b = binHistogram(
      [
        [10, 3],
        [12, 1],
      ],
      { maxBins: 10 },
    );
    expect(b.step).toBe(1);
    expect(b.bins).toEqual([
      { lo: 10, hi: 10, count: 3 },
      { lo: 11, hi: 11, count: 0 },
      { lo: 12, hi: 12, count: 1 },
    ]);
    expect(b.over).toBeNull();
  });

  it('is empty for an empty histogram', () => {
    expect(binHistogram([], { maxBins: 10 }).bins).toEqual([]);
  });

  it('groups a wide range into 1-2-5 steps, counts preserved', () => {
    const h: Histogram = Array.from({ length: 80 }, (_, i) => [20 + i * 3, 1 + (i % 4)]);
    const b = binHistogram(h, { maxBins: 30 });
    expect(b.bins.length).toBeLessThanOrEqual(30);
    expect(b.step).toBe(10);
    expect(sum(b)).toBe(h.reduce((s, [, c]) => s + c, 0));
    expectWellFormed(b);
    expect(b.bins[0]!.lo).toBe(20);
  });

  it('aligns the edges on the anchor (a bin ends at the gold limit)', () => {
    const h: Histogram = Array.from({ length: 40 }, (_, i) => [30 + i, 1]);
    // gold at 37: a bin starts at 38
    const b = binHistogram(h, { maxBins: 10, anchor: 38 });
    expect(b.step).toBe(5);
    expectWellFormed(b, 38);
    expect(b.bins.some((x) => x.hi === 37)).toBe(true);
    expect(sum(b)).toBe(40);
  });

  it('bins tenths of a second in half or whole seconds at least', () => {
    const fine = binHistogram(
      [
        [161, 1],
        [168, 2],
      ],
      { maxBins: 40, minStep: 5 },
    );
    expect(fine.step).toBe(5);
    expect(fine.bins).toEqual([
      { lo: 160, hi: 164, count: 1 },
      { lo: 165, hi: 169, count: 2 },
    ]);
    const wide = binHistogram(
      [
        [95, 4],
        [400, 1],
        [1200, 2],
      ],
      { maxBins: 30, minStep: 5 },
    );
    expect(wide.step).toBe(50);
    expect(sum(wide)).toBe(7);
    expectWellFormed(wide);
  });

  it('ends a time bin at the gold time when anchored on its tenth', () => {
    // gold at 16.6 s: a bin starts at the bucket 166, the last one within gold is 165
    const h: Histogram = [
      [158, 2],
      [165, 1],
      [166, 3],
      [181, 1],
    ];
    const b = binHistogram(h, { maxBins: 40, minStep: 5, anchor: 166 });
    expect(b.step).toBe(5);
    expectWellFormed(b, 166);
    expect(b.bins.some((x) => x.hi === 165)).toBe(true);
    expect(b.bins.find((x) => x.lo === 166)!.count).toBe(3);
    expect(sum(b)).toBe(7);
  });

  it('stretches over the extent, so that every threshold is on the scale', () => {
    const b = binHistogram([[15, 2]], { maxBins: 20, extent: [12, 19] });
    expect(b.bins[0]!.lo).toBe(12);
    expect(b.bins.at(-1)!.hi).toBe(19);
    expect(sum(b)).toBe(2);
  });

  it('puts the values past the cap in one overflow bin', () => {
    const h: Histogram = [
      [10, 5],
      [14, 3],
      [20, 1],
      [300, 2],
    ];
    const b = binHistogram(h, { maxBins: 30, cap: 20 });
    expect(b.step).toBe(1);
    expect(b.bins.at(-1)!.hi).toBe(20);
    expect(b.over).toEqual({ from: 21, count: 2 });
    expect(sum(b)).toBe(11);
    expectWellFormed(b);
  });
});

describe('displayCap', () => {
  it('cuts a long tail only, never below the extent', () => {
    // 90 % of the values at most 12: the cap is 12 × 1.5, or the extent if higher
    const tail: Histogram = [
      [10, 50],
      [12, 45],
      [600, 5],
    ];
    expect(displayCap(tail, 15)).toBe(18);
    expect(displayCap(tail, 30)).toBe(30);
    // no long tail: no cap
    const tight: Histogram = [
      [10, 50],
      [14, 45],
      [16, 5],
    ];
    expect(displayCap(tight, 12)).toBeUndefined();
    expect(displayCap([], 12)).toBeUndefined();
  });
});

describe('settingShares', () => {
  it('settings shares are computed over the counted players', () => {
    // 4 players sent a language (the active ones who did not are not counted)
    expect(settingShares({ en: 1, fr: 3 })).toEqual([
      { value: 'fr', label: 'fr', count: 3, share: 0.75 },
      { value: 'en', label: 'en', count: 1, share: 0.25 },
    ]);
    expect(settingShares({ true: 1, false: 1 }, (v) => (v === 'true' ? 'oui' : 'non'))).toEqual([
      { value: 'false', label: 'non', count: 1, share: 0.5 },
      { value: 'true', label: 'oui', count: 1, share: 0.5 },
    ]);
  });

  it('is null without a count', () => {
    expect(settingShares(undefined)).toBeNull();
    expect(settingShares({})).toBeNull();
  });
});

describe('settingRows', () => {
  it('names the values of the summary settings, never more than the ranking choice', () => {
    const rows = settingRows(
      { lang: { fr: 2 }, cloud: { true: 1, false: 3 }, ranking: { initials: 1, none: 1, off: 2 } },
      SUMMARY_SETTINGS,
    )!;
    expect(rows.map((r) => r.name)).toEqual(['Langue', 'Drive', 'Classement']);
    expect(rows[1]!.shares.map((s) => s.label)).toEqual(['non connecté', 'connecté']);
    expect(rows[2]!.shares.map((s) => s.label)).toEqual([
      'ne participe pas',
      'initiales',
      'sans réponse',
    ]);
    expect(settingRows({ ranking: { anonymous: 1 } }, SUMMARY_SETTINGS)![0]!.shares[0]!.label).toBe(
      'anonyme',
    );
  });

  it('puts every other setting and the platform in the details', () => {
    const keys = [...SUMMARY_SETTINGS, ...DETAIL_SETTINGS].map((d) => d.key);
    expect(keys.sort()).toEqual(
      [
        'lang',
        'repeatRate',
        'cloud',
        'ranking',
        'music',
        'musicVolume',
        'sfx',
        'sfxVolume',
        'vibration',
        'touchControl',
        'dragMode',
        'dragStep',
        'torchlight',
        'dust',
        'vignette',
        'smoothing',
        'platform',
      ].sort(),
    );
    expect(settingRows({ platform: { web: 5 } }, DETAIL_SETTINGS)).toEqual([
      {
        key: 'platform',
        name: 'Plateforme',
        shares: [{ value: 'web', label: 'web', count: 5, share: 1 }],
      },
    ]);
  });

  it('a missing histogram or settings block is hidden', () => {
    // an older Worker's cached result has no settings: no block at all
    expect(settingRows(undefined, SUMMARY_SETTINGS)).toBeNull();
    // a setting nobody sent yet: no row
    expect(settingRows({}, DETAIL_SETTINGS)).toEqual([]);
  });
});

describe('arcade', () => {
  type Arcade = NonNullable<StatsAggregates['arcade']>;
  const arcade = (over: Partial<Arcade> = {}): Arcade => ({
    players: 3,
    best: new Array(40).fill(0),
    runsByDay: [
      { day: '2026-12-09', runs: 4 },
      { day: '2026-12-10', runs: 6 },
    ],
    medianMs: 45_000,
    deaths: { 'red:0': 5, 'water:1': 3, 'red:1': 1, 'rock:2': 2 },
    pieces: [
      { id: 'maze11', deaths: 4 },
      { id: 'start', deaths: 3 },
    ],
    ...over,
  });

  it('names a 15 s bucket, its start (m:ss) and its range; the last takes every longer run', () => {
    expect(arcadeBucket(0)).toEqual({ tick: '0:00', range: '0:00–0:15' });
    expect(arcadeBucket(5)).toEqual({ tick: '1:15', range: '1:15–1:30' });
    expect(arcadeBucket(39)).toEqual({ tick: '9:45+', range: '9:45 et plus' });
  });

  it('the summary: players, the runs of the 30 days, the median run as its bucket', () => {
    const v = arcadeView(arcade())!;
    expect(v.players).toBe(3);
    expect(v.runs).toBe(10);
    expect(v.median).toBe('0:45–1:00');
    expect(arcadeView(arcade({ medianMs: null }))!.median).toBeNull();
    // an older cached aggregate has no arcade block
    expect(arcadeView(undefined)).toBeNull();
  });

  it('the deaths by time: per 15 s bucket and cause, the runs going, the rates', () => {
    const v = deathTimes({ 'red:0': 2, 'water:1': 3, 'red:1': 1, 'rock:9': 4 });
    expect(v.runs).toBe(10);
    // up to the last death
    expect(v.buckets).toBe(10);
    expect(v.alive.slice(0, 3)).toEqual([10, 8, 4]);
    expect(v.alive[9]).toBe(4);
    const [red, water, rock] = v.series;
    expect([red!.label, water!.label, rock!.label]).toEqual(['feu', 'eau', 'rocher']);
    expect(red!.counts.slice(0, 2)).toEqual([2, 1]);
    expect(red!.rates.slice(0, 2)).toEqual([0.2, 1 / 8]);
    expect(water!.rates[1]).toBe(3 / 8);
    expect(rock!.rates[9]).toBe(1);
    // the fire's entry into each phase, in buckets (about 20 s, 56 s, 1 min 28 s)
    expect(v.phases.map((p) => [p.name, Math.round(p.at * 15)])).toEqual([
      ['Eau', 20],
      ['Clés et portes', 56],
      ['13 rangées', 88],
    ]);
  });

  it('the deaths by time: shown past the last phase; no runs going, no rate', () => {
    const v = deathTimes({ 'red:0': 1 });
    // the last phase's mark (1 min 28 s) in sight: buckets 0 to 5
    expect(v.buckets).toBe(6);
    expect(v.alive).toEqual([1, 0, 0, 0, 0, 0]);
    expect(v.series[0]!.rates).toEqual([1, null, null, null, null, null]);
    expect(deathTimes({}).runs).toBe(0);
    // runs past the last bucket count in it
    expect(deathTimes({ 'rock:39': 2 }).buckets).toBe(40);
  });

  it('the deaths by time only from a Worker that sends them', () => {
    expect(arcadeView(arcade())!.deathTimes).toBeNull();
    expect(arcadeView(arcade({ deathTimes: { 'red:2': 1 } }))!.deathTimes!.runs).toBe(1);
  });

  it('the deadliest pieces as the Worker ranked them, the open column named', () => {
    const pieces = [...arcade().pieces, { id: 'open', deaths: 1 }];
    expect(arcadeView(arcade({ pieces }))!.pieces).toEqual([
      { id: 'maze11', label: 'maze11', deaths: 4 },
      { id: 'start', label: 'start', deaths: 3 },
      { id: 'open', label: 'raccord (colonne ouverte)', deaths: 1 },
    ]);
  });

  it('tells the scope of each figure: the 30 days, or every run of the active players', () => {
    const v = arcadeView(arcade())!;
    expect(v.scope).toEqual({
      days: 'sur les 30 derniers jours',
      lifetime: 'toutes les parties des joueurs actifs sur 30 jours',
    });
  });
});

describe('formShares', () => {
  it('the share of the play time on each device form, adding up to 100', () => {
    expect(formShares({ touch: 620, desktop: 380 })).toBe(
      '62\u00a0%\u00a0tactile · 38\u00a0%\u00a0desktop',
    );
    expect(formShares({ touch: 1, desktop: 2 })).toBe(
      '33\u00a0%\u00a0tactile · 67\u00a0%\u00a0desktop',
    );
    expect(formShares({ touch: 125, desktop: 875 })).toBe(
      '13\u00a0%\u00a0tactile · 87\u00a0%\u00a0desktop',
    );
    expect(formShares({ touch: 0, desktop: 5 })).toBe(
      '0\u00a0%\u00a0tactile · 100\u00a0%\u00a0desktop',
    );
  });

  it('nothing without play time on a known form, or from an older Worker', () => {
    expect(formShares({ touch: 0, desktop: 0 })).toBeNull();
    expect(formShares(undefined)).toBeNull();
  });
});

describe('players by device form', () => {
  it('says each form, the unknown one only when there is some', () => {
    expect(formCounts({ touch: 3, desktop: 2, unknown: 0 })).toBe('3 tactile · 2 desktop');
    expect(formCounts({ touch: 0, desktop: 2, unknown: 4 })).toBe(
      '0 tactile · 2 desktop · 4 inconnus',
    );
    expect(formCounts(undefined)).toBe('');
    expect(formTotals({ touch: [1, 2], desktop: [0, 1], unknown: [0, 0] })).toEqual({
      touch: 3,
      desktop: 1,
      unknown: 0,
    });
  });
});
