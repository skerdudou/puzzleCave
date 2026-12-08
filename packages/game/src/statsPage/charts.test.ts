import { describe, expect, it } from 'vitest';
import { resolveThresholds, type LevelData } from '@puzzlecave/core';
import { chartSpecs, histogramSpec, plural } from './charts';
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

describe('chartSpecs', () => {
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

  it('a missing histogram or settings block is hidden', () => {
    // an older Worker's cached result: no histogram, no button
    expect(histogramSpec(agg({}), 'launches')).toBeNull();
    expect(histogramSpec(agg({ playHist: [1, 2] }), 'play')).toBeNull();
  });
});
