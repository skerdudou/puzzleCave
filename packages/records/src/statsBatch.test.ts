import { describe, expect, it } from 'vitest';
import { parseTotals } from './statsBatch';

const ID = 'AAAAAAAAAAAAAAAAAAAAAA';
const level = (over: object = {}) => ({
  level: 'a',
  completed: true,
  bestMoves: 12,
  bestTimeMs: 34_000,
  medals: { moves: 'gold', time: 'silver', master: 'grandMaster' },
  attempts: 3,
  firstWin: 2,
  ...over,
});
const totals = (over: object = {}) => ({
  id: ID,
  version: '1.1.3',
  stamp: 1_700_000_000_000,
  launches: 2,
  gameMs: 60_000,
  levels: [level()],
  ...over,
});
const all = () => true;
const arcade = (over: object = {}) => ({
  runs: 3,
  bestMs: 47_000,
  byDay: { '2026-12-09': 1, '2026-12-10': 2 },
  durations: [1, 0, 1, 1],
  deaths: { 'red:0': 1, 'rock:2': 2 },
  pieces: { start: 1, maze11: 2 },
  ...over,
});

describe('parseTotals', () => {
  it('accepts well-formed totals', () => {
    expect(parseTotals(totals(), all)).toEqual(totals());
  });

  it('totals without settings are accepted', () => {
    const parsed = parseTotals(totals(), all);
    expect(parsed).not.toBeNull();
    expect(parsed).not.toHaveProperty('settings');
    expect(parsed).not.toHaveProperty('platform');
  });

  it('keeps the play time per device form; totals without it are accepted', () => {
    const forms = { touch: 40_000, desktop: 20_000 };
    expect(parseTotals(totals({ forms }), all)).toEqual(totals({ forms }));
    expect(parseTotals(totals(), all)).not.toHaveProperty('forms');
  });

  it('refuses a bad play time per device form', () => {
    for (const forms of [
      { touch: 40_000, desktop: 20_001 }, // more than gameMs
      { touch: -1, desktop: 0 },
      { touch: 0.5, desktop: 0 },
      { touch: 1 },
      null,
      'touch',
    ])
      expect(parseTotals(totals({ forms }), all)).toBeNull();
  });

  it('keeps good settings and platform', () => {
    const settings = { lang: 'fr', musicVolume: 0.5, cloud: true, ranking: 'anonymous' };
    expect(parseTotals(totals({ settings, platform: 'android' }), all)).toMatchObject({
      settings,
      platform: 'android',
    });
  });

  it('bad settings are dropped, the totals kept', () => {
    const settings = {
      lang: 'fr',
      unknown: 'x',
      touchControl: 'x'.repeat(17),
      repeatRate: 1001,
      dragStep: -1,
      sfxVolume: 'loud',
      music: 'yes',
      ranking: 'everyone',
      sfx: true,
    };
    const parsed = parseTotals(totals({ settings }), all);
    expect(parsed?.settings).toEqual({ lang: 'fr', sfx: true });
    expect(parsed?.launches).toBe(2);
    expect(parseTotals(totals({ settings: 'x' }), all)).not.toHaveProperty('settings');
  });

  it('platform must match [a-z0-9-]{1,16}', () => {
    for (const platform of ['Web', '', 'a'.repeat(17), 'we b', 3]) {
      expect(parseTotals(totals({ platform }), all)).not.toHaveProperty('platform');
    }
    expect(parseTotals(totals({ platform: 'a-1' }), all)?.platform).toBe('a-1');
  });

  it('drops unknown levels and keeps the rest', () => {
    const t = totals({ levels: [level({ level: 'a' }), level({ level: 'new' })] });
    const parsed = parseTotals(t, (l) => l === 'a');
    expect(parsed?.levels.map((l) => l.level)).toEqual(['a']);
  });

  it('accepts totals at the caps', () => {
    const t = totals({
      launches: 100_000,
      gameMs: 36_000_000_000,
      levels: [level({ attempts: 100_000, firstWin: 100_000 })],
    });
    expect(parseTotals(t, all)).not.toBeNull();
  });

  it('keeps the arcade totals', () => {
    const t = totals({ arcade: arcade() });
    expect(parseTotals(t, all)).toEqual(t);
    // at the caps: 40 buckets, 30 days, 16 death keys (a run given up too), 120 pieces
    const full = arcade({
      durations: new Array(40).fill(1),
      byDay: Object.fromEntries(
        Array.from({ length: 30 }, (_, i) => [`2026-11-${String(i + 1).padStart(2, '0')}`, 1]),
      ),
      deaths: Object.fromEntries(
        ['red', 'water', 'rock', 'quit'].flatMap((c) => [0, 1, 2, 3].map((p) => [`${c}:${p}`, 1])),
      ),
      pieces: Object.fromEntries(Array.from({ length: 120 }, (_, i) => [`p${i}`, 1])),
    });
    expect(parseTotals(totals({ arcade: full }), all)?.arcade).toEqual(full);
  });

  it('firstWin may exceed attempts', () => {
    const t = totals({ levels: [level({ attempts: 2, firstWin: 5, completed: true })] });
    expect(parseTotals(t, all)?.levels[0]).toMatchObject({ attempts: 2, firstWin: 5 });
  });

  it.each([
    ['a bad id', totals({ id: 'short' })],
    ['a body with seq', { ...totals(), seq: 1 }],
    ['a body with a device', { ...totals(), device: 'DDDDDDDDDDDDDDDDDDDDDD' }],
    ['no stamp', totals({ stamp: undefined })],
    ['a negative stamp', totals({ stamp: -1 })],
    ['a fractional stamp', totals({ stamp: 1.5 })],
    ['a negative number', totals({ gameMs: -1 })],
    ['launches 100 001', totals({ launches: 100_001 })],
    ['gameMs 36 000 000 001', totals({ gameMs: 36_000_000_001 })],
    ['attempts 100 001', totals({ levels: [level({ attempts: 100_001 })] })],
    ['firstWin 100 001', totals({ levels: [level({ firstWin: 100_001 })] })],
    ['a firstWin of 0', totals({ levels: [level({ firstWin: 0 })] })],
    ['an unknown medal', totals({ levels: [level({ medals: { moves: 'platinum' } })] })],
    ['firstWin on an uncompleted level', totals({ levels: [level({ completed: false })] })],
    ['a level twice', totals({ levels: [level(), level()] })],
    ['arcade not an object', totals({ arcade: [1] })],
    ['arcade without runs', totals({ arcade: arcade({ runs: undefined }) })],
    ['arcade negative best', totals({ arcade: arcade({ bestMs: -1 }) })],
    ['41 duration buckets', totals({ arcade: arcade({ durations: new Array(41).fill(0) }) })],
    ['a fractional bucket', totals({ arcade: arcade({ durations: [0.5] }) })],
    ['a foreign cause', totals({ arcade: arcade({ deaths: { 'fire:1': 1 } }) })],
    ['a phase past 3', totals({ arcade: arcade({ deaths: { 'red:4': 1 } }) })],
    ['a bad day', totals({ arcade: arcade({ byDay: { today: 1 } }) })],
    [
      '31 days',
      totals({
        arcade: arcade({
          byDay: Object.fromEntries(
            Array.from({ length: 31 }, (_, i) => [
              new Date(Date.UTC(2026, 10, 1) + i * 86_400_000).toISOString().slice(0, 10),
              1,
            ]),
          ),
        }),
      }),
    ],
    [
      '121 pieces',
      totals({
        arcade: arcade({
          pieces: Object.fromEntries(Array.from({ length: 121 }, (_, i) => [`p${i}`, 1])),
        }),
      }),
    ],
    ['a bad piece id', totals({ arcade: arcade({ pieces: { 'a b': 1 } }) })],
  ])('refuses %s', (_name, t) => {
    expect(parseTotals(t, all)).toBeNull();
  });
});

describe('the device of the times', () => {
  const level = { level: 'a', completed: true, bestTimeMs: 5, medals: {}, attempts: 1 };
  const arcade = { runs: 3, bestMs: 1, byDay: {}, durations: [3], deaths: {}, pieces: {} };
  const parse = (over: object) => parseTotals({ ...totals(), ...over }, () => true)!;

  it('is kept when it is one, else dropped (the totals stay)', () => {
    expect(parse({ levels: [{ ...level, timeForm: 'touch' }] }).levels[0]!.timeForm).toBe('touch');
    expect(parse({ levels: [{ ...level, timeForm: 'tv' }] }).levels[0]).toEqual(level);
  });

  it('the durations per device are parts of the durations, else dropped', () => {
    const forms = (touch: unknown, desktop: unknown) =>
      parse({ arcade: { ...arcade, durationsForms: { touch, desktop } } }).arcade!.durationsForms;
    expect(forms([2], [])).toEqual({ touch: [2], desktop: [] });
    for (const bad of [[4], [1, 1], [-1], 'x', undefined]) expect(forms(bad, [])).toBeUndefined();
    expect(forms([2], [2])).toBeUndefined();
  });

  it('the deaths by cause and duration bucket are kept when good, else dropped', () => {
    const times = (deathTimes: unknown) => parse({ arcade: { ...arcade, deathTimes } }).arcade!;
    expect(times({ 'rock:39': 1, 'red:0': 2 }).deathTimes).toEqual({ 'red:0': 2, 'rock:39': 1 });
    // a run given up: its own cause
    expect(times({ 'quit:5': 1 }).deathTimes).toEqual({ 'quit:5': 1 });
    // a bad key, a bad count, more deaths than runs: dropped, the arcade totals kept
    for (const bad of [{ 'rock:40': 1 }, { 'fire:0': 1 }, { 'red:0': 1.5 }, { 'red:0': 4 }, 'x'])
      expect(times(bad)).toEqual(arcade);
  });
});
