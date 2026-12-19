import { describe, expect, test } from 'vitest';
import { arcade } from '@puzzlecave/core';
import { defaultSave } from '../save';
import {
  ORPHAN_MS,
  arcadeRunEnd,
  arcadeDurationsForms,
  arcadeTotals,
  countArcadeRun,
  countAttempt,
  countFirstWin,
  countLaunch,
  countPlay,
  hasOtherDevices,
  keepOnly,
  markGone,
  mergePlay,
  playStamp,
  playTotals,
  sanitisePlay,
  type ArcadeCounts,
  type DeviceCounts,
  type PlayData,
} from './play';

const A = 'AAAAAAAAAAAAAAAAAAAAAA';
const B = 'BBBBBBBBBBBBBBBBBBBBBB';
const C = 'CCCCCCCCCCCCCCCCCCCCCC';
const DAY = 24 * 3600 * 1000;

const counts = (patch: Partial<DeviceCounts> = {}): DeviceCounts => ({
  launches: 0,
  playMs: 0,
  attempts: {},
  changed: 0,
  ...patch,
});
const play = (patch: Partial<PlayData> = {}): PlayData => ({
  devices: {},
  gone: {},
  firstWin: {},
  ...patch,
});

describe('play', () => {
  test('merge keeps both devices compartments', () => {
    const a = play({ devices: { [A]: counts({ launches: 3, attempts: { x: 2 }, changed: 10 }) } });
    const b = play({ devices: { [B]: counts({ launches: 2, attempts: { x: 1 }, changed: 20 }) } });
    const m = mergePlay(a, b)!;
    expect(Object.keys(m.devices).sort()).toEqual([A, B]);
    expect(playTotals(m)).toMatchObject({ launches: 5, gameMs: 0, attempts: { x: 3 } });
    expect(mergePlay(a, undefined)).toBe(a);
    expect(mergePlay(undefined, b)).toBe(b);
    expect(mergePlay(undefined, undefined)).toBeUndefined();
  });

  test('merge takes the newer copy of a compartment', () => {
    const old = play({ devices: { [A]: counts({ launches: 9, changed: 10 }) } });
    const newer = play({ devices: { [A]: counts({ launches: 4, playMs: 7, changed: 20 }) } });
    expect(mergePlay(old, newer)!.devices[A]).toEqual(
      counts({ launches: 4, playMs: 7, changed: 20 }),
    );
    expect(mergePlay(newer, old)!.devices[A]).toEqual(
      counts({ launches: 4, playMs: 7, changed: 20 }),
    );
    // equal dates: each counter's larger value
    const x = play({ devices: { [A]: counts({ launches: 3, attempts: { l: 1 }, changed: 5 }) } });
    const y = play({
      devices: { [A]: counts({ playMs: 8, attempts: { l: 2, m: 1 }, changed: 5 }) },
    });
    expect(mergePlay(x, y)!.devices[A]).toEqual(
      counts({ launches: 3, playMs: 8, attempts: { l: 2, m: 1 }, changed: 5 }),
    );
  });

  test('a gone mark removes an older compartment and is dropped by a newer one', () => {
    const shared = play({
      devices: { [A]: counts({ launches: 2, changed: 10 }), [B]: counts({ changed: 10 }) },
    });
    const left = play({ devices: { [B]: counts({ changed: 10 }) }, gone: { [A]: 15 } });
    const m = mergePlay(shared, left)!;
    expect(Object.keys(m.devices)).toEqual([B]);
    expect(m.gone).toEqual({ [A]: 15 });
    // A counted again after it left: it comes back, the mark goes
    const back = play({ devices: { [A]: counts({ launches: 3, changed: 30 }) } });
    const again = mergePlay(m, back)!;
    expect(again.devices[A]).toEqual(counts({ launches: 3, changed: 30 }));
    expect(again.gone).toEqual({});
    // two marks: the later one
    expect(mergePlay(play({ gone: { [C]: 5 } }), play({ gone: { [C]: 8 } }))!.gone).toEqual({
      [C]: 8,
    });
  });

  test('firstWin keeps the lower', () => {
    const m = mergePlay(play({ firstWin: { x: 4, y: 2 } }), play({ firstWin: { x: 3, z: 7 } }))!;
    expect(m.firstWin).toEqual({ x: 3, y: 2, z: 7 });
  });

  test('hasOtherDevices ignores own, gone and orphaned (older than ORPHAN_MS) devices', () => {
    const now = 100 * DAY;
    expect(hasOtherDevices(undefined, A, now)).toBe(false);
    expect(hasOtherDevices(play({ devices: { [A]: counts({ changed: now }) } }), A, now)).toBe(
      false,
    );
    const orphan = play({ devices: { [B]: counts({ changed: now - ORPHAN_MS - 1 }) } });
    expect(hasOtherDevices(orphan, A, now)).toBe(false);
    const gone = play({ devices: { [B]: counts({ changed: now - DAY }) }, gone: { [B]: now } });
    expect(hasOtherDevices(gone, A, now)).toBe(false);
    const live = play({ devices: { [B]: counts({ changed: now - ORPHAN_MS }) } });
    expect(hasOtherDevices(live, A, now)).toBe(true);
  });

  test('an orphan still counts in the totals', () => {
    const p = play({
      devices: {
        [A]: counts({ launches: 1, changed: 100 * DAY }),
        [B]: counts({ launches: 4, gameMs: 9, attempts: { x: 2 }, changed: 0 }),
      },
    });
    expect(playTotals(p)).toMatchObject({ launches: 5, gameMs: 9, attempts: { x: 2 } });
  });

  test('keepOnly keeps the own compartment, clears gone and firstWin', () => {
    const p = play({
      devices: { [A]: counts({ launches: 1, changed: 3 }), [B]: counts({ launches: 2 }) },
      gone: { [C]: 4 },
      firstWin: { x: 2 },
    });
    expect(keepOnly(p, A)).toEqual(play({ devices: { [A]: counts({ launches: 1, changed: 3 }) } }));
    expect(keepOnly(p, C)).toEqual(play());
    expect(keepOnly(undefined, A)).toBeUndefined();
    // the original is not changed
    expect(Object.keys(p.devices)).toEqual([A, B]);
  });

  test('markGone removes the compartment and dates the mark', () => {
    const p = play({ devices: { [A]: counts({ changed: 3 }), [B]: counts() } });
    expect(markGone(p, A, 50)).toEqual(play({ devices: { [B]: counts() }, gone: { [A]: 50 } }));
    expect(markGone(undefined, A, 50)).toEqual(play({ gone: { [A]: 50 } }));
    expect(Object.keys(p.devices)).toEqual([A, B]);
  });

  test('playStamp is the latest changed or gone date', () => {
    expect(playStamp(undefined)).toBe(0);
    expect(playStamp(play())).toBe(0);
    const p = play({ devices: { [A]: counts({ changed: 30 }), [B]: counts({ changed: 10 }) } });
    expect(playStamp(p)).toBe(30);
    expect(playStamp({ ...p, gone: { [C]: 40 } })).toBe(40);
  });

  test('sanitisePlay drops a malformed field', () => {
    expect(sanitisePlay(undefined)).toBeUndefined();
    expect(sanitisePlay('x')).toBeUndefined();
    expect(sanitisePlay([])).toBeUndefined();
    const ok = play({
      devices: { [A]: counts({ launches: 2, playMs: 5, attempts: { x: 1 }, changed: 7 }) },
      gone: { [B]: 3 },
      firstWin: { x: 1 },
    });
    expect(sanitisePlay(JSON.parse(JSON.stringify(ok)))).toEqual(ok);
    expect(
      sanitisePlay({
        devices: {
          [A]: counts({ launches: 2 }),
          [B]: { launches: -1, playMs: 0, attempts: {}, changed: 0 },
          [C]: { launches: 1, playMs: 0, attempts: { x: 1.5 }, changed: 0 },
          'not-an-id': counts(),
        },
        gone: { [B]: 'soon', [C]: 4 },
        firstWin: { x: 0, y: 2, z: 'a' },
      }),
    ).toEqual(
      play({ devices: { [A]: counts({ launches: 2 }) }, gone: { [C]: 4 }, firstWin: { y: 2 } }),
    );
    expect(sanitisePlay({ devices: 3 })).toEqual(play());
  });

  test('counting goes into this device compartment and dates it', () => {
    const d = defaultSave();
    countLaunch(d, A, 10);
    countPlay(d, A, 1234.4, 20);
    countPlay(d, A, 0, 30);
    countAttempt(d, A, 'x', 40);
    countAttempt(d, A, 'x', 50);
    expect(d.play).toEqual(
      play({
        devices: { [A]: counts({ launches: 1, gameMs: 1234, attempts: { x: 2 }, changed: 50 }) },
      }),
    );
    // a clock set back never dates the compartment earlier
    countLaunch(d, A, 5);
    expect(d.play!.devices[A]!.changed).toBe(50);
  });

  test('countFirstWin sets the attempts of every compartment, once', () => {
    const d = defaultSave();
    countFirstWin(d, 'x');
    expect(d.play?.firstWin.x).toBeUndefined();
    d.play = play({
      devices: { [A]: counts({ attempts: { x: 2 } }), [B]: counts({ attempts: { x: 3 } }) },
    });
    countFirstWin(d, 'x');
    expect(d.play.firstWin).toEqual({ x: 5 });
    countAttempt(d, A, 'x', 9);
    countFirstWin(d, 'x');
    expect(d.play.firstWin).toEqual({ x: 5 });
  });
});

describe('arcade runs', () => {
  const NOW = 100 * DAY + 5000;
  const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);
  const arcadeOf = (patch: Partial<ArcadeCounts> = {}): ArcadeCounts => ({
    runs: 0,
    bestMs: 0,
    byDay: {},
    durations: [],
    deaths: {},
    pieces: {},
    ...patch,
  });

  test('a run ended counts once: runs, the day, its duration bucket, its death, its piece', () => {
    const d = defaultSave();
    countArcadeRun(d, A, { ms: 47_000, cause: 'rock', phase: 2, piece: 'maze11' }, NOW);
    expect(d.play!.devices[A]).toEqual(
      counts({
        changed: NOW,
        arcade: arcadeOf({
          runs: 1,
          bestMs: 47_000,
          byDay: { [day(NOW)]: 1 },
          durations: [0, 0, 0, 1],
          deaths: { 'rock:2': 1 },
          pieces: { maze11: 1 },
          deathTimes: { 'rock:3': 1 },
        }),
      }),
    );
    // a shorter run: counted, the best kept; past the last bucket, in the last one
    countArcadeRun(d, A, { ms: 3000, cause: 'red', phase: 0, piece: 'open' }, NOW + 1);
    countArcadeRun(d, A, { ms: 3_600_000, cause: 'rock', phase: 2, piece: 'maze11' }, NOW + 2);
    const a = d.play!.devices[A]!.arcade!;
    expect(a.runs).toBe(3);
    expect(a.bestMs).toBe(3_600_000);
    expect(a.byDay).toEqual({ [day(NOW)]: 3 });
    expect(a.durations).toHaveLength(40);
    expect([a.durations[0], a.durations[3], a.durations[39]]).toEqual([1, 1, 1]);
    expect(a.deaths).toEqual({ 'rock:2': 2, 'red:0': 1 });
    expect(a.pieces).toEqual({ maze11: 2, open: 1 });
    // the cause and the duration bucket, the last taking the longer runs
    expect(a.deathTimes).toEqual({ 'rock:3': 1, 'red:0': 1, 'rock:39': 1 });
    countArcadeRun(d, A, { ms: 1000, cause: 'water', phase: 1, piece: 'ford7' }, NOW + 3);
    expect(d.play!.devices[A]!.arcade!.bestMs).toBe(3_600_000);
  });

  test('a run ended on the start counts nowhere: no run, no duration, no death, no piece', () => {
    const d = defaultSave();
    countArcadeRun(d, A, { ms: 5000, cause: 'red', phase: 0, piece: arcade.START_PIECE }, NOW);
    expect(d.play?.devices[A]?.arcade).toBeUndefined();
    countArcadeRun(d, A, { ms: 9000, cause: 'rock', phase: 2, piece: 'maze11' }, NOW + 1);
    countArcadeRun(d, A, { ms: 20_000, cause: 'water', phase: 1, piece: 'start' }, NOW + 2);
    const a = d.play!.devices[A]!.arcade!;
    expect(a.runs).toBe(1);
    expect(a.bestMs).toBe(9000);
    expect(a.byDay).toEqual({ [day(NOW)]: 1 });
    expect(a.durations.reduce((s, n) => s + n, 0)).toBe(1);
    expect(a.deaths).toEqual({ 'rock:2': 1 });
    expect(a.pieces).toEqual({ maze11: 1 });
  });

  test('a run given up counts as a run, its cause quit: never the best, never its piece', () => {
    const d = defaultSave();
    countArcadeRun(d, A, { ms: 9000, cause: 'rock', phase: 0, piece: 'maze11' }, NOW);
    countArcadeRun(d, A, { ms: 47_000, cause: 'quit', phase: 2, piece: 'ford7' }, NOW + 1);
    const a = d.play!.devices[A]!.arcade!;
    expect(a.runs).toBe(2);
    expect(a.bestMs).toBe(9000);
    expect(a.byDay).toEqual({ [day(NOW)]: 2 });
    expect(a.durations[3]).toBe(1);
    expect(a.deaths).toEqual({ 'rock:0': 1, 'quit:2': 1 });
    expect(a.deathTimes).toEqual({ 'rock:0': 1, 'quit:3': 1 });
    expect(a.pieces).toEqual({ maze11: 1 });
    // given up on the start: nowhere, as a death there
    countArcadeRun(d, A, { ms: 2000, cause: 'quit', phase: 0, piece: arcade.START_PIECE }, NOW + 2);
    expect(d.play!.devices[A]!.arcade!.runs).toBe(2);
    // read back from a save: the quit keys kept
    const back = sanitisePlay(JSON.parse(JSON.stringify(d.play)))!.devices[A]!.arcade!;
    expect(back.deaths).toEqual(a.deaths);
    expect(back.deathTimes).toEqual(a.deathTimes);
  });

  test("the run's end as the core has it: the cause, the phase and the piece under the player", () => {
    const run = new arcade.ArcadeRun(7);
    run.makeUpTo(200);
    run.status = 'dead';
    run.cause = 'rock';
    run.tick = 1880;
    run.player = { x: 150, y: 7 };
    expect(arcadeRunEnd(run)).toEqual({
      ms: 47_000,
      cause: 'rock',
      phase: 2,
      piece: run.pieceAt(150),
    });
    expect(arcadeRunEnd(run).piece).not.toBe('');
    // given up: the cause quit, whatever the core says
    run.status = 'playing';
    run.cause = null;
    expect(arcadeRunEnd(run, true).cause).toBe('quit');
  });

  test('byDay keeps the last 30 days only', () => {
    const d = defaultSave();
    countArcadeRun(d, A, { ms: 1000, cause: 'red', phase: 0, piece: 'open' }, NOW - 30 * DAY);
    countArcadeRun(d, A, { ms: 1000, cause: 'red', phase: 0, piece: 'open' }, NOW - 29 * DAY);
    countArcadeRun(d, A, { ms: 1000, cause: 'red', phase: 0, piece: 'open' }, NOW);
    expect(d.play!.devices[A]!.arcade!.byDay).toEqual({
      [day(NOW - 29 * DAY)]: 1,
      [day(NOW)]: 1,
    });
    expect(d.play!.devices[A]!.arcade!.runs).toBe(3);
  });

  test("two devices' compartments add up in the totals (the best: the larger)", () => {
    expect(arcadeTotals(undefined)).toBeUndefined();
    expect(arcadeTotals(play({ devices: { [A]: counts() } }))).toBeUndefined();
    const p = play({
      devices: {
        [A]: counts({
          arcade: arcadeOf({
            runs: 2,
            bestMs: 20_000,
            byDay: { '2026-12-01': 1, '2026-12-02': 1 },
            durations: [1, 1],
            deaths: { 'red:0': 2 },
            pieces: { start: 1, snake7: 1 },
          }),
        }),
        [B]: counts({
          arcade: arcadeOf({
            runs: 3,
            bestMs: 50_000,
            byDay: { '2026-12-02': 3 },
            durations: [0, 1, 1, 1],
            deaths: { 'red:0': 1, 'water:1': 2 },
            pieces: { snake7: 2, ford7: 1 },
            deathTimes: { 'water:2': 1, 'red:1': 1 },
          }),
        }),
        [C]: counts(),
      },
    });
    expect(arcadeTotals(p)).toEqual(
      arcadeOf({
        runs: 5,
        bestMs: 50_000,
        byDay: { '2026-12-01': 1, '2026-12-02': 4 },
        durations: [1, 2, 1, 1],
        deaths: { 'red:0': 3, 'water:1': 2 },
        pieces: { start: 1, snake7: 3, ford7: 1 },
        // only the device that counts them (its keys sorted)
        deathTimes: { 'red:1': 1, 'water:2': 1 },
      }),
    );
    expect(Object.keys(arcadeTotals(p)!.deathTimes!)).toEqual(['red:1', 'water:2']);
    // no device counting them: none
    delete p.devices[B]!.arcade!.deathTimes;
    expect(arcadeTotals(p)!.deathTimes).toBeUndefined();
  });

  test('the totals list their keys sorted: the same totals, the same text, whatever the order', () => {
    const one = arcadeOf({
      runs: 1,
      byDay: { '2026-12-02': 1 },
      deaths: { 'water:1': 1 },
      pieces: { snake7: 1 },
    });
    const two = arcadeOf({
      runs: 1,
      byDay: { '2026-12-01': 1 },
      deaths: { 'red:0': 1 },
      pieces: { ford7: 1 },
    });
    const ab = arcadeTotals(
      play({ devices: { [A]: counts({ arcade: one }), [B]: counts({ arcade: two }) } }),
    );
    const ba = arcadeTotals(
      play({ devices: { [B]: counts({ arcade: two }), [A]: counts({ arcade: one }) } }),
    );
    expect(JSON.stringify(ab)).toBe(JSON.stringify(ba));
    expect(Object.keys(ab!.byDay)).toEqual(['2026-12-01', '2026-12-02']);
    expect(Object.keys(ab!.deaths)).toEqual(['red:0', 'water:1']);
    expect(Object.keys(ab!.pieces)).toEqual(['ford7', 'snake7']);
  });

  test('the totals keep the 30 latest days', () => {
    const days = (from: number, n: number) =>
      Object.fromEntries(Array.from({ length: n }, (_, i) => [day((from + i) * DAY), 1]));
    // two devices whose windows differ: 40 days between them
    const p = play({
      devices: {
        [A]: counts({ arcade: arcadeOf({ runs: 30, byDay: days(100, 30) }) }),
        [B]: counts({ arcade: arcadeOf({ runs: 30, byDay: days(110, 30) }) }),
      },
    });
    expect(Object.keys(arcadeTotals(p)!.byDay)).toEqual(Object.keys(days(110, 30)));
  });

  test('merge: the newer copy; equal dates, each counter its larger value', () => {
    const older = play({
      devices: { [A]: counts({ changed: 5, arcade: arcadeOf({ runs: 9 }) }) },
    });
    const newer = play({ devices: { [A]: counts({ changed: 6, arcade: arcadeOf({ runs: 1 }) }) } });
    expect(mergePlay(older, newer)!.devices[A]!.arcade!.runs).toBe(1);
    const x = play({
      devices: {
        [A]: counts({
          changed: 5,
          arcade: arcadeOf({
            runs: 2,
            bestMs: 9,
            byDay: { d1: 2 },
            durations: [2],
            deaths: { 'red:0': 2 },
            pieces: { a: 1 },
          }),
        }),
      },
    });
    const y = play({
      devices: {
        [A]: counts({
          changed: 5,
          arcade: arcadeOf({
            runs: 3,
            bestMs: 4,
            byDay: { d1: 1, d2: 2 },
            durations: [1, 2],
            deaths: { 'red:0': 1, 'rock:3': 2 },
            pieces: { a: 2, b: 1 },
            deathTimes: { 'red:0': 1, 'rock:7': 2 },
          }),
        }),
      },
    });
    // (x went through an older game: it lost its deathTimes, y's kept)
    expect(mergePlay(x, y)!.devices[A]!.arcade).toEqual(
      arcadeOf({
        runs: 3,
        bestMs: 9,
        byDay: { d1: 2, d2: 2 },
        durations: [2, 2],
        deaths: { 'red:0': 2, 'rock:3': 2 },
        pieces: { a: 2, b: 1 },
        deathTimes: { 'red:0': 1, 'rock:7': 2 },
      }),
    );
    x.devices[A]!.arcade!.deathTimes = { 'red:0': 2 };
    expect(mergePlay(x, y)!.devices[A]!.arcade!.deathTimes).toEqual({ 'red:0': 2, 'rock:7': 2 });
    // one copy without arcade runs: the other's
    const bare = play({ devices: { [A]: counts({ changed: 5 }) } });
    expect(mergePlay(bare, y)!.devices[A]!.arcade).toEqual(y.devices[A]!.arcade);
  });

  test('sanitise keeps good arcade counts and drops malformed ones (the compartment kept)', () => {
    const good = arcadeOf({
      runs: 2,
      bestMs: 9000,
      byDay: { '2026-12-01': 2 },
      durations: [2],
      deaths: { 'water:1': 2 },
      pieces: { ford7: 2 },
      deathTimes: { 'water:0': 2 },
    });
    const ok = play({ devices: { [A]: counts({ arcade: good }) } });
    expect(sanitisePlay(JSON.parse(JSON.stringify(ok)))).toEqual(ok);
    // a bad deathTimes is dropped alone (added later: the rest of the counts kept)
    for (const deathTimes of [{ 'water:40': 1 }, { 'fire:0': 1 }, { 'red:1': -1 }, 'x']) {
      const { deathTimes: _, ...rest } = good;
      expect(
        sanitisePlay({ devices: { [A]: { ...counts(), arcade: { ...good, deathTimes } } } }),
      ).toEqual(play({ devices: { [A]: counts({ arcade: rest }) } }));
    }
    for (const bad of [
      { ...good, runs: -1 },
      { ...good, durations: [1.5] },
      { ...good, durations: new Array(41).fill(0) },
      { ...good, deaths: { 'fire:1': 1 } },
      { ...good, deaths: { 'red:4': 1 } },
      { ...good, byDay: { yesterday: 1 } },
      { ...good, pieces: { 'a b': 1 } },
      'x',
    ])
      expect(
        sanitisePlay({ devices: { [A]: { ...counts({ launches: 1 }), arcade: bad } } }),
      ).toEqual(play({ devices: { [A]: counts({ launches: 1 }) } }));
  });

  test('sanitise takes out the runs ended on the start (counted before they counted nowhere)', () => {
    const old = arcadeOf({
      runs: 5,
      bestMs: 90000,
      byDay: { '2026-12-10': 1, '2026-12-11': 2, '2026-12-14': 2 },
      durations: [3, 1, 1],
      deaths: { 'red:0': 2, 'water:1': 3 },
      pieces: { start: 2, ford7: 3 },
    });
    const raw = play({ devices: { [A]: counts({ arcade: old }) } });
    expect(sanitisePlay(JSON.parse(JSON.stringify(raw)))!.devices[A]!.arcade).toEqual(
      arcadeOf({
        runs: 3,
        bestMs: 90000,
        // the oldest days lose them (the start runs were counted before 2026-12-12)
        byDay: { '2026-12-11': 1, '2026-12-14': 2 },
        durations: [1, 1, 1],
        deaths: { 'water:1': 3 },
        pieces: { ford7: 3 },
      }),
    );
  });

  test('keepOnly keeps the own arcade counts, a copy', () => {
    const p = play({
      devices: { [A]: counts({ arcade: arcadeOf({ runs: 2, pieces: { a: 1 } }) }) },
    });
    const kept = keepOnly(p, A)!;
    expect(kept.devices[A]!.arcade).toEqual(p.devices[A]!.arcade);
    kept.devices[A]!.arcade!.pieces.a = 5;
    expect(p.devices[A]!.arcade!.pieces.a).toBe(1);
  });
});

describe('game time', () => {
  test('a merge of copies of equal dates keeps it, though one lost it on an older version', () => {
    const kept = play({ devices: { [A]: counts({ changed: 5, gameMs: 70 }) } });
    const lost = play({ devices: { [A]: counts({ changed: 5 }) } });
    expect(mergePlay(kept, lost)!.devices[A]!.gameMs).toBe(70);
    expect(mergePlay(lost, kept)!.devices[A]!.gameMs).toBe(70);
  });

  test('the time of the older versions, menus included, is not in the totals', () => {
    const p = sanitisePlay({ devices: { [A]: counts({ playMs: 9000, gameMs: 70 }) } })!;
    expect(playTotals(p).gameMs).toBe(70);
  });
});

describe('device form', () => {
  test('countLaunch with a form writes it in the compartment', () => {
    const data = defaultSave();
    countLaunch(data, A, 1, 'touch');
    expect(data.play!.devices[A]!.form).toBe('touch');
    countLaunch(data, A, 2, 'desktop');
    expect(data.play!.devices[A]!.form).toBe('desktop');
    // an undetected form leaves the known one
    countLaunch(data, A, 3);
    expect(data.play!.devices[A]).toMatchObject({ launches: 3, form: 'desktop' });
  });

  test('sanitisePlay keeps a valid form and drops another value', () => {
    const p = sanitisePlay({
      devices: {
        [A]: { ...counts({ launches: 1 }), form: 'touch' },
        [B]: { ...counts({ launches: 2 }), form: 'phone' },
      },
    })!;
    expect(p.devices[A]).toEqual(counts({ launches: 1, form: 'touch' }));
    expect(p.devices[B]).toEqual(counts({ launches: 2 }));
  });

  test('a merge of copies of equal dates keeps the form, whichever side holds it', () => {
    const known = play({ devices: { [A]: counts({ changed: 5, form: 'touch' }) } });
    const without = play({ devices: { [A]: counts({ changed: 5 }) } });
    expect(mergePlay(known, without)!.devices[A]!.form).toBe('touch');
    expect(mergePlay(without, known)!.devices[A]!.form).toBe('touch');
    expect(mergePlay(without, without)!.devices[A]).toEqual(counts({ changed: 5 }));
  });

  test('playTotals sums the game time per form; a device without a form is in neither', () => {
    const p = play({
      devices: {
        [A]: counts({ gameMs: 60_000, form: 'touch' }),
        [B]: counts({ gameMs: 30_000, form: 'desktop' }),
        [C]: counts({ gameMs: 10_000 }),
      },
    });
    expect(playTotals(p)).toMatchObject({
      gameMs: 100_000,
      forms: { touch: 60_000, desktop: 30_000 },
    });
  });
});

test('the arcade durations per device form; undefined when no device with a run told', () => {
  const runs = (durations: number[]) => ({
    runs: 1,
    bestMs: 1,
    byDay: {},
    durations,
    deaths: {},
    pieces: {},
  });
  const untold = { [C]: counts({ arcade: runs([7]) }) };
  expect(arcadeDurationsForms(play({ devices: untold }))).toBeUndefined();
  const devices = {
    ...untold,
    [A]: counts({ form: 'touch', arcade: runs([1]) }),
    [B]: counts({ form: 'desktop', arcade: runs([0, 2]) }),
  };
  expect(arcadeDurationsForms(play({ devices }))).toEqual({ touch: [1], desktop: [0, 2] });
});
