import { expect, test } from 'vitest';
import { SENT_MAX, defaultSave, type SaveData, type SavedReplay } from '../save';
import { mergeSaves, sameCloudContent } from './merge';

const save = (patch: Partial<SaveData> = {}): SaveData => ({ ...defaultSave(), ...patch });
const rep = (moves: string, savedAt: number): SavedReplay => ({ mode: 'normal', moves, savedAt });

test('levels: completed OR, lowest moves and times, best medals', () => {
  const local = save({
    levels: {
      a: {
        completed: true,
        bestMoves: 40,
        bestTimeMs: 9000,
        masterBestMoves: 50,
        masterBestTimeMs: 20000,
        medals: { moves: 'silver', master: 'master' },
      },
    },
  });
  const remote = save({
    levels: {
      a: {
        completed: false,
        bestMoves: 38,
        bestTimeMs: 9500,
        masterBestMoves: 52,
        masterBestTimeMs: 18000,
        medals: { moves: 'gold', time: 'bronze', master: 'grandMaster' },
      },
    },
  });
  expect(mergeSaves(local, remote, 'sync').merged.levels.a).toEqual({
    completed: true,
    bestMoves: 38,
    bestTimeMs: 9000,
    masterBestMoves: 50,
    masterBestTimeMs: 18000,
    medals: { moves: 'gold', time: 'bronze', master: 'grandMaster' },
  });
});

test('a level on one side only is kept', () => {
  const l = { completed: true, bestMoves: 3, medals: {} };
  const r = { completed: true, bestMoves: 9, medals: { moves: 'bronze' as const } };
  const m = mergeSaves(save({ levels: { a: l } }), save({ levels: { b: r } }), 'sync').merged;
  expect(m.levels).toEqual({ a: l, b: r });
});

test('achievements: union, earlier date', () => {
  const m = mergeSaves(
    save({ achievements: { x: 10, y: 50 } }),
    save({ achievements: { y: 30, z: 70 } }),
    'sync',
  ).merged;
  expect(m.achievements).toEqual({ x: 10, y: 30, z: 70 });
});

test('the settings are always the local ones', () => {
  const local = save();
  local.settings.sound = false;
  const remote = save();
  expect(mergeSaves(local, remote, 'sync').merged.settings).toEqual(local.settings);
  expect(mergeSaves(local, remote, 'first').merged.settings).toEqual(local.settings);
});

test('sync: the latest replay wins', () => {
  const older = rep('UU', 100);
  const newer = rep('DD', 200);
  expect(
    mergeSaves(save({ replays: { a: older } }), save({ replays: { a: newer } }), 'sync').merged
      .replays.a,
  ).toEqual(newer);
  expect(
    mergeSaves(save({ replays: { a: newer } }), save({ replays: { a: older } }), 'sync').merged
      .replays.a,
  ).toEqual(newer);
});

test('sync: a newer tombstone deletes, an older one does not', () => {
  const r = rep('UU', 200);
  const deleted = mergeSaves(
    save({ replays: { a: r } }),
    save({ replayDeletions: { a: 300 } }),
    'sync',
  ).merged;
  expect(deleted.replays.a).toBeUndefined();
  expect(deleted.replayDeletions.a).toBe(300);
  const kept = mergeSaves(
    save({ replays: { a: r } }),
    save({ replayDeletions: { a: 100 } }),
    'sync',
  ).merged;
  expect(kept.replays.a).toEqual(r);
  expect(kept.replayDeletions.a).toBeUndefined();
});

test('first: the remote replay wins a conflict and the local one is reported', () => {
  const local = rep('UU', 900);
  const remote = rep('DD', 100);
  const res = mergeSaves(
    save({ replays: { 'pc-3': local } }),
    save({ replays: { 'pc-3': remote } }),
    'first',
  );
  expect(res.merged.replays['pc-3']).toEqual(remote);
  expect(res.conflicts).toEqual([{ levelId: 'pc-3', local }]);
  const same = mergeSaves(
    save({ replays: { 'pc-3': rep('DD', 900) } }),
    save({ replays: { 'pc-3': rep('DD', 100) } }),
    'first',
  );
  expect(same.conflicts).toEqual([]);
});

test('first: a local replay with no remote one is kept, no conflict', () => {
  const local = rep('UU', 5);
  const res = mergeSaves(save({ replays: { a: local } }), save(), 'first');
  expect(res.merged.replays.a).toEqual(local);
  expect(res.conflicts).toEqual([]);
});

test('sync: a newer remote resetAt replaces everything but the settings', () => {
  const local = save({
    levels: { a: { completed: true, bestMoves: 3, medals: {} } },
    achievements: { x: 1 },
    replays: { a: rep('U', 900) },
  });
  local.settings.sound = false;
  const remote = save({ resetAt: 500 });
  const m = mergeSaves(local, remote, 'sync').merged;
  expect(m).toEqual({ ...remote, settings: local.settings });
});

test('sync: a newer local resetAt keeps local as it is', () => {
  const local = save({ resetAt: 800, levels: {} });
  const remote = save({ levels: { a: { completed: true, medals: {} } }, resetAt: 100 });
  expect(mergeSaves(local, remote, 'sync').merged).toEqual(local);
});

test('first: resetAt ignored by the rules, the larger one kept', () => {
  const l = { completed: true, medals: {} };
  const m = mergeSaves(save({ resetAt: 10 }), save({ resetAt: 500, levels: {} }), 'first').merged;
  expect(m.resetAt).toBe(500);
  const kept = mergeSaves(save({ levels: { a: l } }), save({ resetAt: 500 }), 'first').merged;
  expect(kept.levels.a).toEqual(l);
});

test('merging twice changes nothing', () => {
  const local = save({
    levels: { a: { completed: true, bestMoves: 40, medals: { moves: 'silver' } } },
    achievements: { x: 5 },
    replays: { a: rep('UU', 100), b: rep('LL', 400) },
    replayDeletions: { c: 50 },
  });
  const remote = save({
    levels: { a: { completed: true, bestMoves: 38, medals: {} } },
    replays: { a: rep('DD', 200), c: rep('RR', 10) },
    replayDeletions: { b: 300 },
  });
  const m = mergeSaves(local, remote, 'sync').merged;
  expect(mergeSaves(m, remote, 'sync').merged).toEqual(m);
  expect(m.replays).toEqual({ a: rep('DD', 200), b: rep('LL', 400) });
  expect(m.replayDeletions).toEqual({ c: 50 });
});

test('sameCloudContent ignores the settings only', () => {
  const a = save({ achievements: { x: 1 } });
  const b = save({ achievements: { x: 1 } });
  b.settings.sound = false;
  expect(sameCloudContent(a, b)).toBe(true);
  expect(sameCloudContent(a, save())).toBe(false);
});

test('trigram: the local one when set, else the remote one', () => {
  const both = mergeSaves(save({ trigram: 'ABC' }), save({ trigram: 'XYZ' }), 'sync');
  expect(both.merged.trigram).toBe('ABC');
  expect(mergeSaves(save(), save({ trigram: 'XYZ' }), 'first').merged.trigram).toBe('XYZ');
  expect('trigram' in mergeSaves(save(), save(), 'sync').merged).toBe(false);
});

test('sent: union without duplicates on (level, at), the newest SENT_MAX kept', () => {
  const m = mergeSaves(
    save({
      sent: [
        { level: 'a', at: 10 },
        { level: 'b', at: 30 },
      ],
    }),
    save({
      sent: [
        { level: 'a', at: 10 },
        { level: 'a', at: 20 },
      ],
    }),
    'sync',
  ).merged;
  expect([...m.sent!].sort((x, y) => x.at - y.at)).toEqual([
    { level: 'a', at: 10 },
    { level: 'a', at: 20 },
    { level: 'b', at: 30 },
  ]);
  const many = (from: number) =>
    Array.from({ length: SENT_MAX }, (_, i) => ({ level: 'x', at: from + i }));
  const big = mergeSaves(save({ sent: many(0) }), save({ sent: many(SENT_MAX) }), 'sync').merged;
  expect(big.sent).toHaveLength(SENT_MAX);
  expect(Math.min(...big.sent!.map((e) => e.at))).toBe(SENT_MAX);
  expect('sent' in mergeSaves(save(), save(), 'sync').merged).toBe(false);
});

test('mergeSaves takes the stats field with the newer changed', () => {
  const a = { id: 'A'.repeat(22), since: 1, changed: 10 };
  const b = { id: null, since: 1, changed: 20 };
  expect(mergeSaves(save({ stats: a }), save({ stats: b }), 'sync').merged.stats).toEqual(b);
  expect(mergeSaves(save({ stats: b }), save({ stats: a }), 'first').merged.stats).toEqual(b);
  expect(mergeSaves(save(), save({ stats: a }), 'sync').merged.stats).toEqual(a);
  expect('stats' in mergeSaves(save(), save(), 'sync').merged).toBe(false);
});

test('mergeSaves settles two ids drawn at boot the same way on both devices', () => {
  const a = { id: 'A'.repeat(22), since: 1, changed: 0 };
  const c = { id: 'C'.repeat(22), since: 9, changed: 0 };
  expect(mergeSaves(save({ stats: a }), save({ stats: c }), 'sync').merged.stats).toEqual(a);
  expect(mergeSaves(save({ stats: c }), save({ stats: a }), 'sync').merged.stats).toEqual(a);
});

test('mergeSaves takes the ranking field with the newer changed; a tie the same on both sides', () => {
  const a = { choice: 'anonymous', id: 'A'.repeat(22), changed: 10 } as const;
  const b = { choice: 'initials', id: 'B'.repeat(22), changed: 20 } as const;
  const off = { choice: 'off', id: null, changed: 10 } as const;
  expect(mergeSaves(save({ ranking: a }), save({ ranking: b }), 'sync').merged.ranking).toEqual(b);
  expect(mergeSaves(save({ ranking: b }), save({ ranking: a }), 'first').merged.ranking).toEqual(b);
  expect(mergeSaves(save(), save({ ranking: a }), 'sync').merged.ranking).toEqual(a);
  expect(mergeSaves(save({ ranking: a }), save({ ranking: off }), 'sync').merged.ranking).toEqual(
    off,
  );
  expect(mergeSaves(save({ ranking: off }), save({ ranking: a }), 'sync').merged.ranking).toEqual(
    off,
  );
  expect('ranking' in mergeSaves(save(), save(), 'sync').merged).toBe(false);
});

test("a first connection keeps the Drive save's ranking choice over the welcome's answer", () => {
  // this device's choice is its welcome's own answer (same date)
  const local = { choice: 'anonymous', id: 'A'.repeat(22), changed: 200 } as const;
  const remote = { choice: 'initials', id: 'B'.repeat(22), changed: 100 } as const;
  const first = (r: Partial<SaveData>) =>
    mergeSaves(save({ ranking: local, welcomed: 200 }), save(r), 'first').merged;
  expect(first({ ranking: remote, welcomed: 90 }).ranking).toEqual(remote);
  // the Drive save never welcomed: the newer change wins, as in a sync
  expect(first({ ranking: remote }).ranking).toEqual(local);
  // the Drive save welcomed but without a ranking choice: the usual merge
  expect(first({ welcomed: 90 }).ranking).toEqual(local);
  // no choice here: the Drive save's
  const none = mergeSaves(save(), save({ ranking: remote, welcomed: 90 }), 'first').merged;
  expect(none.ranking).toEqual(remote);
  // a sync is unchanged: the newer change wins
  const sync = mergeSaves(
    save({ ranking: local, welcomed: 200 }),
    save({ ranking: remote, welcomed: 90 }),
    'sync',
  );
  expect(sync.merged.ranking).toEqual(local);
});

test('a first connection keeps a ranking choice changed after the welcome when it is newer', () => {
  // changed in Options after this device's welcome (e.g. while disconnected after a split)
  const local = { choice: 'off', id: null, changed: 300 } as const;
  const remote = { choice: 'initials', id: 'B'.repeat(22), changed: 100 } as const;
  const merged = (r: { choice: 'initials'; id: string; changed: number }) =>
    mergeSaves(save({ ranking: local, welcomed: 150 }), save({ ranking: r, welcomed: 90 }), 'first')
      .merged.ranking;
  expect(merged(remote)).toEqual(local);
  // a newer change on the Drive save still wins, as in a sync
  const later = { ...remote, changed: 400 };
  expect(merged(later)).toEqual(later);
});

test('mergeSaves keeps the earliest welcomed date', () => {
  expect(mergeSaves(save({ welcomed: 50 }), save({ welcomed: 20 }), 'sync').merged.welcomed).toBe(
    20,
  );
  expect(mergeSaves(save({ welcomed: 20 }), save({ welcomed: 50 }), 'sync').merged.welcomed).toBe(
    20,
  );
  expect(mergeSaves(save(), save({ welcomed: 50 }), 'first').merged.welcomed).toBe(50);
  expect(mergeSaves(save({ welcomed: 50 }), save(), 'sync').merged.welcomed).toBe(50);
  expect('welcomed' in mergeSaves(save(), save(), 'sync').merged).toBe(false);
});

test('a reset merge keeps the ranking identity and the welcome date of both sides', () => {
  const a = { choice: 'anonymous', id: 'A'.repeat(22), changed: 10 } as const;
  // the newer save comes from a file without them: they stay
  const remote = mergeSaves(save({ ranking: a, welcomed: 4 }), save({ resetAt: 500 }), 'sync');
  expect([remote.merged.resetAt, remote.merged.ranking, remote.merged.welcomed]).toEqual([
    500,
    a,
    4,
  ]);
  const local = mergeSaves(save({ resetAt: 800 }), save({ ranking: a, welcomed: 4 }), 'sync');
  expect([local.merged.resetAt, local.merged.ranking, local.merged.welcomed]).toEqual([800, a, 4]);
  // both have one: merged as usual
  const off = { choice: 'off', id: null, changed: 20 } as const;
  const both = mergeSaves(save({ ranking: off }), save({ ranking: a, resetAt: 500 }), 'sync');
  expect(both.merged.ranking).toEqual(off);
});

test("a reset merge carries the newer save's stats field", () => {
  const a = { id: 'A'.repeat(22), since: 1, changed: 10 };
  const b = { id: 'B'.repeat(22), since: 30, changed: 30 };
  const remote = mergeSaves(save({ stats: a }), save({ stats: b, resetAt: 500 }), 'sync').merged;
  expect(remote.stats).toEqual(b);
  const local = mergeSaves(save({ stats: a, resetAt: 800 }), save({ stats: b }), 'sync').merged;
  expect(local.stats).toEqual(a);
});

const DEV_A = 'A'.repeat(22);
const DEV_B = 'B'.repeat(22);
const dev = (launches: number, changed: number) => ({ launches, playMs: 0, attempts: {}, changed });

test('cloud merge merges play', () => {
  const local = save({ play: { devices: { [DEV_A]: dev(3, 10) }, gone: {}, firstWin: { x: 4 } } });
  const remote = save({ play: { devices: { [DEV_B]: dev(2, 20) }, gone: {}, firstWin: { x: 2 } } });
  for (const mode of ['sync', 'first'] as const) {
    expect(mergeSaves(local, remote, mode).merged.play).toEqual({
      devices: { [DEV_A]: dev(3, 10), [DEV_B]: dev(2, 20) },
      gone: {},
      firstWin: { x: 2 },
    });
  }
  expect(mergeSaves(save(), remote, 'sync').merged.play).toEqual(remote.play);
  expect('play' in mergeSaves(save(), save(), 'sync').merged).toBe(false);
});

test("a reset takes the winning save's play as is", () => {
  const old = { devices: { [DEV_A]: dev(9, 10) }, gone: {}, firstWin: { x: 1 } };
  const reset = { devices: { [DEV_B]: dev(1, 20) }, gone: { [DEV_A]: 15 }, firstWin: {} };
  const remote = mergeSaves(save({ play: old }), save({ play: reset, resetAt: 500 }), 'sync');
  expect(remote.merged.play).toEqual(reset);
  // an Erase: the reset save has no counters, none come from the other side
  const erased = mergeSaves(save({ play: old }), save({ resetAt: 500 }), 'sync');
  expect('play' in erased.merged).toBe(false);
  const local = mergeSaves(save({ play: reset, resetAt: 800 }), save({ play: old }), 'sync');
  expect(local.merged.play).toEqual(reset);
});

test('cloud merge keeps the larger arcade best; an equal one keeps the earlier date', () => {
  const a = { best: 5000, at: 100 };
  const b = { best: 7000, at: 300 };
  for (const mode of ['sync', 'first'] as const) {
    expect(mergeSaves(save({ arcade: a }), save({ arcade: b }), mode).merged.arcade).toEqual(b);
    expect(mergeSaves(save({ arcade: b }), save({ arcade: a }), mode).merged.arcade).toEqual(b);
    const earlier = { best: 7000, at: 200 };
    expect(mergeSaves(save({ arcade: b }), save({ arcade: earlier }), mode).merged.arcade).toEqual(
      earlier,
    );
    expect(mergeSaves(save({ arcade: earlier }), save({ arcade: b }), mode).merged.arcade).toEqual(
      earlier,
    );
  }
});

test('cloud merge takes the arcade best of the side that has one', () => {
  const b = { best: 7000, at: 300 };
  expect(mergeSaves(save(), save({ arcade: b }), 'sync').merged.arcade).toEqual(b);
  expect(mergeSaves(save({ arcade: b }), save(), 'first').merged.arcade).toEqual(b);
  expect('arcade' in mergeSaves(save(), save(), 'sync').merged).toBe(false);
});

test('the merge keeps the device of the faster best time, the same from both sides', () => {
  const at = (bestTimeMs: number, bestTimeForm?: 'touch' | 'desktop'): SaveData => ({
    ...defaultSave(),
    levels: {
      a: { completed: true, bestTimeMs, medals: {}, ...(bestTimeForm && { bestTimeForm }) },
    },
  });
  const form = (a: SaveData, b: SaveData) =>
    [mergeSaves(a, b, 'sync'), mergeSaves(b, a, 'sync')].map(
      (m) => m.merged.levels.a!.bestTimeForm,
    );
  expect(form(at(5, 'touch'), at(9, 'desktop'))).toEqual(['touch', 'touch']);
  // the faster one not noted: not the slower one's
  expect(form(at(5), at(9, 'desktop'))).toEqual([undefined, undefined]);
  // the same time, lost by an older version on one side; or on both devices
  expect(form(at(5), at(5, 'touch'))).toEqual(['touch', 'touch']);
  expect(form(at(5, 'touch'), at(5, 'desktop'))).toEqual(['desktop', 'desktop']);
});
