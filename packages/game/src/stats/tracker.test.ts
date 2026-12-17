import { describe, expect, test } from 'vitest';
import { RunClock } from '../runClock';
import { defaultSave, type KV, type SaveData } from '../save';
import { countAttempt, countFirstWin, countLaunch, countPlay } from './play';
import { MAX_PLAY_MS } from './api';
import { IDLE_MS, STATS_KEYS, StatsTracker } from './tracker';

const ID_A = 'AAAAAAAAAAAAAAAAAAAAAA';
const ID_B = 'BBBBBBBBBBBBBBBBBBBBBB';
const DEV = 'DDDDDDDDDDDDDDDDDDDDDD';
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

/** Something played: a save without it sends nothing. */
const PLAYED: SaveData['levels'] = { '0-0': { completed: true, medals: {} } };

function save(id: string | null = ID_A, levels: SaveData['levels'] = PLAYED): SaveData {
  const d = defaultSave();
  d.stats = { id, since: 0, changed: 0 };
  d.levels = { ...levels };
  return d;
}

/** A tracker whose first (full) send for the save's id has been acknowledged. */
function synced(data: SaveData, kv = memory()): StatsTracker {
  const t = new StatsTracker(kv, KEY);
  t.acknowledged(t.next(data, 'v')!);
  return t;
}

describe('StatsTracker', () => {
  test('game time between open and close, the idle time past 2 minutes left out', () => {
    const t = new StatsTracker(memory(), KEY);
    expect(t.close(0)).toBe(0);
    t.open(1000);
    // a send meanwhile takes the stretch so far and keeps it open
    expect(t.take(1000 + MIN)).toBe(MIN);
    expect(t.close(1000 + 2 * MIN)).toBe(MIN);
    // no input for an hour: the first 2 minutes count
    t.open(0);
    expect(t.close(60 * MIN)).toBe(IDLE_MS);
    // back after an hour: what came before the idle time, the 2 minutes, then on from the return
    t.open(0);
    t.input(MIN);
    t.input(61 * MIN);
    expect(t.close(62 * MIN)).toBe(MIN + IDLE_MS + MIN);
    // taken while idle: not counted twice at the return
    t.open(0);
    expect(t.take(10 * MIN)).toBe(IDLE_MS);
    t.input(20 * MIN);
    expect(t.close(21 * MIN)).toBe(MIN);
    t.open(0);
    t.stopStretch();
    expect(t.close(MIN)).toBe(0);
  });

  test('nothing played: nothing to send', () => {
    const data = save(ID_A, {});
    countLaunch(data, DEV, 1);
    const t = new StatsTracker(memory(), KEY);
    expect(t.next(data, 'v')).toBeNull();
    countAttempt(data, DEV, '1-1', 2);
    expect(t.next(data, 'v')).toMatchObject({ launches: 1, levels: [{ level: '1-1' }] });
  });

  test('a full send: the totals and every level of the save, with the attempts', () => {
    const data = save(ID_A, {
      '1-1': { completed: true, bestMoves: 10, bestTimeMs: 5000, medals: { time: 'silver' } },
      '1-2': { completed: false, medals: {} },
    });
    countLaunch(data, DEV, 5);
    countPlay(data, DEV, 1234, 6);
    countAttempt(data, DEV, '1-1', 7);
    countFirstWin(data, '1-1');
    countAttempt(data, DEV, '1-3', 8);
    const t = new StatsTracker(memory(), KEY);
    expect(t.next(data, '1.2.3')).toEqual({
      id: ID_A,
      version: '1.2.3',
      stamp: 8,
      launches: 1,
      gameMs: 1234,
      forms: { touch: 0, desktop: 0 },
      levels: [
        {
          level: '1-1',
          completed: true,
          bestMoves: 10,
          bestTimeMs: 5000,
          medals: { time: 'silver' },
          attempts: 1,
          firstWin: 1,
        },
        { level: '1-2', completed: false, medals: {}, attempts: 0 },
        { level: '1-3', completed: false, medals: {}, attempts: 1 },
      ],
    });
  });

  test('after an acknowledgement: only what changed; nothing changed, nothing to send', () => {
    const data = save(ID_A, {
      '1-1': { completed: true, bestMoves: 10, medals: {} },
      '1-2': { completed: true, bestMoves: 20, medals: {} },
    });
    const t = synced(data);
    expect(t.next(data, 'v')).toBeNull();
    countAttempt(data, DEV, '1-1', 10);
    data.levels['1-2']!.bestMoves = 18;
    const b = t.next(data, 'v')!;
    expect(b).toMatchObject({ stamp: 10, launches: 0, gameMs: 0 });
    expect(b.levels.map((l) => [l.level, l.attempts, l.bestMoves])).toEqual([
      ['1-1', 1, 10],
      ['1-2', 0, 18],
    ]);
    t.acknowledged(b);
    expect(t.next(data, 'v')).toBeNull();
    // a change of the totals alone: the totals, no level
    countLaunch(data, DEV, 20);
    expect(t.next(data, 'v')).toMatchObject({ launches: 1, stamp: 20, levels: [] });
  });

  test('the totals carry the play time per device form', () => {
    const data = save();
    countLaunch(data, DEV, 1, 'touch');
    countPlay(data, DEV, 5000, 2);
    countLaunch(data, ID_B, 3, 'desktop');
    countPlay(data, ID_B, 2000, 4);
    expect(new StatsTracker(memory(), KEY).next(data, 'v')).toMatchObject({
      gameMs: 7000,
      forms: { touch: 5000, desktop: 2000 },
    });
  });

  test('the play time per form never exceeds the capped play time', () => {
    const data = save();
    countLaunch(data, DEV, 1, 'touch');
    countPlay(data, DEV, MAX_PLAY_MS - 1000, 2);
    countLaunch(data, ID_B, 3, 'desktop');
    countPlay(data, ID_B, 5000, 4);
    expect(new StatsTracker(memory(), KEY).next(data, 'v')).toMatchObject({
      gameMs: MAX_PLAY_MS,
      forms: { touch: MAX_PLAY_MS - 1000, desktop: 1000 },
    });
  });

  test('a change of the forms alone is something new to send, until acknowledged', () => {
    const data = save();
    countLaunch(data, DEV, 1);
    countPlay(data, DEV, 5000, 2);
    const kv = memory();
    synced(data, kv);
    data.play!.devices[DEV]!.form = 'touch';
    // (what was acknowledged is read back from the storage)
    const t = new StatsTracker(kv, KEY);
    const b = t.next(data, 'v')!;
    expect(b.forms).toEqual({ touch: 5000, desktop: 0 });
    t.acknowledged(b);
    expect(new StatsTracker(kv, KEY).next(data, 'v')).toBeNull();
  });

  test('a new id gets a full send again', () => {
    const data = save(ID_A, { '1-1': { completed: true, bestMoves: 10, medals: {} } });
    const t = synced(data);
    data.stats!.id = ID_B;
    expect(t.next(data, 'v')!.levels.map((l) => l.level)).toEqual(['1-1']);
  });

  test('a split id sends only the levels with attempts, whatever was acknowledged', () => {
    const data = save(ID_A, {
      '1-1': { completed: true, bestMoves: 10, medals: {} },
      '1-2': { completed: true, bestMoves: 20, medals: {} },
    });
    data.stats!.split = true;
    data.play = { devices: {}, gone: {}, firstWin: { '1-1': 3 } };
    countAttempt(data, DEV, '1-2', 1);
    const t = new StatsTracker(memory(), KEY);
    expect(t.next(data, 'v')!.levels).toEqual([
      { level: '1-2', completed: true, bestMoves: 20, medals: {}, attempts: 1 },
    ]);
  });

  test('a first win is left out on a level the save does not have completed', () => {
    const data = save();
    countAttempt(data, DEV, '1-1', 1);
    countFirstWin(data, '1-1');
    expect(new StatsTracker(memory(), KEY).next(data, 'v')!.levels[0]!.firstWin).toBeUndefined();
  });

  test('clamps to the Worker caps so that totals are never refused for them', () => {
    const data = save(ID_A, { '1-1': { completed: true, medals: {} } });
    data.play = {
      devices: {
        [DEV]: {
          launches: 200_000,
          playMs: 0,
          gameMs: 9e10,
          attempts: { '1-1': 300_000 },
          changed: 1,
        },
      },
      gone: {},
      firstWin: { '1-1': 250_000 },
    };
    const b = new StatsTracker(memory(), KEY).next(data, 'v')!;
    expect(b).toMatchObject({ launches: 100_000, gameMs: 36_000_000_000 });
    expect(b.levels[0]).toMatchObject({ attempts: 100_000, firstWin: 100_000 });
  });

  test('an opted-out save sends nothing', () => {
    expect(new StatsTracker(memory(), KEY).next(save(null), 'v')).toBeNull();
  });

  test('refused totals are not sent again until they change', () => {
    const data = save();
    const t = new StatsTracker(memory(), KEY);
    const b = t.next(data, 'v')!;
    t.refused(b);
    expect(t.next(data, 'v')).toBeNull();
    countLaunch(data, DEV, 1);
    expect(t.next(data, 'v')).toMatchObject({ launches: 1 });
  });

  test('survives a reload: device, acknowledgement and forget slot read back from the KV', () => {
    const kv = memory();
    const data = save(ID_A, { '1-1': { completed: true, medals: {} } });
    const t = synced(data, kv);
    t.setForget(ID_B);
    const back = new StatsTracker(kv, KEY);
    expect(back.device).toBe(t.device);
    expect(back.forgetSlot).toBe(ID_B);
    expect(back.heldId).toBe(ID_A);
    expect(back.next(data, 'v')).toBeNull();
  });

  test('a device id drawn afresh is stored at once; an unreadable state starts afresh', () => {
    const kv = memory();
    const t = new StatsTracker(kv, KEY);
    expect(t.device).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(new StatsTracker(kv, KEY).device).toBe(t.device);
    kv.setItem(KEY, '{not json');
    const fresh = new StatsTracker(kv, KEY);
    expect(fresh.device).not.toBe(t.device);
    expect(fresh.forgetSlot).toBeNull();
  });

  test('abandon forgets the acknowledgement and gives its id', () => {
    const data = save(ID_A, { '1-1': { completed: true, medals: {} } });
    const t = synced(data);
    expect(t.abandon()).toBe(ID_A);
    expect(t.heldId).toBeNull();
    // the same id now gets a full send again
    expect(t.next(data, 'v')!.levels).toHaveLength(1);
  });

  test('an undone restart adds no attempt: one attempt per first move of a run', () => {
    // GameScene counts an attempt at the first move of a run (clock not started yet). A restart
    // undone by Undo puts the old run's clock back, started: the next move counts nothing.
    const data = save(ID_A, {});
    const clock = new RunClock();
    const move = () => {
      if (!clock.started) countAttempt(data, DEV, '1-1', 0);
      clock.begin(0);
    };
    move();
    move();
    clock.restart(true);
    clock.undoRestart();
    move();
    clock.restart(true);
    move();
    expect(new StatsTracker(memory(), KEY).next(data, 'v')!.levels[0]!.attempts).toBe(2);
  });

  test('a full send of 150 levels with every field stays under the Worker body cap (64 KB)', () => {
    const levels: SaveData['levels'] = {};
    const data = save(ID_A, levels);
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
      for (let a = 0; a < 3; a++) countAttempt(data, DEV, id, 0);
      countFirstWin(data, id);
    }
    const b = new StatsTracker(memory(), KEY).next(data, '1.10.100')!;
    expect(b.levels).toHaveLength(150);
    expect(new TextEncoder().encode(JSON.stringify(b)).length).toBeLessThan(64 * 1024);
  });
});

describe('stats tracker settings', () => {
  const ENV = { lang: 'fr', cloud: true, platform: 'web' };

  test('the send carries the settings and platform', () => {
    const data = save();
    data.settings.sound = false;
    data.settings.musicVolume = 40;
    data.settings.dragStep = 24;
    const b = new StatsTracker(memory(), KEY).next(data, 'v', ENV)!;
    const s = data.settings;
    expect(b.platform).toBe('web');
    expect(b.settings).toEqual({
      lang: 'fr',
      repeatRate: s.repeatRate,
      cloud: true,
      ranking: 'none',
      music: false,
      musicVolume: 40,
      sfx: s.sfx,
      sfxVolume: s.sfxVolume,
      vibration: s.vibration,
      touchControl: s.touchControl,
      dragMode: s.dragMode,
      dragStep: 24,
      torchlight: s.torchlight,
      dust: s.dust,
      vignette: s.vignette,
      smoothing: s.smoothing,
    });
  });

  test("ranking is the save's choice or none, never initials", () => {
    const data = save();
    data.trigram = 'XYZ';
    data.ranking = { choice: 'initials', id: 'RRRRRRRRRRRRRRRRRRRRRR', changed: 1 };
    const b = new StatsTracker(memory(), KEY).next(data, 'v', ENV)!;
    expect(b.settings!.ranking).toBe('initials');
    expect(JSON.stringify(b)).not.toContain('XYZ');
    data.ranking = { choice: 'off', id: null, changed: 2 };
    expect(new StatsTracker(memory(), KEY).next(data, 'v', ENV)!.settings!.ranking).toBe('off');
    delete data.ranking;
    expect(new StatsTracker(memory(), KEY).next(data, 'v', ENV)!.settings!.ranking).toBe('none');
  });

  test('a settings change alone sends', () => {
    const data = save(ID_A, { '1-1': { completed: true, bestMoves: 10, medals: {} } });
    const kv = memory();
    const t = new StatsTracker(kv, KEY);
    t.acknowledged(t.next(data, 'v', ENV)!);
    expect(t.next(data, 'v', ENV)).toBeNull();
    data.settings.vibration = !data.settings.vibration;
    const b = t.next(data, 'v', ENV)!;
    expect(b).toMatchObject({ levels: [], settings: { vibration: data.settings.vibration } });
    t.acknowledged(b);
    // kept across a reload
    const again = new StatsTracker(kv, KEY);
    expect(again.next(data, 'v', ENV)).toBeNull();
    // the cloud, the language or the platform alone too
    expect(again.next(data, 'v', { ...ENV, cloud: false })).not.toBeNull();
    expect(again.next(data, 'v', { ...ENV, lang: 'en' })).not.toBeNull();
    expect(again.next(data, 'v', { ...ENV, platform: 'armor' })).not.toBeNull();
  });

  test('a state acknowledged before the settings sends them once', () => {
    const data = save();
    const kv = memory();
    const t = new StatsTracker(kv, KEY);
    t.acknowledged(t.next(data, 'v')!);
    expect(t.next(data, 'v')).toBeNull();
    expect(new StatsTracker(kv, KEY).next(data, 'v', ENV)).toMatchObject({ platform: 'web' });
  });
});
