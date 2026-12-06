import { describe, expect, test } from 'vitest';
import { RunClock } from '../runClock';
import { defaultSave, type KV, type SaveData } from '../save';
import { STATS_KEYS, StatsTracker, recordChanged } from './tracker';

const ID_A = 'AAAAAAAAAAAAAAAAAAAAAA';
const ID_B = 'BBBBBBBBBBBBBBBBBBBBBB';
const KEY = STATS_KEYS.release;
const MIN = 60_000;

function memory(): KV & { map: Map<string, string> } {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => void map.set(k, v),
  };
}

function save(id: string | null = ID_A, levels: SaveData['levels'] = {}): SaveData {
  const d = defaultSave();
  d.stats = { id, since: 0, changed: 0 };
  d.levels = levels;
  return d;
}

/** A tracker whose first (full) batch for ID_A has been acknowledged: later batches are deltas. */
function synced(kv = memory(), data = save()): StatsTracker {
  const t = new StatsTracker(kv, KEY);
  const b = t.next(data, '1.0.0', 0)!;
  t.acknowledged(b.seq, b.id);
  return t;
}

describe('StatsTracker', () => {
  test('counts a launch, attempts, and play time between visible and hidden', () => {
    const t = synced();
    t.launch();
    t.visible(1000);
    t.attempt('1-1');
    t.attempt('1-1');
    t.attempt('1-2');
    t.endRun();
    t.hidden(1000 + 5 * MIN);
    const b = t.next(save(), '1.2.3', 2 * 3600_000)!;
    expect(b).toMatchObject({ id: ID_A, version: '1.2.3', launches: 1, playMs: 5 * MIN });
    expect(b.levels).toEqual([
      { level: '1-1', completed: false, medals: {}, attempts: 2 },
      { level: '1-2', completed: false, medals: {}, attempts: 1 },
    ]);
  });

  test('a send while visible counts the stretch so far and keeps it open', () => {
    const t = synced();
    t.visible(0);
    expect(t.next(save(), 'v', 2 * MIN)!.playMs).toBe(2 * MIN);
    t.hidden(5 * MIN);
    t.acknowledged(2, ID_A);
    expect(t.next(save(), 'v', 6 * MIN)!.playMs).toBe(3 * MIN);
  });

  test('caps one visible stretch at 30 minutes', () => {
    const t = synced();
    t.visible(0);
    t.hidden(3 * 3600_000);
    t.visible(4 * 3600_000);
    t.hidden(4 * 3600_000 + 10 * MIN);
    expect(t.next(save(), 'v', 5 * 3600_000)!.playMs).toBe(40 * MIN);
  });

  test('sets winAt on the first win only, with the attempts so far', () => {
    const t = synced();
    t.attempt('1-1');
    t.attempt('1-1');
    t.finished('1-1', false, true);
    t.attempt('1-1');
    t.finished('1-1', true, true);
    const won = save(ID_A, {
      '1-1': { completed: true, bestMoves: 12, medals: { moves: 'gold' } },
    });
    const b = t.next(won, 'v', 0)!;
    expect(b.levels).toEqual([
      {
        level: '1-1',
        completed: true,
        bestMoves: 12,
        medals: { moves: 'gold' },
        attempts: 3,
        winAt: 2,
      },
    ]);
    // a later win on a completed level sets nothing
    t.acknowledged(b.seq, b.id);
    t.attempt('1-1');
    t.finished('1-1', true, false);
    expect(t.next(won, 'v', 0)!.levels[0]!.winAt).toBeUndefined();
  });

  test('freezes pending into a batch with seq+1, resends the same batch until acknowledged', () => {
    const t = synced();
    t.attempt('1-1');
    t.endRun();
    const first = t.next(save(), 'v', 0)!;
    expect(first.seq).toBe(2);
    // counted meanwhile: pending, not the frozen batch
    t.attempt('1-2');
    t.endRun();
    expect(t.next(save(), 'v', 0)).toEqual(first);
    t.acknowledged(first.seq, first.id);
    const second = t.next(save(), 'v', 0)!;
    expect(second.seq).toBe(3);
    expect(second.levels.map((l) => l.level)).toEqual(['1-2']);
    // an acknowledgement of another batch changes nothing
    t.acknowledged(99, ID_A);
    expect(t.next(save(), 'v', 0)).toEqual(second);
  });

  test('nothing to send: no batch', () => {
    const t = synced();
    expect(t.next(save(), 'v', 0)).toBeNull();
  });

  test('full send: every level of the save when sentFor differs from the save data id', () => {
    const t = new StatsTracker(memory(), KEY);
    const data = save(ID_A, {
      '1-1': { completed: true, bestMoves: 10, bestTimeMs: 5000, medals: { time: 'silver' } },
      '1-2': { completed: false, medals: {} },
    });
    t.attempt('1-3');
    t.endRun();
    const b = t.next(data, 'v', 0)!;
    expect(b.seq).toBe(1);
    expect(b.levels).toEqual([
      {
        level: '1-1',
        completed: true,
        bestMoves: 10,
        bestTimeMs: 5000,
        medals: { time: 'silver' },
        attempts: 0,
      },
      { level: '1-2', completed: false, medals: {}, attempts: 0 },
      { level: '1-3', completed: false, medals: {}, attempts: 1 },
    ]);
    t.acknowledged(b.seq, b.id);
    // nothing new under the same id: nothing to send
    expect(t.next(data, 'v', 0)).toBeNull();
    // a new id (an erase, a merge): every level again
    data.stats!.id = ID_B;
    const again = t.next(data, 'v', 0)!;
    expect(again.id).toBe(ID_B);
    expect(again.levels.map((l) => l.level)).toEqual(['1-1', '1-2']);
  });

  test('only touched levels and levels with attempts otherwise', () => {
    const data = save(ID_A, {
      '1-1': { completed: true, bestMoves: 10, medals: {} },
      '1-2': { completed: true, bestMoves: 20, medals: {} },
      '1-3': { completed: true, bestMoves: 30, medals: {} },
    });
    const t = synced(memory(), data);
    t.attempt('1-1');
    t.finished('1-2', true, true);
    t.finished('1-3', true, false);
    const b = t.next(data, 'v', 0)!;
    expect(b.levels.map((l) => [l.level, l.attempts])).toEqual([
      ['1-1', 1],
      ['1-2', 0],
    ]);
  });

  test('busy keeps the batch; refused drops it', () => {
    const t = synced();
    t.attempt('1-1');
    t.endRun();
    const b = t.next(save(), 'v', 0)!;
    // busy: nothing is called, the same batch goes again
    expect(t.next(save(), 'v', 0)).toEqual(b);
    t.refused(b.seq);
    expect(t.next(save(), 'v', 0)).toBeNull();
  });

  test('clamps to the Worker caps so that a batch is never refused for them', () => {
    const t = synced();
    for (let i = 0; i < 60; i++) t.launch();
    for (let i = 0; i < 600; i++) t.attempt('1-1');
    t.finished('1-1', false, true);
    for (let d = 0; d < 60; d++) {
      t.visible(d * 3600_000);
      t.hidden(d * 3600_000 + 30 * MIN);
    }
    const won = save(ID_A, { '1-1': { completed: true, medals: {} } });
    const b = t.next(won, 'v', 0)!;
    expect(b.launches).toBe(50);
    expect(b.playMs).toBe(86_400_000);
    expect(b.levels[0]).toMatchObject({ attempts: 500, winAt: 500 });
  });

  test('winAt is left out when the save no longer has the level completed', () => {
    const t = synced();
    t.attempt('1-1');
    t.finished('1-1', false, true);
    expect(t.next(save(), 'v', 0)!.levels[0]!.winAt).toBeUndefined();
  });

  test('an opted-out save sends nothing and drops what was kept', () => {
    const t = synced();
    t.attempt('1-1');
    expect(t.next(save(null), 'v', 0)).toBeNull();
    expect(t.next(save(), 'v', 0)).toBeNull();
  });

  test('clear drops pending and outgoing', () => {
    const t = synced();
    t.attempt('1-1');
    t.next(save(), 'v', 0);
    t.attempt('1-2');
    t.visible(0);
    t.clear();
    t.hidden(10 * MIN);
    expect(t.next(save(), 'v', 0)).toBeNull();
  });

  test('survives a reload: state read back from the KV', () => {
    const kv = memory();
    const t = synced(kv);
    t.attempt('1-1');
    t.endRun();
    const b = t.next(save(), 'v', 0)!;
    t.attempt('1-2');
    t.finished('1-2', false, true);
    t.setForget(ID_B);
    const back = new StatsTracker(kv, KEY);
    expect(back.forgetSlot).toBe(ID_B);
    expect(back.next(save(), 'v', 0)).toEqual(b);
    back.acknowledged(b.seq, b.id);
    const won = save(ID_A, { '1-2': { completed: true, medals: {} } });
    expect(back.next(won, 'v', 0)).toMatchObject({
      seq: b.seq + 1,
      levels: [{ level: '1-2', attempts: 1, winAt: 1 }],
    });
  });

  test('an unreadable stored state starts afresh', () => {
    const kv = memory();
    kv.setItem(KEY, '{not json');
    const t = new StatsTracker(kv, KEY);
    expect(t.forgetSlot).toBeNull();
    expect(t.next(save(), 'v', 0)!.seq).toBe(1);
  });

  test('recordChanged: a first record, a better score or a new medal; not the same record', () => {
    const rec = {
      completed: true,
      bestMoves: 10,
      bestTimeMs: 5000,
      medals: { moves: 'gold' as const },
    };
    expect(recordChanged(undefined, rec)).toBe(true);
    expect(recordChanged({ completed: false, medals: {} }, rec)).toBe(true);
    expect(recordChanged(rec, { ...rec, medals: { ...rec.medals } })).toBe(false);
    expect(recordChanged(rec, { ...rec, bestTimeMs: 4000 })).toBe(true);
    expect(recordChanged(rec, { ...rec, masterBestMoves: 12 })).toBe(true);
    expect(recordChanged(rec, { ...rec, medals: { moves: 'gold', time: 'bronze' } })).toBe(true);
  });

  test('an undone restart adds no attempt: one attempt per first move of a run', () => {
    // GameScene counts an attempt at the first move of a run (clock not started yet). A restart
    // undone by Undo puts the old run's clock back, started: the next move counts nothing.
    const t = synced();
    const clock = new RunClock();
    const move = () => {
      if (!clock.started) t.attempt('1-1');
      clock.begin(0);
    };
    move();
    move();
    clock.restart(true);
    clock.undoRestart();
    move();
    clock.restart(true);
    move();
    t.endRun();
    expect(t.next(save(), 'v', 0)!.levels[0]!.attempts).toBe(2);
  });

  test('a first win keeps its attempt: the open run is held back from a batch frozen meanwhile', () => {
    const t = synced();
    t.launch();
    t.attempt('1-1');
    // hidden mid-run: the launch goes, the run's attempt waits
    const mid = t.next(save(), 'v', 0)!;
    expect(mid.levels).toEqual([]);
    t.acknowledged(mid.seq, mid.id);
    t.finished('1-1', false, true);
    const won = save(ID_A, { '1-1': { completed: true, medals: {} } });
    expect(t.next(won, 'v', 0)!.levels).toEqual([
      { level: '1-1', completed: true, medals: {}, attempts: 1, winAt: 1 },
    ]);
  });

  test('only the open run is held back; nothing else to send gives no batch', () => {
    const t = synced();
    t.attempt('1-1');
    t.attempt('1-1');
    t.attempt('1-2');
    expect(t.next(save(), 'v', 0)!.levels.map((l) => [l.level, l.attempts])).toEqual([['1-1', 2]]);
    t.acknowledged(2, ID_A);
    // the open run alone: nothing goes, and its attempt is still counted later
    expect(t.next(save(), 'v', 0)).toBeNull();
    t.endRun();
    expect(t.next(save(), 'v', 0)!.levels).toMatchObject([{ level: '1-2', attempts: 1 }]);
  });

  test('every batch carries the device id, kept in the KV and drawn again with a fresh state', () => {
    const kv = memory();
    const b = new StatsTracker(kv, KEY).next(save(), 'v', 0)!;
    expect(b.device).toMatch(/^[A-Za-z0-9_-]{22}$/);
    const back = new StatsTracker(kv, KEY);
    back.acknowledged(b.seq, b.id);
    back.launch();
    expect(back.next(save(), 'v', 0)).toMatchObject({ device: b.device, seq: 2 });
    // a state lost (or unreadable) numbers again from 1, under a new device id
    const other = new StatsTracker(memory(), KEY).next(save(), 'v', 0)!;
    expect(other.seq).toBe(1);
    expect(other.device).not.toBe(b.device);
  });

  test('abandon drops what was counted and gives the id last sent for', () => {
    const t = synced();
    expect(t.heldId).toBe(ID_A);
    t.attempt('1-1');
    t.endRun();
    t.next(save(), 'v', 0);
    expect(t.abandon()).toBe(ID_A);
    expect(t.heldId).toBeNull();
    // the next id gets a full send with nothing of the old counts
    const fresh = t.next(save(ID_B), 'v', 0)!;
    expect(fresh).toMatchObject({ id: ID_B, launches: 0, levels: [] });
  });

  test('a full send of 150 levels with every field stays under the Worker body cap (64 KB)', () => {
    const t = new StatsTracker(memory(), KEY);
    const levels: SaveData['levels'] = {};
    for (let i = 0; i < 150; i++) {
      const id = `chapter-${i}-level-name`;
      levels[id] = {
        completed: true,
        bestMoves: 123_456,
        bestTimeMs: 12_345_678,
        masterBestMoves: 123_456,
        masterBestTimeMs: 12_345_678,
        medals: { moves: 'bronze', time: 'silver', master: 'grandMaster' },
      };
      for (let a = 0; a < 3; a++) t.attempt(id);
      t.finished(id, false, true);
    }
    const b = t.next(save(ID_A, levels), '1.10.100', 0)!;
    expect(b.levels).toHaveLength(150);
    expect(new TextEncoder().encode(JSON.stringify(b)).length).toBeLessThan(64 * 1024);
  });
});
