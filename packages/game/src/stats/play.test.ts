import { describe, expect, test } from 'vitest';
import { defaultSave } from '../save';
import {
  ORPHAN_MS,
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
    expect(playTotals(m)).toEqual({ launches: 5, playMs: 0, attempts: { x: 3 } });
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
        [B]: counts({ launches: 4, playMs: 9, attempts: { x: 2 }, changed: 0 }),
      },
    });
    expect(playTotals(p)).toEqual({ launches: 5, playMs: 9, attempts: { x: 2 } });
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
        devices: { [A]: counts({ launches: 1, playMs: 1234, attempts: { x: 2 }, changed: 50 }) },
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
