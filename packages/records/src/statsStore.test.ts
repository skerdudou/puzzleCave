import { beforeEach, describe, expect, it } from 'vitest';
import type { D1Database } from '@cloudflare/workers-types';
import { sqliteD1 } from './sqliteD1';
import type { Batch, LevelDelta } from './statsBatch';
import { D1StatsStore, STATS_DAILY_ROWS } from './statsStore';

const DAY = 24 * 3600 * 1000;
const NOW = 100 * DAY;
const ID = 'AAAAAAAAAAAAAAAAAAAAAA';

const level = (id: string, over: Partial<LevelDelta> = {}): LevelDelta => ({
  level: id,
  completed: false,
  medals: {},
  attempts: 1,
  ...over,
});
const batch = (over: Partial<Batch> = {}): Batch => ({
  id: ID,
  device: 'DDDDDDDDDDDDDDDDDDDDDD',
  seq: 1,
  version: '1.1.0',
  launches: 1,
  playMs: 1000,
  levels: [],
  ...over,
});

let db: D1Database;
let store: D1StatsStore;
beforeEach(() => {
  db = sqliteD1();
  store = new D1StatsStore(db);
});

const player = (id = ID) =>
  db
    .prepare('SELECT * FROM players WHERE id = ?')
    .bind(id)
    .first<Record<string, number | string>>();
const levelRow = (lv: string, id = ID) =>
  db
    .prepare('SELECT * FROM player_levels WHERE player = ? AND level = ?')
    .bind(id, lv)
    .first<Record<string, number | string | null>>();
const devices = async (id = ID) =>
  (
    await db
      .prepare('SELECT device, last_seq FROM stats_devices WHERE player = ?')
      .bind(id)
      .all<{ device: string; last_seq: number }>()
  ).results;
const count = async (table: string) =>
  (await db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first<{ n: number }>())!.n;

describe('D1StatsStore', () => {
  it('adds launches, play time and attempts across batches', async () => {
    const l = (n: number) => [level('a', { attempts: n })];
    expect(await store.apply(batch({ seq: 1, levels: l(2) }), NOW, STATS_DAILY_ROWS)).toBe('ok');
    expect(
      await store.apply(
        batch({ seq: 2, launches: 3, playMs: 500, levels: l(5) }),
        NOW + 1000,
        STATS_DAILY_ROWS,
      ),
    ).toBe('ok');
    expect(await player()).toMatchObject({
      launches: 4,
      play_ms: 1500,
      first_seen: NOW,
      last_seen: NOW + 1000,
      version: '1.1.0',
    });
    expect(await levelRow('a')).toMatchObject({ attempts: 7 });
    expect(await devices()).toEqual([{ device: 'DDDDDDDDDDDDDDDDDDDDDD', last_seq: 2 }]);
  });

  it("ignores a batch whose seq is not above its device's last seq", async () => {
    const b = batch({ levels: [level('a', { attempts: 2 })] });
    expect(await store.apply(b, NOW, STATS_DAILY_ROWS)).toBe('ok');
    expect(await store.apply(b, NOW, STATS_DAILY_ROWS)).toBe('duplicate');
    expect(await player()).toMatchObject({ launches: 1, play_ms: 1000 });
    expect(await levelRow('a')).toMatchObject({ attempts: 2 });
  });

  it('two devices sharing an id number their batches apart: both seq 1 are counted', async () => {
    const other = 'EEEEEEEEEEEEEEEEEEEEEE';
    const b = (device: string) => batch({ device, seq: 1, levels: [level('a', { attempts: 2 })] });
    expect(await store.apply(b(other), NOW, STATS_DAILY_ROWS)).toBe('ok');
    expect(await store.apply(b('DDDDDDDDDDDDDDDDDDDDDD'), NOW, STATS_DAILY_ROWS)).toBe('ok');
    expect(await player()).toMatchObject({ launches: 2, play_ms: 2000 });
    expect(await levelRow('a')).toMatchObject({ attempts: 4 });
    // each device's own resend is still a duplicate
    expect(await store.apply(b(other), NOW, STATS_DAILY_ROWS)).toBe('duplicate');
    expect(await count('stats_devices')).toBe(2);
  });

  it('sets first_win_attempts once: earlier attempts plus winAt', async () => {
    const apply = (seq: number, attempts: number, winAt?: number) =>
      store.apply(batch({ seq, levels: [level('a', { attempts, winAt })] }), NOW, STATS_DAILY_ROWS);
    await apply(1, 3);
    expect((await levelRow('a'))!.first_win_attempts).toBeNull();
    await apply(2, 2, 1);
    expect((await levelRow('a'))!.first_win_attempts).toBe(4);
    await apply(3, 1, 1);
    expect(await levelRow('a')).toMatchObject({ first_win_attempts: 4, attempts: 6 });
  });

  it('returns busy past the daily budget and writes nothing', async () => {
    const b = batch({ levels: [level('a'), level('b')] });
    expect(await store.apply(b, NOW, 4)).toBe('busy');
    expect(await count('players')).toBe(0);
    expect(await count('player_levels')).toBe(0);
    expect(await count('stats_budget')).toBe(0);
    // the player, 2 levels, the device and the budget: 5 rows fit a budget of 5, and the day's
    // total is kept
    expect(await store.apply(b, NOW, 5)).toBe('ok');
    expect(await store.apply(batch({ seq: 2 }), NOW, 7)).toBe('busy');
    expect(await store.apply(batch({ seq: 2 }), NOW + DAY, 7)).toBe('ok');
  });

  it('forget deletes the player and its levels', async () => {
    const other = 'BBBBBBBBBBBBBBBBBBBBBB';
    await store.apply(batch({ levels: [level('a')] }), NOW, STATS_DAILY_ROWS);
    await store.apply(batch({ id: other, levels: [level('a')] }), NOW, STATS_DAILY_ROWS);
    await store.forget(ID);
    expect(await player()).toBeNull();
    expect(await devices()).toEqual([]);
    expect(await devices(other)).toHaveLength(1);
    expect(await levelRow('a')).toBeNull();
    expect(await player(other)).not.toBeNull();
    expect(await levelRow('a', other)).not.toBeNull();
  });

  it('purge deletes players unseen for 760 days and budget days older than 7', async () => {
    const old = 'OOOOOOOOOOOOOOOOOOOOOO';
    const now = 1000 * DAY;
    await store.apply(batch({ id: old, levels: [level('a')] }), now - 761 * DAY, STATS_DAILY_ROWS);
    await store.apply(batch({ levels: [level('a')] }), now - 759 * DAY, STATS_DAILY_ROWS);
    await store.apply(batch({ id: 'CCCCCCCCCCCCCCCCCCCCCC' }), now - 6 * DAY, STATS_DAILY_ROWS);
    await store.purge(now);
    expect(await player(old)).toBeNull();
    expect(await levelRow('a', old)).toBeNull();
    expect(await devices(old)).toEqual([]);
    expect(await devices()).toHaveLength(1);
    expect(await player()).not.toBeNull();
    expect(await levelRow('a')).not.toBeNull();
    // only the day 6 days back is left of the budget
    const days = await db.prepare('SELECT day FROM stats_budget').all<{ day: string }>();
    expect(days.results).toEqual([{ day: new Date(now - 6 * DAY).toISOString().slice(0, 10) }]);
  });

  it('aggregates: active counts, medians, histograms, grand masters, chapter any/all', async () => {
    const p1 = 'PPPPPPPPPPPPPPPPPPPP01';
    const p2 = 'PPPPPPPPPPPPPPPPPPPP02';
    const p3 = 'PPPPPPPPPPPPPPPPPPPP03';
    const ok = (id: string, at: number, b: Partial<Batch>) =>
      store.apply(batch({ id, ...b }), at, STATS_DAILY_ROWS);
    await ok(p1, NOW - DAY, {
      launches: 10,
      playMs: 1000,
      levels: [
        level('a', {
          completed: true,
          bestMoves: 5,
          bestTimeMs: 12_500,
          masterBestMoves: 7,
          medals: { master: 'grandMaster' },
          attempts: 2,
          winAt: 2,
        }),
        level('b', { completed: true, bestMoves: 9, attempts: 1, winAt: 1 }),
      ],
    });
    await ok(p2, NOW - 10 * DAY, {
      launches: 4,
      playMs: 500,
      levels: [
        level('a', {
          completed: true,
          bestMoves: 5,
          bestTimeMs: 20_000,
          attempts: 4,
          winAt: 3,
        }),
        level('b', { attempts: 5 }),
      ],
    });
    await ok(p3, NOW - 40 * DAY, {
      launches: 1,
      playMs: 100,
      levels: [
        level('a', {
          completed: true,
          bestMoves: 6,
          bestTimeMs: 12_999,
          attempts: 1,
          winAt: 1,
        }),
        level('c', { completed: true, bestMoves: 3, attempts: 1, winAt: 1 }),
      ],
    });
    expect(await store.aggregates(NOW, [['a', 'b'], ['c']])).toEqual({
      players: { active7: 1, active30: 2, total: 3 },
      medianLaunches: 10,
      medianPlayMs: 1000,
      levels: {
        a: {
          players: 3,
          completed: 3,
          firstWinMedian: 2,
          grandMasters: 1,
          moves: [
            [5, 2],
            [6, 1],
          ],
          timeDs: [
            [125, 1],
            [129, 1],
            [200, 1],
          ],
          masterMoves: [[7, 1]],
          firstWin: [
            [1, 1],
            [2, 1],
            [3, 1],
          ],
        },
        b: {
          players: 2,
          completed: 1,
          firstWinMedian: 1,
          grandMasters: 0,
          moves: [[9, 1]],
          timeDs: [],
          masterMoves: [],
          firstWin: [[1, 1]],
        },
        c: {
          players: 1,
          completed: 1,
          firstWinMedian: 1,
          grandMasters: 0,
          moves: [[3, 1]],
          timeDs: [],
          masterMoves: [],
          firstWin: [[1, 1]],
        },
      },
      // p3 (unseen for 40 days) is left out of the chapters, as of the active30 they are read against
      chapters: [
        { first: 'a', any: 2, all: 1 },
        { first: 'c', any: 0, all: 0 },
      ],
    });
  });

  it('chapter any/all count only the players seen in the last 30 days', async () => {
    const recent = 'PPPPPPPPPPPPPPPPPPPP01';
    const old = 'PPPPPPPPPPPPPPPPPPPP02';
    const won = (lv: string) => level(lv, { completed: true, attempts: 1, winAt: 1 });
    await store.apply(batch({ id: recent, levels: [won('a')] }), NOW - 29 * DAY, STATS_DAILY_ROWS);
    await store.apply(
      batch({ id: old, levels: [won('a'), won('b')] }),
      NOW - 31 * DAY,
      STATS_DAILY_ROWS,
    );
    const out = await store.aggregates(NOW, [['a', 'b']]);
    expect(out.players).toEqual({ active7: 0, active30: 1, total: 2 });
    expect(out.chapters).toEqual([{ first: 'a', any: 1, all: 0 }]);
  });

  it('cachedAggregates serves the stored aggregates for 600 s, then computes them again', async () => {
    const budget = async (at: number) =>
      (
        await db
          .prepare('SELECT rows FROM stats_budget WHERE day = ?')
          .bind(new Date(at).toISOString().slice(0, 10))
          .first<{ rows: number }>()
      )?.rows ?? 0;
    await store.apply(batch({ seq: 1, levels: [level('a')] }), NOW, STATS_DAILY_ROWS);
    const rowsAfterApply = await budget(NOW);
    expect((await store.cachedAggregates(NOW, [['a']])).players.total).toBe(1);
    expect(await budget(NOW)).toBe(rowsAfterApply + 1); // the cache row's write

    // a batch applied in between is not seen until the stored aggregates are 600 s old
    await store.apply(batch({ id: 'BBBBBBBBBBBBBBBBBBBBBB' }), NOW + 1, STATS_DAILY_ROWS);
    const rowsBefore = await budget(NOW);
    expect((await store.cachedAggregates(NOW + 599_999, [['a']])).players.total).toBe(1);
    expect(await budget(NOW)).toBe(rowsBefore); // served from the cache: nothing written
    expect((await store.cachedAggregates(NOW + 600_000, [['a']])).players.total).toBe(2);
    expect(await budget(NOW + 600_000)).toBe(rowsBefore + 1);
    expect(await count('stats_cache')).toBe(1);
  });

  it('aggregates an empty database', async () => {
    expect(await store.aggregates(NOW, [['a']])).toEqual({
      players: { active7: 0, active30: 0, total: 0 },
      medianLaunches: null,
      medianPlayMs: null,
      levels: {},
      chapters: [{ first: 'a', any: 0, all: 0 }],
    });
  });
});
