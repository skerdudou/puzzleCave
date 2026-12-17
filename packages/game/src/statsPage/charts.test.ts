import { describe, expect, it } from 'vitest';
import { resolveThresholds, type LevelData } from '@puzzlecave/core';
import {
  activeDaysSpec,
  arcadeBestSpec,
  arcadeDurationsSpec,
  arcadeRunsSpec,
  chartSpecs,
  histogramSpec,
  plural,
  stackParts,
} from './charts';
import { LAUNCH_BUCKETS, PLAY_BUCKETS, type StatsAggregates } from './compute';

type Level = StatsAggregates['levels'][string];

const stats: Level = {
  players: 4,
  completed: 4,
  firstWinMedian: 1,
  grandMasters: 0,
  moves: [
    [10, 2],
    [14, 2],
  ],
  timeDs: [
    [160, 1],
    [170, 3],
  ],
  masterMoves: [[10, 1]],
  firstWin: [[1, 4]],
};

const level = (thresholds: LevelData['thresholds']): LevelData =>
  ({ id: 'a', name: 'A', thresholds }) as LevelData;

describe('arcadeDurationsSpec', () => {
  const arcade = (durations?: number[]) => ({
    players: 2,
    best: [],
    runsByDay: [],
    medianMs: 15_000,
    deaths: {},
    pieces: [],
    ...(durations ? { durations } : {}),
  });

  it('counts the runs per 15 s bucket, up to the last one reached', () => {
    const spec = arcadeDurationsSpec(arcade([1, 3, 0, 2, 0]))!;
    expect(spec.h).toEqual([
      [0, 1],
      [1, 3],
      [3, 2],
    ]);
    expect(spec.extent).toEqual([0, 3]);
    expect(spec.summary).toBe('6 parties · médiane 0:15–0:30');
    expect(spec.unit!(1)).toBe('1 partie');
  });

  it('is split by device when the aggregates have it', () => {
    const durationsForms = { touch: [1, 0], desktop: [0, 2], unknown: [0, 0] };
    const spec = arcadeDurationsSpec({ ...arcade([1, 2]), durationsForms })!;
    expect(spec.series!.map((s) => s.name)).toEqual(['tactile', 'desktop']);
  });

  it('is null when the aggregates lack the durations (an older Worker)', () => {
    expect(arcadeDurationsSpec(arcade())).toBeNull();
  });
});

describe('chartSpecs', () => {
  it('splits the best times by device, with the share of gold times on each', () => {
    const l = level({ goldMoves: 10, goldTime: 16.6 });
    const timeDsForms: Level['timeDsForms'] = {
      touch: [[170, 1]],
      desktop: [
        [160, 1],
        [170, 1],
      ],
      unknown: [[170, 1]],
    };
    const time = chartSpecs({ ...stats, timeDsForms }, l)[1]!;
    expect(time.series!.map((x) => x.name)).toEqual(['tactile', 'desktop', 'inconnu']);
    expect(time.more).toBe('Dans la limite or : 0 % tactile (1 j.) · 50 % desktop (2 j.)');
    // an older cached result: one colour
    const before = chartSpecs(stats, l)[1]!;
    expect([before.series, before.more]).toEqual([undefined, undefined]);
  });

  it('without the master mode: no platinum limit, no master chart', () => {
    const specs = chartSpecs(stats, level({ goldMoves: 10 }), false);
    expect(specs.map((s) => s.title)).not.toContain('Coups en mode maître');
    expect(specs[0]!.markers.map((m) => m.label)).toEqual(['or', 'argent', 'bronze']);
  });

  it('puts a move marker at t + 1 and a time marker at the tenth of the threshold', () => {
    const l = level({ goldMoves: 10, platinumMoves: 8, goldTime: 16.6 });
    const th = resolveThresholds(l.thresholds);
    const [moves, time, master, tries] = chartSpecs(stats, l);
    expect(moves!.markers).toEqual([
      { x: 9, label: 'platine' },
      { x: 11, label: 'or' },
      { x: th.moves!.silver + 1, label: 'argent' },
      { x: th.moves!.bronze + 1, label: 'bronze' },
    ]);
    // a move bin starts right after the gold limit, a time bin at the gold time
    expect(moves!.anchor).toBe(11);
    expect(time!.markers).toEqual([
      { x: 166, label: 'or' },
      { x: Math.round(th.time!.silver * 10), label: 'argent' },
      { x: Math.round(th.time!.bronze * 10), label: 'bronze' },
    ]);
    expect(time!.anchor).toBe(166);
    expect(master!.markers).toEqual([
      { x: 9, label: 'grand maître' },
      { x: 11, label: 'maître' },
    ]);
    expect(tries!.markers).toEqual([]);
  });

  it('merges the markers at the same place', () => {
    // without platinumMoves, platinum and grand master are at the gold limit
    const [moves, , master] = chartSpecs(stats, level({ goldMoves: 10 }));
    expect(moves!.markers[0]).toEqual({ x: 11, label: 'platine, or' });
    expect(moves!.markers).toHaveLength(3);
    expect(master!.markers).toEqual([{ x: 11, label: 'grand maître, maître' }]);
  });

  it('leaves out the charts without data', () => {
    const specs = chartSpecs({ ...stats, masterMoves: [] }, level({ goldMoves: 10 }));
    expect(specs.map((s) => s.title)).not.toContain('Coups en mode maître');
    expect(specs).toHaveLength(3);
  });
});

describe('plural', () => {
  it('is singular for 0 and 1', () => {
    expect(plural(0, 'joueur', 'joueurs')).toBe('0 joueur');
    expect(plural(1, 'joueur', 'joueurs')).toBe('1 joueur');
    expect(plural(2, 'joueur', 'joueurs')).toBe('2 joueurs');
  });
});

describe('histogramSpec', () => {
  const agg = (over: Partial<StatsAggregates>): StatsAggregates => ({
    players: { active7: 0, active30: 10, total: 12 },
    medianLaunches: 4,
    medianPlayMs: 20 * 60000,
    levels: {},
    chapters: [],
    ...over,
  });

  it('the launch and play-time histograms use the bucket labels', () => {
    const a = agg({ launchesHist: [1, 2, 3, 0, 0, 4, 0], playHist: [0, 0, 5, 5, 0, 0, 0] });
    const launches = histogramSpec(a, 'launches')!;
    expect(launches.h).toEqual([
      [0, 1],
      [1, 2],
      [2, 3],
      [3, 0],
      [4, 0],
      [5, 4],
      [6, 0],
    ]);
    expect(LAUNCH_BUCKETS.map((_, i) => launches.range(i, i))).toEqual([
      '1 lancement',
      '2 lancements',
      '3–5 lancements',
      '6–10 lancements',
      '11–20 lancements',
      '21–50 lancements',
      '51+ lancements',
    ]);
    expect(LAUNCH_BUCKETS.map((_, i) => launches.tick!(i))).toEqual([...LAUNCH_BUCKETS]);
    expect(launches.extent).toEqual([0, 6]);
    expect(launches.summary).toBe('10 joueurs · médiane 4 lancements');
    const play = histogramSpec(a, 'play')!;
    expect(PLAY_BUCKETS.map((_, i) => play.range(i, i))).toEqual([...PLAY_BUCKETS]);
    expect(PLAY_BUCKETS.map((_, i) => play.tick!(i))).toEqual([...PLAY_BUCKETS]);
    expect(play.summary).toBe('10 joueurs · médiane 20 min');
  });

  const pairs = (counts: number[]) => counts.map((c, i) => [i, c]);

  it('the play-time histogram is stacked by device form', () => {
    const playHistForms = {
      touch: [1, 0, 3, 0, 0, 0, 0],
      desktop: [0, 0, 2, 4, 0, 0, 0],
      unknown: [0, 0, 0, 1, 0, 0, 0],
    };
    const a = agg({ playHist: [1, 0, 5, 5, 0, 0, 0], playHistForms });
    const play = histogramSpec(a, 'play')!;
    expect(play.h).toEqual(pairs([1, 0, 5, 5, 0, 0, 0]));
    expect(play.series!.map((s) => [s.name, s.h])).toEqual([
      ['tactile', pairs(playHistForms.touch)],
      ['desktop', pairs(playHistForms.desktop)],
      ['inconnu', pairs(playHistForms.unknown)],
    ]);
    // a bar's segments: its counts per form, the empty ones left out
    expect(stackParts(play.series, 2, 2).map((p) => [p.name, p.count])).toEqual([
      ['tactile', 3],
      ['desktop', 2],
    ]);
    expect(stackParts(play.series, 0, 3).map((p) => p.count)).toEqual([4, 6, 1]);
    expect(stackParts(play.series, 1, 1)).toEqual([]);
  });

  it('the unknown form is left out once every player has one', () => {
    const zeros = [0, 0, 0, 0, 0, 0, 0];
    const playHistForms = { touch: [1, 0, 0, 0, 0, 0, 0], desktop: zeros, unknown: zeros };
    const play = histogramSpec(agg({ playHist: [1, 0, 0, 0, 0, 0, 0], playHistForms }), 'play')!;
    expect(play.series!.map((s) => s.name)).toEqual(['tactile', 'desktop']);
  });

  it('is in one colour without the forms: an older cached result, the launches', () => {
    const hist = [1, 0, 0, 0, 0, 0, 0];
    expect(histogramSpec(agg({ playHist: hist }), 'play')!.series).toBeUndefined();
    const playHistForms = { touch: hist, desktop: [], unknown: hist };
    expect(histogramSpec(agg({ playHist: hist, playHistForms }), 'play')!.series).toBeUndefined();
    const all = { touch: hist, desktop: hist, unknown: hist };
    const a = agg({ launchesHist: hist, playHistForms: all });
    expect(histogramSpec(a, 'launches')!.series).toBeUndefined();
    expect(stackParts(undefined, 0, 0)).toEqual([]);
  });

  it('a missing histogram or settings block is hidden', () => {
    // an older Worker's cached result: no histogram, no button
    expect(histogramSpec(agg({}), 'launches')).toBeNull();
    expect(histogramSpec(agg({ playHist: [1, 2] }), 'play')).toBeNull();
  });
});

describe('first-win chart', () => {
  it('is shown even without data, with a note in place of the chart', () => {
    const specs = chartSpecs({ ...stats, firstWin: [] }, level({ goldMoves: 10 }));
    const tries = specs.at(-1)!;
    expect(tries.title).toBe('Essais avant la 1re victoire');
    expect(tries.empty).toBe(
      'Pas encore de données : comptée pour les niveaux gagnés pour la première fois depuis la version 1.1.3.',
    );
    // with data: a chart
    expect(chartSpecs(stats, level({ goldMoves: 10 })).at(-1)!.empty).toBeUndefined();
  });

  it('is the only section of a level without any data', () => {
    const none = { ...stats, moves: [], timeDs: [], masterMoves: [], firstWin: [] };
    expect(chartSpecs(none, level({ goldMoves: 10 })).map((s) => s.title)).toEqual([
      'Essais avant la 1re victoire',
    ]);
  });
});

describe('activeDaysSpec', () => {
  const agg = (over: Partial<StatsAggregates>): StatsAggregates => ({
    players: { active7: 0, active30: 3, total: 3 },
    medianLaunches: null,
    medianPlayMs: null,
    levels: {},
    chapters: [],
    ...over,
  });
  // the 30 days ending on 2026-12-09
  const activeDays = Array.from({ length: 30 }, (_, i): [string, number] => [
    new Date(Date.UTC(2026, 11, 9 - 29 + i)).toISOString().slice(0, 10),
    i === 28 ? 2 : i === 29 ? 3 : 0,
  ]);

  it('one bar per day, labelled by its short French date', () => {
    const spec = activeDaysSpec(agg({ activeDays }))!;
    expect(spec.h).toHaveLength(30);
    expect(spec.h[0]).toEqual([0, 0]);
    expect(spec.h.at(-1)).toEqual([29, 3]);
    expect(spec.extent).toEqual([0, 29]);
    expect(spec.tick!(0)).toBe('10 nov.');
    expect(spec.tick!(29)).toBe('9 déc.');
    expect(spec.range(29, 29)).toBe('9 déc.');
  });

  it('is split by device form when the aggregates have it', () => {
    const zeros = activeDays.map(() => 0);
    const touch = activeDays.map(([, n]) => n);
    const activeDaysForms = { touch, desktop: zeros, unknown: zeros };
    const spec = activeDaysSpec(agg({ activeDays, activeDaysForms }))!;
    expect(spec.series!.map((s) => s.name)).toEqual(['tactile', 'desktop']);
    expect(spec.series![0]!.h).toEqual(spec.h);
    expect(activeDaysSpec(agg({ activeDays }))!.series).toBeUndefined();
  });

  it('is hidden without activeDays (an older cached aggregate)', () => {
    expect(activeDaysSpec(agg({}))).toBeNull();
  });
});

describe('arcade charts', () => {
  const arcade: NonNullable<StatsAggregates['arcade']> = {
    players: 3,
    best: [0, 2, 0, 1, ...new Array(36).fill(0)],
    runsByDay: [
      { day: '2026-12-09', runs: 4 },
      { day: '2026-12-10', runs: 6 },
    ],
    medianMs: 15_000,
    deaths: {},
    pieces: [],
  };

  it('the players by their best: 15 s buckets up to the last one played', () => {
    const spec = arcadeBestSpec(arcade);
    expect(spec.h).toEqual([
      [1, 2],
      [3, 1],
    ]);
    expect(spec.extent).toEqual([0, 3]);
    expect(spec.tick!(3)).toBe('0:45');
    expect(spec.range(1, 1)).toBe('0:15–0:30');
    expect(spec.summary).toBe('3 joueurs');
  });

  it('the runs per day count runs, not players', () => {
    const spec = arcadeRunsSpec(arcade);
    expect(spec.h).toEqual([
      [0, 4],
      [1, 6],
    ]);
    expect(spec.tick!(1)).toBe('10 déc.');
    expect(spec.unit!(6)).toBe('6 parties');
    expect(spec.summary).toBe('10 parties');
  });
});
