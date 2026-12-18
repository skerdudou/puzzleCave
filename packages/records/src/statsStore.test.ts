import { beforeEach, describe, expect, it } from 'vitest';
import type { D1Database } from '@cloudflare/workers-types';
import { sqliteD1 } from './sqliteD1';
import type { ArcadeTotals, Totals, LevelTotals } from './statsBatch';
import { D1StatsStore, STATS_DAILY_ROWS } from './statsStore';

const DAY = 24 * 3600 * 1000;
const NOW = 100 * DAY;
const ID = 'AAAAAAAAAAAAAAAAAAAAAA';

const level = (id: string, over: Partial<LevelTotals> = {}): LevelTotals => ({
  level: id,
  completed: false,
  medals: {},
  attempts: 1,
  ...over,
});
const batch = (over: Partial<Totals> = {}): Totals => ({
  id: ID,
  version: '1.1.3',
  stamp: 1,
  launches: 1,
  gameMs: 1000,
  // played: totals without a level make no new player
  levels: [level('z')],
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
const dayOf = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const activeDays = async () =>
  (
    await db
      .prepare('SELECT day, players FROM stats_days ORDER BY day')
      .all<{ day: string; players: number }>()
  ).results.map((r): [string, number] => [r.day, r.players]);
/** The 30 days ending on `now`'s, oldest first; `counts` by days back (0 elsewhere). */
const last30 = (now: number, counts: Record<number, number>): [string, number][] =>
  Array.from({ length: 30 }, (_, i) => [dayOf(now - (29 - i) * DAY), counts[29 - i] ?? 0]);
const count = async (table: string) =>
  (await db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first<{ n: number }>())!.n;

describe('D1StatsStore', () => {
  it("apply replaces the player's totals", async () => {
    const l = (n: number) => [level('a', { attempts: n })];
    expect(
      await store.apply(batch({ stamp: 5, launches: 10, levels: l(7) }), NOW, STATS_DAILY_ROWS),
    ).toBe('ok');
    expect(
      await store.apply(
        batch({ stamp: 6, launches: 4, gameMs: 500, levels: l(3) }),
        NOW + 1000,
        STATS_DAILY_ROWS,
      ),
    ).toBe('ok');
    expect(await player()).toMatchObject({
      launches: 4,
      play_ms: 500,
      stamp: 6,
      first_seen: NOW,
      last_seen: NOW + 1000,
      version: '1.1.3',
    });
    expect(await levelRow('a')).toMatchObject({ attempts: 3 });
  });

  it('an older stamp writes nothing', async () => {
    const l = [level('a', { attempts: 9 })];
    await store.apply(batch({ stamp: 6, launches: 10, levels: l }), NOW, STATS_DAILY_ROWS);
    const before = await player();
    const stale = batch({ stamp: 5, launches: 2, levels: [level('a', { attempts: 1 })] });
    expect(await store.apply(stale, NOW + 1000, STATS_DAILY_ROWS)).toBe('stale');
    expect(await player()).toEqual(before);
    expect(await levelRow('a')).toMatchObject({ attempts: 9 });
    // only the first send was counted: the player, one level, the day's actives and the budget
    expect(
      (await db.prepare('SELECT rows FROM stats_budget').first<{ rows: number }>())!.rows,
    ).toBe(4);
  });

  it('an equal stamp is applied', async () => {
    await store.apply(batch({ stamp: 6, launches: 10 }), NOW, STATS_DAILY_ROWS);
    expect(await store.apply(batch({ stamp: 6, launches: 11 }), NOW, STATS_DAILY_ROWS)).toBe('ok');
    expect(await player()).toMatchObject({ launches: 11, stamp: 6 });
  });

  it("apply replaces a level's attempts and first_win_attempts", async () => {
    const apply = (stamp: number, attempts: number, firstWin?: number) =>
      store.apply(
        batch({
          stamp,
          levels: [level('a', { attempts, firstWin, completed: firstWin !== undefined })],
        }),
        NOW,
        STATS_DAILY_ROWS,
      );
    await apply(1, 3);
    expect(await levelRow('a')).toMatchObject({ attempts: 3, first_win_attempts: null });
    await apply(2, 5, 4);
    expect(await levelRow('a')).toMatchObject({ attempts: 5, first_win_attempts: 4, completed: 1 });
    await apply(3, 2, 7); // more than the attempts: a win on another device
    expect(await levelRow('a')).toMatchObject({ attempts: 2, first_win_attempts: 7 });
  });

  it('counts 1 + levels + 1 budget rows (+ 1 the first send of the day), only when written, and returns busy past the budget', async () => {
    const b = batch({ levels: [level('a'), level('b')] });
    expect(await store.apply(b, NOW, 4)).toBe('busy');
    expect(await count('players')).toBe(0);
    expect(await count('player_levels')).toBe(0);
    expect(await count('stats_budget')).toBe(0);
    expect(await count('stats_days')).toBe(0);
    // the player, 2 levels, the day's actives and the budget: 5 rows fit a budget of 5
    expect(await store.apply(b, NOW, 5)).toBe('ok');
    const day = async () =>
      (await db.prepare('SELECT rows FROM stats_budget').first<{ rows: number }>())!.rows;
    expect(await day()).toBe(5);
    // a stale send writes nothing and counts nothing
    expect(await store.apply(batch({ stamp: 0 }), NOW, 100)).toBe('stale');
    expect(await day()).toBe(5);
    // the same day: the player and the budget, no actives row
    expect(await store.apply(batch({ stamp: 2, levels: [] }), NOW, 6)).toBe('busy');
    expect(await store.apply(batch({ stamp: 2, levels: [] }), NOW, 7)).toBe('ok');
    expect(await day()).toBe(7);
    expect(await store.apply(batch({ stamp: 3, levels: [] }), NOW + DAY, 3)).toBe('ok');
  });

  it('totals with nothing played make no player; with an arcade run or a level, they do', async () => {
    const nothing = batch({ levels: [] });
    expect(await store.apply(nothing, NOW, STATS_DAILY_ROWS)).toBe('empty');
    for (const t of ['players', 'stats_days', 'stats_budget']) expect(await count(t)).toBe(0);
    const arcade = { runs: 1, bestMs: 9, byDay: {}, durations: [1], deaths: {}, pieces: {} };
    expect(await store.apply({ ...nothing, arcade }, NOW, STATS_DAILY_ROWS)).toBe('ok');
    // a known player's later send may carry no level (nothing changed but the launches)
    expect(await store.apply({ ...nothing, stamp: 2 }, NOW, STATS_DAILY_ROWS)).toBe('ok');
    expect(await count('players')).toBe(1);
  });

  it("an older client's totals, without the game time, keep the stored one", async () => {
    await store.apply(batch({ gameMs: 700 }), NOW, STATS_DAILY_ROWS);
    await store.apply(batch({ stamp: 2, gameMs: undefined }), NOW, STATS_DAILY_ROWS);
    expect(await player()).toMatchObject({ play_ms: 700, stamp: 2 });
  });

  it('forget deletes the player and its levels', async () => {
    const other = 'BBBBBBBBBBBBBBBBBBBBBB';
    await store.apply(batch({ levels: [level('a')] }), NOW, STATS_DAILY_ROWS);
    await store.apply(batch({ id: other, levels: [level('a')] }), NOW, STATS_DAILY_ROWS);
    await store.forget(ID);
    expect(await player()).toBeNull();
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
    expect(await player()).not.toBeNull();
    expect(await levelRow('a')).not.toBeNull();
    // only the day 6 days back is left of the budget
    const days = await db.prepare('SELECT day FROM stats_budget').all<{ day: string }>();
    expect(days.results).toEqual([{ day: new Date(now - 6 * DAY).toISOString().slice(0, 10) }]);
  });

  it('cron deletes old days: purge drops the active days older than 400 days', async () => {
    const now = 1000 * DAY;
    await store.apply(batch({ id: 'BBBBBBBBBBBBBBBBBBBBBB' }), now - 401 * DAY, STATS_DAILY_ROWS);
    await store.apply(batch(), now - 400 * DAY, STATS_DAILY_ROWS);
    await store.purge(now);
    expect(await activeDays()).toEqual([[dayOf(now - 400 * DAY), 1]]);
  });

  it('a player counts once per day', async () => {
    await store.apply(batch({ stamp: 1 }), NOW, STATS_DAILY_ROWS);
    await store.apply(batch({ stamp: 2 }), NOW + 3600_000, STATS_DAILY_ROWS);
    expect(await activeDays()).toEqual([[dayOf(NOW), 1]]);
  });

  it('a send on a new day counts again', async () => {
    // the last hour of a UTC day, then the first moments of the next
    await store.apply(batch({ stamp: 1 }), NOW - 3600_000, STATS_DAILY_ROWS);
    await store.apply(batch({ stamp: 2 }), NOW, STATS_DAILY_ROWS);
    await store.apply(batch({ stamp: 3 }), NOW + 1000, STATS_DAILY_ROWS);
    expect(await activeDays()).toEqual([
      [dayOf(NOW - DAY), 1],
      [dayOf(NOW), 1],
    ]);
  });

  it('a new player counts', async () => {
    await store.apply(batch(), NOW, STATS_DAILY_ROWS);
    await store.apply(batch({ id: 'BBBBBBBBBBBBBBBBBBBBBB' }), NOW, STATS_DAILY_ROWS);
    expect(await activeDays()).toEqual([[dayOf(NOW), 2]]);
  });

  it('a stale send does not count', async () => {
    await store.apply(batch({ stamp: 5 }), NOW - DAY, STATS_DAILY_ROWS);
    expect(await store.apply(batch({ stamp: 4 }), NOW, STATS_DAILY_ROWS)).toBe('stale');
    expect(await activeDays()).toEqual([[dayOf(NOW - DAY), 1]]);
  });

  it('activeDays lists the last 30 days with zeros', async () => {
    await store.apply(batch(), NOW - 29 * DAY, STATS_DAILY_ROWS);
    await store.apply(batch({ stamp: 2 }), NOW - 2 * DAY, STATS_DAILY_ROWS);
    await store.apply(batch({ id: 'BBBBBBBBBBBBBBBBBBBBBB' }), NOW, STATS_DAILY_ROWS);
    // 30 days back: before the window
    await store.apply(batch({ id: 'CCCCCCCCCCCCCCCCCCCCCC' }), NOW - 30 * DAY, STATS_DAILY_ROWS);
    const out = (await store.aggregates(NOW + 1000, [])).activeDays;
    expect(out).toHaveLength(30);
    expect(out[0]).toEqual([dayOf(NOW - 29 * DAY), 1]);
    expect(out).toEqual(last30(NOW, { 29: 1, 2: 1, 0: 1 }));
  });

  it('aggregates: active counts, medians, histograms, grand masters, chapter any/all', async () => {
    const p1 = 'PPPPPPPPPPPPPPPPPPPP01';
    const p2 = 'PPPPPPPPPPPPPPPPPPPP02';
    const p3 = 'PPPPPPPPPPPPPPPPPPPP03';
    const ok = (id: string, at: number, b: Partial<Totals>) =>
      store.apply(batch({ id, ...b }), at, STATS_DAILY_ROWS);
    await ok(p1, NOW - DAY, {
      launches: 10,
      gameMs: 1000,
      levels: [
        level('a', {
          completed: true,
          bestMoves: 5,
          bestTimeMs: 12_500,
          masterBestMoves: 7,
          medals: { master: 'grandMaster' },
          attempts: 2,
          firstWin: 2,
        }),
        level('b', { completed: true, bestMoves: 9, attempts: 1, firstWin: 1 }),
      ],
    });
    await ok(p2, NOW - 10 * DAY, {
      launches: 4,
      gameMs: 500,
      levels: [
        level('a', {
          completed: true,
          bestMoves: 5,
          bestTimeMs: 20_000,
          attempts: 4,
          firstWin: 3,
        }),
        level('b', { attempts: 5 }),
      ],
    });
    await ok(p3, NOW - 40 * DAY, {
      launches: 1,
      gameMs: 100,
      levels: [
        level('a', {
          completed: true,
          bestMoves: 6,
          bestTimeMs: 12_999,
          attempts: 1,
          firstWin: 1,
        }),
        level('c', { completed: true, bestMoves: 3, attempts: 1, firstWin: 1 }),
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
          timeDsForms: { touch: [], desktop: [], unknown: expect.any(Array) },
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
          timeDsForms: { touch: [], desktop: [], unknown: expect.any(Array) },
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
          timeDsForms: { touch: [], desktop: [], unknown: expect.any(Array) },
          masterMoves: [],
          firstWin: [[1, 1]],
        },
      },
      // p3 (unseen for 40 days) is left out of the chapters, as of the active30 they are read against
      chapters: [
        { first: 'a', any: 2, all: 1 },
        { first: 'c', any: 0, all: 0 },
      ],
      launchesHist: [0, 0, 1, 1, 0, 0, 0],
      playHist: [2, 0, 0, 0, 0, 0, 0],
      playHistForms: {
        touch: [0, 0, 0, 0, 0, 0, 0],
        desktop: [0, 0, 0, 0, 0, 0, 0],
        unknown: [2, 0, 0, 0, 0, 0, 0],
      },
      activeForms: { touch: 0, desktop: 0, unknown: 2 },
      formsMs: { touch: 0, desktop: 0 },
      settings: {},
      activeDays: last30(NOW, { 1: 1, 10: 1 }),
      activeDaysForms: {
        touch: new Array(30).fill(0),
        desktop: new Array(30).fill(0),
        unknown: last30(NOW, { 1: 1, 10: 1 }).map(([, n]) => n),
      },
      // no arcade run: its own tests below
      arcade: expect.objectContaining({ players: 0 }),
    });
  });

  it('chapter any/all count only the players seen in the last 30 days', async () => {
    const recent = 'PPPPPPPPPPPPPPPPPPPP01';
    const old = 'PPPPPPPPPPPPPPPPPPPP02';
    const won = (lv: string) => level(lv, { completed: true, attempts: 1, firstWin: 1 });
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
    await store.apply(batch({ levels: [level('a')] }), NOW, STATS_DAILY_ROWS);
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
      launchesHist: [0, 0, 0, 0, 0, 0, 0],
      playHist: [0, 0, 0, 0, 0, 0, 0],
      playHistForms: {
        touch: [0, 0, 0, 0, 0, 0, 0],
        desktop: [0, 0, 0, 0, 0, 0, 0],
        unknown: [0, 0, 0, 0, 0, 0, 0],
      },
      formsMs: { touch: 0, desktop: 0 },
      settings: {},
      activeForms: { touch: 0, desktop: 0, unknown: 0 },
      activeDays: last30(NOW, {}),
      activeDaysForms: {
        touch: new Array(30).fill(0),
        desktop: new Array(30).fill(0),
        unknown: new Array(30).fill(0),
      },
      arcade: {
        players: 0,
        best: new Array(40).fill(0),
        bestForms: {
          touch: new Array(40).fill(0),
          desktop: new Array(40).fill(0),
          unknown: new Array(40).fill(0),
        },
        runsByDay: last30(NOW, {}).map(([day]) => ({ day, runs: 0 })),
        durations: new Array(40).fill(0),
        durationsForms: {
          touch: new Array(40).fill(0),
          desktop: new Array(40).fill(0),
          unknown: new Array(40).fill(0),
        },
        medianMs: null,
        deaths: {},
        deathTimes: {},
        pieces: [],
      },
    });
  });

  it('apply stores settings and platform', async () => {
    await store.apply(
      batch({ settings: { lang: 'fr', music: false }, platform: 'android' }),
      NOW,
      STATS_DAILY_ROWS,
    );
    const row = await player();
    expect(JSON.parse(row!.settings as string)).toEqual({ lang: 'fr', music: false });
    expect(row!.platform).toBe('android');
    // new ones replace the old
    await store.apply(
      batch({ stamp: 2, settings: { lang: 'en' }, platform: 'web' }),
      NOW,
      STATS_DAILY_ROWS,
    );
    const next = await player();
    expect(JSON.parse(next!.settings as string)).toEqual({ lang: 'en' });
    expect(next!.platform).toBe('web');
    // a later send without them (an older client) keeps the stored ones
    await store.apply(batch({ stamp: 3 }), NOW, STATS_DAILY_ROWS);
    const kept = await player();
    expect(JSON.parse(kept!.settings as string)).toEqual({ lang: 'en' });
    expect(kept!.platform).toBe('web');
  });

  it('aggregates give the launch and play-time histograms over players active in 30 days', async () => {
    const MIN = 60_000;
    const cases: [number, number][] = [
      [1, 0],
      [2, 5 * MIN - 1],
      [3, 5 * MIN],
      [5, 15 * MIN],
      [6, 30 * MIN],
      [10, 60 * MIN],
      [11, 120 * MIN],
      [20, 300 * MIN - 1],
      [21, 300 * MIN],
      [50, 600 * MIN],
      [51, 600 * MIN],
      [100, 600 * MIN],
    ];
    for (const [i, [launches, gameMs]] of cases.entries()) {
      const id = 'PPPPPPPPPPPPPPPPPPPP' + String(i).padStart(2, '0');
      await store.apply(batch({ id, launches, gameMs }), NOW, STATS_DAILY_ROWS);
    }
    // unseen for 31 days: left out
    await store.apply(
      batch({ id: 'PPPPPPPPPPPPPPPPPPPP99', launches: 1, gameMs: 0 }),
      NOW - 31 * DAY,
      STATS_DAILY_ROWS,
    );
    const out = await store.aggregates(NOW, []);
    expect(out.launchesHist).toEqual([1, 1, 2, 2, 2, 2, 2]);
    // no game time (an older client sends none): not in the play-time figures
    expect(out.playHist).toEqual([1, 1, 1, 1, 1, 2, 4]);
  });

  it('apply stores the play time per device form; a send without it keeps the stored one', async () => {
    const forms = { touch: 700, desktop: 300 };
    await store.apply(batch({ forms }), NOW, STATS_DAILY_ROWS);
    expect(await player()).toMatchObject({ touch_ms: 700, desktop_ms: 300 });
    await store.apply(batch({ stamp: 2 }), NOW, STATS_DAILY_ROWS);
    expect(await player()).toMatchObject({ touch_ms: 700, desktop_ms: 300 });
    // zeros are values, not a missing field
    await store.apply(
      batch({ stamp: 3, forms: { touch: 0, desktop: 900 } }),
      NOW,
      STATS_DAILY_ROWS,
    );
    expect(await player()).toMatchObject({ touch_ms: 0, desktop_ms: 900 });
  });

  it('the best times by the device they were set on, else the only one of their player', async () => {
    const p = (n: number) => 'PPPPPPPPPPPPPPPPPPPP0' + n;
    const won = (timeForm?: 'touch' | 'desktop', bestTimeMs = 5000) => [
      level('a', { completed: true, bestTimeMs, ...(timeForm ? { timeForm } : {}) }),
    ];
    const both = { touch: 400, desktop: 600 };
    const send = (over: Partial<Totals>) => store.apply(batch(over), NOW, STATS_DAILY_ROWS);
    // set on the phone by someone mostly on a desktop
    await send({ id: p(1), forms: both, levels: won('touch') });
    // not noted: seen on both, on a desktop only, or an older client
    await send({ id: p(2), forms: both, levels: won() });
    await send({ id: p(3), forms: { touch: 0, desktop: 900 }, levels: won() });
    await send({ id: p(4), levels: won(undefined, 6000) });
    let a = (await store.aggregates(NOW, [])).levels.a!;
    expect(a.timeDs).toEqual([
      [50, 3],
      [60, 1],
    ]);
    expect(a.timeDsForms).toEqual({
      touch: [[50, 1]],
      desktop: [[50, 1]],
      unknown: [
        [50, 1],
        [60, 1],
      ],
    });
    // the same time sent again without its device keeps it; a better one does not
    await send({ id: p(1), stamp: 2, forms: both, levels: won() });
    a = (await store.aggregates(NOW, [])).levels.a!;
    expect(a.timeDsForms.touch).toEqual([[50, 1]]);
    await send({ id: p(1), stamp: 3, forms: both, levels: won(undefined, 4000) });
    a = (await store.aggregates(NOW, [])).levels.a!;
    expect(a.timeDsForms.touch).toEqual([]);
  });

  it('the arcade runs by the device they were played on, else the only one of their player', async () => {
    const p = (n: number) => 'PPPPPPPPPPPPPPPPPPPP0' + n;
    const runs = (durations: number[], forms?: { touch: number[]; desktop: number[] }) => ({
      runs: 9,
      bestMs: 1,
      byDay: {},
      durations,
      deaths: {},
      pieces: {},
      ...(forms ? { durationsForms: forms } : {}),
    });
    const send = (over: Partial<Totals>) => store.apply(batch(over), NOW, STATS_DAILY_ROWS);
    await send({ id: p(1), arcade: runs([3, 2], { touch: [2], desktop: [0, 2] }) });
    await send({ id: p(2), settings: { form: 'desktop' }, arcade: runs([4]) });
    await send({ id: p(3), arcade: runs([0, 5]) });
    const { durations, durationsForms: f } = (await store.aggregates(NOW, [])).arcade;
    expect(durations.slice(0, 2)).toEqual([7, 7]);
    expect([f.touch, f.desktop, f.unknown].map((x) => x.slice(0, 2))).toEqual([
      [2, 0],
      [4, 2],
      [1, 5],
    ]);
  });

  it('the deaths by cause and duration bucket, summed; an older client keeps the stored ones', async () => {
    const p = (n: number) => 'PPPPPPPPPPPPPPPPPPPP0' + n;
    const runs = (deathTimes?: Record<string, number>, n = 3) => ({
      runs: n,
      bestMs: 1,
      byDay: {},
      durations: [n],
      deaths: {},
      pieces: {},
      ...(deathTimes ? { deathTimes } : {}),
    });
    const send = (over: Partial<Totals>) => store.apply(batch(over), NOW, STATS_DAILY_ROWS);
    await send({ id: p(1), arcade: runs({ 'red:0': 2, 'rock:5': 1 }) });
    await send({ id: p(2), arcade: runs({ 'red:0': 1 }) });
    // an older client: none
    await send({ id: p(3), arcade: runs() });
    const times = async () => (await store.aggregates(NOW, [])).arcade.deathTimes;
    expect(await times()).toEqual({ 'red:0': 3, 'rock:5': 1 });
    // p(1)'s save sent by an older game: its stored deaths by time stay
    await send({ id: p(1), stamp: 2, arcade: runs(undefined, 4) });
    expect(await times()).toEqual({ 'red:0': 3, 'rock:5': 1 });
    await send({ id: p(1), stamp: 3, arcade: runs({ 'water:1': 1 }, 4) });
    expect(await times()).toEqual({ 'red:0': 1, 'water:1': 1 });
  });

  it('the players, their days and their arcade best by device form', async () => {
    const p = (n: number) => 'PPPPPPPPPPPPPPPPPPPP0' + n;
    const arcade = {
      runs: 1,
      bestMs: 20_000,
      byDay: {},
      durations: [0, 1],
      deaths: {},
      pieces: {},
    };
    const send = (over: Partial<Totals>, at = NOW) =>
      store.apply(batch({ arcade, ...over }), at, STATS_DAILY_ROWS);
    // no time yet (a first move): the form of the device that sent
    await send({ id: p(1), settings: { form: 'touch' }, forms: { touch: 0, desktop: 0 } });
    // mostly on a desktop, on the phone today
    await send({ id: p(2), settings: { form: 'touch' }, forms: { touch: 1, desktop: 900 } });
    await send({ id: p(3), settings: { form: 'desktop' } }, NOW - DAY);
    // an older client
    await send({ id: p(4) });
    // a second send the same day counts once
    await send({ id: p(1), stamp: 2, settings: { form: 'touch' } });
    const out = await store.aggregates(NOW, []);
    expect(out.activeForms).toEqual({ touch: 1, desktop: 2, unknown: 1 });
    expect(out.activeDays.slice(-2).map(([, n]) => n)).toEqual([1, 3]);
    const { touch, desktop, unknown } = out.activeDaysForms;
    expect([touch, desktop, unknown].map((a) => a.slice(-2))).toEqual([
      [0, 2],
      [1, 0],
      [0, 1],
    ]);
    const { best, bestForms } = out.arcade;
    expect(best[1]).toBe(4);
    expect([bestForms.touch[1], bestForms.desktop[1], bestForms.unknown[1]]).toEqual([1, 2, 1]);
  });

  it('aggregates split the play time by device form: players by their main one, and the sums', async () => {
    const MIN = 60_000;
    const cases: [number, Totals['forms'], number][] = [
      [2 * MIN, { touch: 100_000, desktop: 20_000 }, NOW], // mostly touch
      [10 * MIN, { touch: 0, desktop: 10 * MIN }, NOW], // desktop
      [2 * MIN, undefined, NOW], // an older client: unknown
      [MIN, { touch: 0, desktop: 0 }, NOW], // no device told: unknown
      [2000, { touch: 1000, desktop: 1000 }, NOW], // a tie: touch
      [MIN, { touch: MIN, desktop: 0 }, NOW - 31 * DAY], // unseen for 31 days: left out
    ];
    for (const [i, [gameMs, forms, at]] of cases.entries()) {
      const id = 'PPPPPPPPPPPPPPPPPPPPP' + i;
      await store.apply(batch({ id, gameMs, ...(forms ? { forms } : {}) }), at, STATS_DAILY_ROWS);
    }
    const out = await store.aggregates(NOW, []);
    expect(out.playHist).toEqual([4, 1, 0, 0, 0, 0, 0]);
    expect(out.playHistForms).toEqual({
      touch: [2, 0, 0, 0, 0, 0, 0],
      desktop: [0, 1, 0, 0, 0, 0, 0],
      unknown: [2, 0, 0, 0, 0, 0, 0],
    });
    expect(out.formsMs).toEqual({ touch: 101_000, desktop: 621_000 });
  });

  it('aggregates count settings values, platform included, skipping null settings', async () => {
    const at = (n: number) => 'PPPPPPPPPPPPPPPPPPPP0' + n;
    await store.apply(
      batch({
        id: at(1),
        settings: { lang: 'fr', music: true, musicVolume: 0.5 },
        platform: 'web',
      }),
      NOW,
      STATS_DAILY_ROWS,
    );
    await store.apply(
      batch({ id: at(2), settings: { lang: 'fr', music: false }, platform: 'android' }),
      NOW,
      STATS_DAILY_ROWS,
    );
    await store.apply(batch({ id: at(3), settings: { lang: 'en' } }), NOW, STATS_DAILY_ROWS);
    await store.apply(batch({ id: at(4) }), NOW, STATS_DAILY_ROWS);
    await store.apply(
      batch({ id: at(5), settings: { lang: 'de' }, platform: 'web' }),
      NOW - 31 * DAY,
      STATS_DAILY_ROWS,
    );
    expect((await store.aggregates(NOW, [])).settings).toEqual({
      lang: { fr: 2, en: 1 },
      music: { true: 1, false: 1 },
      musicVolume: { '0.5': 1 },
      platform: { web: 1, android: 1 },
    });
  });
});

describe('D1StatsStore arcade', () => {
  const arcade = (over: Partial<ArcadeTotals> = {}): ArcadeTotals => ({
    runs: 3,
    bestMs: 47_000,
    byDay: { [dayOf(NOW)]: 3 },
    durations: [1, 0, 1, 1],
    deaths: { 'red:0': 1, 'rock:2': 2 },
    pieces: { start: 1, maze11: 2 },
    ...over,
  });
  const arcadeRow = (id = ID) =>
    db
      .prepare('SELECT * FROM player_arcade WHERE player = ?')
      .bind(id)
      .first<Record<string, number | string>>();
  const budget = async () =>
    (await db.prepare('SELECT rows FROM stats_budget').first<{ rows: number }>())?.rows ?? 0;

  it('stores the arcade totals, replaced by a newer stamp, untouched by an older one', async () => {
    expect(await store.apply(batch({ arcade: arcade() }), NOW, STATS_DAILY_ROWS)).toBe('ok');
    expect(await arcadeRow()).toMatchObject({ runs: 3, best_ms: 47_000 });
    expect(JSON.parse((await arcadeRow())!.pieces as string)).toEqual({ maze11: 2, start: 1 });
    // the player, its level, the arcade row, the day's actives and the budget
    expect(await budget()).toBe(5);
    await store.apply(batch({ stamp: 2, arcade: arcade({ runs: 5 }) }), NOW, STATS_DAILY_ROWS);
    expect(await arcadeRow()).toMatchObject({ runs: 5 });
    expect(
      await store.apply(batch({ stamp: 1, arcade: arcade({ runs: 9 }) }), NOW, STATS_DAILY_ROWS),
    ).toBe('stale');
    expect(await arcadeRow()).toMatchObject({ runs: 5 });
    // totals without arcade (unchanged on the game's side): the stored row stays
    await store.apply(batch({ stamp: 3 }), NOW, STATS_DAILY_ROWS);
    expect(await arcadeRow()).toMatchObject({ runs: 5 });
  });

  it('unchanged arcade totals write nothing (nor count in the budget)', async () => {
    await store.apply(batch({ arcade: arcade() }), NOW, STATS_DAILY_ROWS);
    const before = await budget();
    // the same values, their keys in another order
    const same = arcade({ pieces: { maze11: 2, start: 1 } });
    await store.apply(batch({ stamp: 2, arcade: same }), NOW, STATS_DAILY_ROWS);
    // the player, its level and the budget only
    expect((await budget()) - before).toBe(3);
  });

  it('forget and purge delete the arcade row with the player', async () => {
    const other = 'BBBBBBBBBBBBBBBBBBBBBB';
    await store.apply(batch({ arcade: arcade() }), NOW, STATS_DAILY_ROWS);
    await store.apply(batch({ id: other, arcade: arcade() }), NOW, STATS_DAILY_ROWS);
    await store.forget(ID);
    expect(await arcadeRow()).toBeNull();
    expect(await arcadeRow(other)).not.toBeNull();
    await store.purge(NOW + 761 * DAY);
    expect(await arcadeRow(other)).toBeNull();
  });

  it('aggregates the players active in 30 days: bests, runs per day, median, deaths, pieces', async () => {
    const p = (n: number) => 'PPPPPPPPPPPPPPPPPPPP0' + n;
    await store.apply(
      batch({
        id: p(1),
        arcade: arcade({
          runs: 4,
          bestMs: 20_000,
          byDay: { [dayOf(NOW)]: 1, [dayOf(NOW - 2 * DAY)]: 3 },
          durations: [3, 1],
          deaths: { 'red:0': 3, 'water:1': 1 },
          pieces: Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`p${i}`, i + 1])),
        }),
      }),
      NOW,
      STATS_DAILY_ROWS,
    );
    await store.apply(
      batch({
        id: p(2),
        arcade: arcade({
          runs: 3,
          bestMs: 700_000,
          // a day before the 30 shown is left out
          byDay: { [dayOf(NOW)]: 2, [dayOf(NOW - 30 * DAY)]: 1 },
          durations: [0, 0, 1, ...new Array(36).fill(0), 2],
          deaths: { 'red:0': 1, 'rock:3': 2 },
          pieces: { p0: 30 },
        }),
      }),
      NOW - DAY,
      STATS_DAILY_ROWS,
    );
    // seen 31 days ago: left out
    await store.apply(
      batch({ id: p(3), arcade: arcade({ runs: 50, durations: [50] }) }),
      NOW - 31 * DAY,
      STATS_DAILY_ROWS,
    );
    // active, never played the arcade
    await store.apply(batch({ id: p(4) }), NOW, STATS_DAILY_ROWS);
    const a = (await store.aggregates(NOW, [])).arcade;
    expect(a.players).toBe(2);
    expect(a.best).toHaveLength(40);
    expect(a.best[1]).toBe(1);
    expect(a.best[39]).toBe(1);
    expect(a.best.reduce((s, n) => s + n, 0)).toBe(2);
    expect(a.runsByDay).toHaveLength(30);
    expect(a.runsByDay.at(-1)).toEqual({ day: dayOf(NOW), runs: 3 });
    expect(a.runsByDay.at(-3)).toEqual({ day: dayOf(NOW - 2 * DAY), runs: 3 });
    expect(a.runsByDay[0]).toEqual({ day: dayOf(NOW - 29 * DAY), runs: 0 });
    // the runs: 3 in bucket 0, 1 in bucket 1, 1 in bucket 2, 2 in bucket 39: the 4th of 7 is
    // in bucket 1 (its start, ms)
    // the runs by duration, over the same players as the median (the third, unseen, left out)
    expect(a.durations).toEqual([3, 1, 1, ...new Array(36).fill(0), 2]);
    expect(a.medianMs).toBe(15_000);
    expect(a.deaths).toEqual({ 'red:0': 4, 'water:1': 1, 'rock:3': 2 });
    expect(a.pieces).toHaveLength(15);
    expect(a.pieces[0]).toEqual({ id: 'p0', deaths: 31 });
    expect(a.pieces[1]).toEqual({ id: 'p19', deaths: 20 });
    expect(a.pieces.at(-1)).toEqual({ id: 'p6', deaths: 7 });
  });
});
