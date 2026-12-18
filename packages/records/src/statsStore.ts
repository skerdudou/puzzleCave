import type { D1Database, D1PreparedStatement } from '@cloudflare/workers-types';
import { ARCADE_BUCKETS, type ArcadeTotals, type Totals } from './statsBatch';

export type ApplyResult = 'ok' | 'busy' | 'stale' | 'empty';

/** A histogram: [value, count] pairs, value ascending. */
type Histogram = [number, number][];

/** A figure by device form: touch screens, desktops, and the devices that did not tell. */
interface Forms<T> {
  touch: T;
  desktop: T;
  unknown: T;
}

const forms = <T>(make: () => T): Forms<T> => ({
  touch: make(),
  desktop: make(),
  unknown: make(),
});

/** SQL: the device form of a row of `players` (aliased `p`). */
const FORM_OF = `CASE
  WHEN COALESCE(p.touch_ms, 0) + COALESCE(p.desktop_ms, 0) = 0
    THEN COALESCE(json_extract(p.settings, '$.form'), 'unknown')
  WHEN p.touch_ms >= p.desktop_ms THEN 'touch' ELSE 'desktop' END`;

/** SQL: the only device form a row of `players` (aliased `p`) was seen on, else 'unknown'. */
const ONLY_FORM = `CASE
  WHEN COALESCE(p.touch_ms, 0) > 0 AND COALESCE(p.desktop_ms, 0) > 0 THEN 'unknown'
  ELSE ${FORM_OF} END`;

export interface StatsAggregates {
  players: { active7: number; active30: number; total: number };
  /** over the players active in 30 days */
  medianLaunches: number | null;
  /** over those of them with game time (an older client sends none), like playHist and its forms */
  medianPlayMs: number | null;
  levels: Record<
    string,
    {
      players: number;
      completed: number;
      firstWinMedian: number | null;
      grandMasters: number;
      moves: Histogram;
      /** the best times in tenths of a second (truncated) */
      timeDs: Histogram;
      /**
       * `timeDs` by the device each time was set on; when not noted, that of a player seen on one
       * form only, else unknown
       */
      timeDsForms: Forms<Histogram>;
      masterMoves: Histogram;
      firstWin: Histogram;
    }
  >;
  chapters: { first: string; any: number; all: number }[];
  /** over the players active in 30 days: 7 counts, in the order of the launch buckets */
  launchesHist: number[];
  /** over the players active in 30 days: 7 counts, in the order of the play-time buckets */
  playHist: number[];
  /**
   * playHist split by the device form of each player: the one they played the most on (a tie:
   * touch), else, without such a time, that of their last send; unknown: an older client
   */
  playHistForms: Forms<number[]>;
  /** the players active in 30 days by their device form (as in playHistForms) */
  activeForms: Forms<number>;
  /** the play time (ms) on each device form, summed over the players active in 30 days */
  formsMs: { touch: number; desktop: number };
  /** setting key → value (as a string) → players active in 30 days; includes 'platform' */
  settings: Record<string, Record<string, number>>;
  /** the players active each UTC day: the last 30 days ending today, oldest first (0 if none) */
  activeDays: [string, number][];
  /** activeDays by the form of the device of each player's first send that day */
  activeDaysForms: Forms<number[]>;
  /** the arcade runs of the players active in 30 days */
  arcade: {
    /** the players with at least one run */
    players: number;
    /** players by their best, 15 s buckets (ARCADE_BUCKETS, the last taking the longer ones) */
    best: number[];
    /** `best` by the players' device form (as in playHistForms) */
    bestForms: Forms<number[]>;
    /** the runs each UTC day, the last 30 days ending today, oldest first */
    runsByDay: { day: string; runs: number }[];
    /** the runs by duration, 15 s buckets (ARCADE_BUCKETS, the last taking the longer ones) */
    durations: number[];
    /** `durations` by the device of each run (when not told: as in timeDsForms) */
    durationsForms: Forms<number[]>;
    /** the median run's 15 s bucket, as its start (ms); null without runs */
    medianMs: number | null;
    /** `${cause}:${phase}` → deaths */
    deaths: Record<string, number>;
    /**
     * `${cause}:${bucket}` → deaths (the 15 s buckets of `durations`): only the runs the game
     * counted since it knows them, so fewer than `durations`
     */
    deathTimes: Record<string, number>;
    /** the ARCADE_TOP_PIECES deadliest pieces, the deadliest first */
    pieces: { id: string; deaths: number }[];
  };
}

export interface StatsStore {
  /**
   * Replaces the player's totals, unless the day's write budget is spent ('busy') or the stored
   * stamp is newer ('stale', nothing written; an equal stamp is applied). Totals without any level
   * nor arcade run make no new player ('empty', nothing written): a robot, or someone who only
   * opened the page.
   */
  apply(t: Totals, now: number, dailyRows: number): Promise<ApplyResult>;
  /** Deletes the player and its levels. */
  forget(id: string): Promise<void>;
  /** Deletes the players unseen for a long time, the old budget days and the old active days. */
  purge(now: number): Promise<void>;
  /** The aggregates for the stats page; `chapters` are the level ids of each chapter. */
  aggregates(now: number, chapters: readonly (readonly string[])[]): Promise<StatsAggregates>;
  /**
   * The aggregates stored less than STATS_CACHE_MS ago, or else computed afresh and stored (that
   * write counted in the day's budget).
   */
  cachedAggregates(now: number, chapters: readonly (readonly string[])[]): Promise<StatsAggregates>;
}

/** How long GET /stats serves the stored aggregates before computing them again. */
export const STATS_CACHE_MS = 600_000;
const CACHE_KEY = 'aggregates';

/** The rows a day may write for statistics; the rest of D1's free quota is left to the rankings. */
export const STATS_DAILY_ROWS = 60_000;

const DAY_MS = 24 * 3600 * 1000;
const RETENTION_DAYS = 760;
const BUDGET_DAYS = 7;
/** How long the daily active counts are kept. */
const ACTIVE_DAYS_KEPT = 400;
/** The days of `activeDays` in the aggregates. */
const ACTIVE_DAYS_SHOWN = 30;
/** The arcade's duration buckets (ms), and how many of the deadliest pieces the page lists. */
const ARCADE_BUCKET_MS = 15_000;
const ARCADE_TOP_PIECES = 15;

/** The UTC date, YYYY-MM-DD. */
const dayOf = (ms: number): string => new Date(ms).toISOString().slice(0, 10);

/**
 * The statistics in D1 (see migrations/0002_stats.sql, 0004_stats_totals.sql,
 * 0006_stats_days.sql, 0009_stats_forms.sql, 0011_stats_days_forms.sql,
 * 0012_stats_time_forms.sql, 0013_stats_death_times.sql).
 */
export class D1StatsStore implements StatsStore {
  constructor(private readonly db: D1Database) {}

  async apply(t: Totals, now: number, dailyRows: number): Promise<ApplyResult> {
    const stored = await this.db
      .prepare('SELECT stamp, last_seen, play_ms FROM players WHERE id = ?')
      .bind(t.id)
      .first<{ stamp: number; last_seen: number; play_ms: number }>();
    if (stored && t.stamp < stored.stamp) return 'stale';
    if (!stored && t.levels.length === 0 && !t.arcade?.runs) return 'empty';

    const day = dayOf(now);
    // the player's first send applied today: they count among the day's actives
    const firstToday = !stored || dayOf(stored.last_seen) < day;
    // the arcade row, written only when its values changed
    const arcade = t.arcade ? arcadeColumns(t.arcade) : null;
    let arcadeChanged = false;
    if (arcade) {
      const row = await this.db
        .prepare(`SELECT ${ARCADE_COLUMNS.join(', ')} FROM player_arcade WHERE player = ?`)
        .bind(t.id)
        .first<Record<string, number | string | null>>();
      // (death_times not told keeps the stored one: no change)
      arcadeChanged =
        !row ||
        ARCADE_COLUMNS.some(
          (c, i) => row[c] !== arcade[i] && !(c === 'death_times' && arcade[i] === null),
        );
    }
    // the player row, one row per level, the arcade row (when changed), the day's actives (when
    // counted) and the budget row
    const rows = 1 + t.levels.length + (arcadeChanged ? 1 : 0) + (firstToday ? 1 : 0) + 1;
    const today = await this.db
      .prepare('SELECT rows FROM stats_budget WHERE day = ?')
      .bind(day)
      .first<{ rows: number }>();
    if ((today?.rows ?? 0) + rows > dailyRows) return 'busy';

    const statements: D1PreparedStatement[] = [
      this.db
        .prepare(
          `INSERT INTO players (id, version, first_seen, last_seen, launches, play_ms, stamp,
             settings, platform, touch_ms, desktop_ms)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT (id) DO UPDATE SET
             version = excluded.version, last_seen = excluded.last_seen,
             launches = excluded.launches, play_ms = excluded.play_ms, stamp = excluded.stamp,
             settings = COALESCE(excluded.settings, players.settings),
             platform = COALESCE(excluded.platform, players.platform),
             touch_ms = COALESCE(excluded.touch_ms, players.touch_ms),
             desktop_ms = COALESCE(excluded.desktop_ms, players.desktop_ms)`,
        )
        .bind(
          t.id,
          t.version,
          now,
          now,
          t.launches,
          // an older client does not send it: the stored one stays
          t.gameMs ?? stored?.play_ms ?? 0,
          t.stamp,
          t.settings ? JSON.stringify(t.settings) : null,
          t.platform ?? null,
          t.forms?.touch ?? null,
          t.forms?.desktop ?? null,
        ),
    ];
    for (const l of t.levels) {
      statements.push(
        this.db
          .prepare(
            `INSERT INTO player_levels (player, level, completed, best_moves, best_time_ms,
               master_best_moves, master_best_time_ms, medal_moves, medal_time, medal_master,
               attempts, first_win_attempts, best_time_form)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT (player, level) DO UPDATE SET
               completed = excluded.completed, best_moves = excluded.best_moves,
               best_time_ms = excluded.best_time_ms,
               master_best_moves = excluded.master_best_moves,
               master_best_time_ms = excluded.master_best_time_ms,
               medal_moves = excluded.medal_moves, medal_time = excluded.medal_time,
               medal_master = excluded.medal_master,
               attempts = excluded.attempts, first_win_attempts = excluded.first_win_attempts,
               -- not told for the same time (an older client): the stored one stays
               best_time_form = CASE WHEN excluded.best_time_ms IS player_levels.best_time_ms
                 THEN COALESCE(excluded.best_time_form, player_levels.best_time_form)
                 ELSE excluded.best_time_form END`,
          )
          .bind(
            t.id,
            l.level,
            l.completed ? 1 : 0,
            l.bestMoves ?? null,
            l.bestTimeMs ?? null,
            l.masterBestMoves ?? null,
            l.masterBestTimeMs ?? null,
            l.medals.moves ?? null,
            l.medals.time ?? null,
            l.medals.master ?? null,
            l.attempts,
            l.firstWin ?? null,
            l.timeForm ?? null,
          ),
      );
    }
    if (arcade && arcadeChanged) {
      statements.push(
        this.db
          .prepare(
            `INSERT INTO player_arcade (player, ${ARCADE_COLUMNS.join(', ')})
             VALUES (?, ${ARCADE_COLUMNS.map(() => '?').join(', ')})
             ON CONFLICT (player) DO UPDATE SET
               ${ARCADE_COLUMNS.map((c) =>
                 // not told (an older client): the stored one stays
                 c === 'death_times'
                   ? `${c} = COALESCE(excluded.${c}, player_arcade.${c})`
                   : `${c} = excluded.${c}`,
               ).join(', ')}`,
          )
          .bind(t.id, ...arcade),
      );
    }
    if (firstToday) {
      statements.push(
        this.db
          .prepare(
            `INSERT INTO stats_days (day, players, touch, desktop) VALUES (?, 1, ?, ?)
             ON CONFLICT (day) DO UPDATE SET players = players + 1,
               touch = touch + excluded.touch, desktop = desktop + excluded.desktop`,
          )
          .bind(day, t.settings?.form === 'touch' ? 1 : 0, t.settings?.form === 'desktop' ? 1 : 0),
      );
    }
    statements.push(
      this.db
        .prepare(
          `INSERT INTO stats_budget (day, rows) VALUES (?, ?)
           ON CONFLICT (day) DO UPDATE SET rows = rows + excluded.rows`,
        )
        .bind(day, rows),
    );
    await this.db.batch(statements);
    return 'ok';
  }

  async forget(id: string): Promise<void> {
    await this.db.batch([
      this.db.prepare('DELETE FROM player_levels WHERE player = ?').bind(id),
      this.db.prepare('DELETE FROM player_arcade WHERE player = ?').bind(id),
      this.db.prepare('DELETE FROM players WHERE id = ?').bind(id),
    ]);
  }

  async purge(now: number): Promise<void> {
    const cutoff = now - RETENTION_DAYS * DAY_MS;
    await this.db.batch([
      this.db
        .prepare(
          `DELETE FROM player_levels
           WHERE player IN (SELECT id FROM players WHERE last_seen < ?)`,
        )
        .bind(cutoff),
      this.db
        .prepare(
          `DELETE FROM player_arcade
           WHERE player IN (SELECT id FROM players WHERE last_seen < ?)`,
        )
        .bind(cutoff),
      this.db.prepare('DELETE FROM players WHERE last_seen < ?').bind(cutoff),
      this.db
        .prepare('DELETE FROM stats_budget WHERE day < ?')
        .bind(dayOf(now - BUDGET_DAYS * DAY_MS)),
      this.db
        .prepare('DELETE FROM stats_days WHERE day < ?')
        .bind(dayOf(now - ACTIVE_DAYS_KEPT * DAY_MS)),
    ]);
  }

  async aggregates(
    now: number,
    chapters: readonly (readonly string[])[],
  ): Promise<StatsAggregates> {
    const since7 = now - 7 * DAY_MS;
    const since30 = now - 30 * DAY_MS;
    const counts = await this.db
      .prepare(
        `SELECT COUNT(*) AS total,
                COALESCE(SUM(last_seen >= ?), 0) AS active7,
                COALESCE(SUM(last_seen >= ?), 0) AS active30
         FROM players`,
      )
      .bind(since7, since30)
      .first<{ total: number; active7: number; active30: number }>();
    const { total, active7, active30 } = counts ?? { total: 0, active7: 0, active30: 0 };

    const median = async (column: 'launches' | 'play_ms'): Promise<number | null> => {
      const row = await this.db
        .prepare(
          `SELECT ${column} AS v FROM players WHERE last_seen >= ?1 AND ${column} > 0
           ORDER BY ${column} LIMIT 1
           OFFSET (SELECT COUNT(*) / 2 FROM players WHERE last_seen >= ?1 AND ${column} > 0)`,
        )
        .bind(since30)
        .first<{ v: number }>();
      return row?.v ?? null;
    };

    const levels: StatsAggregates['levels'] = {};
    const totals = await this.db
      .prepare(
        `SELECT level, COUNT(*) AS players, SUM(completed) AS completed,
                COALESCE(SUM(medal_master = 'grandMaster'), 0) AS grandMasters
         FROM player_levels GROUP BY level`,
      )
      .all<{ level: string; players: number; completed: number; grandMasters: number }>();
    for (const r of totals.results) {
      levels[r.level] = {
        players: r.players,
        completed: r.completed,
        firstWinMedian: null,
        grandMasters: r.grandMasters,
        moves: [],
        timeDs: [],
        timeDsForms: forms(() => []),
        masterMoves: [],
        firstWin: [],
      };
    }
    const histogram = async (
      expr: string,
      column: 'moves' | 'masterMoves' | 'firstWin',
      source: string,
    ) => {
      const { results } = await this.db
        .prepare(
          `SELECT level, ${expr} AS v, COUNT(*) AS n FROM player_levels
           WHERE ${source} IS NOT NULL GROUP BY level, v ORDER BY level, v`,
        )
        .all<{ level: string; v: number; n: number }>();
      for (const r of results) levels[r.level]![column].push([r.v, r.n]);
    };
    await histogram('best_moves', 'moves', 'best_moves');
    const times = await this.db
      .prepare(
        `SELECT l.level, l.best_time_ms / 100 AS v, COALESCE(l.best_time_form, ${ONLY_FORM}) AS f,
                COUNT(*) AS n
         FROM player_levels l JOIN players p ON p.id = l.player
         WHERE l.best_time_ms IS NOT NULL GROUP BY l.level, v, f ORDER BY l.level, v`,
      )
      .all<{ level: string; v: number; f: keyof Forms<number>; n: number }>();
    for (const r of times.results) {
      const { timeDs, timeDsForms } = levels[r.level]!;
      timeDsForms[r.f].push([r.v, r.n]);
      const last = timeDs.at(-1);
      if (last?.[0] === r.v) last[1] += r.n;
      else timeDs.push([r.v, r.n]);
    }
    await histogram('master_best_moves', 'masterMoves', 'master_best_moves');
    await histogram('first_win_attempts', 'firstWin', 'first_win_attempts');
    for (const l of Object.values(levels)) l.firstWinMedian = histogramMedian(l.firstWin);

    // per chapter, over the players active in 30 days (the page divides by active30): those who
    // completed at least one of its levels, and those who completed them all
    const chapterRows: StatsAggregates['chapters'] = [];
    for (const ids of chapters) {
      if (ids.length === 0) continue;
      const row = await this.db
        .prepare(
          `SELECT COUNT(*) AS some, COALESCE(SUM(n = ?), 0) AS every FROM (
             SELECT l.player, COUNT(*) AS n FROM player_levels l
             JOIN players p ON p.id = l.player
             WHERE l.completed = 1 AND p.last_seen >= ?
               AND l.level IN (SELECT value FROM json_each(?))
             GROUP BY l.player)`,
        )
        .bind(new Set(ids).size, since30, JSON.stringify(ids))
        .first<{ some: number; every: number }>();
      chapterRows.push({ first: ids[0]!, any: row?.some ?? 0, all: row?.every ?? 0 });
    }

    // the buckets: launches 1, 2, 3-5, 6-10, 11-20, 21-50, 51+; play time < 5 min, 5-15 min,
    // 15-30 min, 30 min-1 h, 1-2 h, 2-5 h, 5 h+ (an edge belongs to the bucket it opens)
    const MIN = 60_000;
    const bucketOf = (column: string, edges: number[]): string =>
      edges.map((e) => `(${column} >= ${e})`).join(' + ');
    const bucketed = async (column: string, edges: number[]): Promise<number[]> => {
      const index = bucketOf(column, edges);
      const { results } = await this.db
        .prepare(
          `SELECT ${index} AS b, COUNT(*) AS n FROM players
           WHERE last_seen >= ? AND ${column} > 0 GROUP BY b`,
        )
        .bind(since30)
        .all<{ b: number; n: number }>();
      const out = new Array<number>(7).fill(0);
      for (const r of results) out[r.b] = r.n;
      return out;
    };
    const launchesHist = await bucketed('launches', [2, 3, 6, 11, 21, 51]);
    const playEdges = [5, 15, 30, 60, 120, 300].map((m) => m * MIN);
    const playHist = await bucketed('play_ms', playEdges);

    const playHistForms = forms(() => new Array<number>(7).fill(0));
    const formsMs = { touch: 0, desktop: 0 };
    const formRows = await this.db
      .prepare(
        `SELECT ${bucketOf('play_ms', playEdges)} AS b,
                ${FORM_OF} AS f,
                COUNT(*) AS n, COALESCE(SUM(touch_ms), 0) AS touch,
                COALESCE(SUM(desktop_ms), 0) AS desktop
         FROM players p WHERE last_seen >= ? AND play_ms > 0 GROUP BY b, f`,
      )
      .bind(since30)
      .all<{
        b: number;
        f: keyof typeof playHistForms;
        n: number;
        touch: number;
        desktop: number;
      }>();
    for (const r of formRows.results) {
      playHistForms[r.f][r.b] = r.n;
      formsMs.touch += r.touch;
      formsMs.desktop += r.desktop;
    }
    const activeForms = forms(() => 0);
    const activeRows = await this.db
      .prepare(
        `SELECT ${FORM_OF} AS f, COUNT(*) AS n FROM players p WHERE last_seen >= ? GROUP BY f`,
      )
      .bind(since30)
      .all<{ f: keyof Forms<number>; n: number }>();
    for (const r of activeRows.results) activeForms[r.f] = r.n;

    const settings: StatsAggregates['settings'] = {};
    const settingRows = await this.db
      .prepare(
        `SELECT j.key AS k,
                CASE j.type WHEN 'true' THEN 'true' WHEN 'false' THEN 'false'
                  ELSE CAST(j.value AS TEXT) END AS v,
                COUNT(*) AS n
         FROM players p, json_each(p.settings) j
         WHERE p.last_seen >= ? AND p.settings IS NOT NULL
         GROUP BY k, v
         UNION ALL
         SELECT 'platform', platform, COUNT(*) FROM players
         WHERE last_seen >= ? AND platform IS NOT NULL GROUP BY platform`,
      )
      .bind(since30, since30)
      .all<{ k: string; v: string; n: number }>();
    for (const r of settingRows.results) (settings[r.k] ??= {})[r.v] = r.n;

    // the last 30 UTC days ending today, oldest first, 0 for a day without a row
    const days = Array.from({ length: ACTIVE_DAYS_SHOWN }, (_, i) =>
      dayOf(now - (ACTIVE_DAYS_SHOWN - 1 - i) * DAY_MS),
    );
    const dayRows = await this.db
      .prepare('SELECT day, players, touch, desktop FROM stats_days WHERE day >= ? AND day <= ?')
      .bind(days[0], days.at(-1))
      .all<{ day: string; players: number; touch: number; desktop: number }>();
    const byDay = new Map(dayRows.results.map((r) => [r.day, r]));
    const activeDays = days.map((d): [string, number] => [d, byDay.get(d)?.players ?? 0]);
    const touch = days.map((d) => byDay.get(d)?.touch ?? 0);
    const desktop = days.map((d) => byDay.get(d)?.desktop ?? 0);
    const unknown = activeDays.map(([, n], i) => Math.max(0, n - touch[i]! - desktop[i]!));
    const activeDaysForms = { touch, desktop, unknown };

    const arcade = await this.arcadeAggregates(since30, days);

    return {
      players: { active7, active30, total },
      medianLaunches: await median('launches'),
      medianPlayMs: await median('play_ms'),
      levels,
      chapters: chapterRows,
      launchesHist,
      playHist,
      playHistForms,
      activeForms,
      formsMs,
      settings,
      activeDays,
      activeDaysForms,
      arcade,
    };
  }

  /** The arcade block of the aggregates, over the players seen since `since30`; `days` shown. */
  private async arcadeAggregates(
    since30: number,
    days: string[],
  ): Promise<StatsAggregates['arcade']> {
    // the players active in 30 days with a run: their rows, joined in each query below
    const active = `FROM player_arcade a JOIN players p ON p.id = a.player
                    WHERE p.last_seen >= ? AND a.runs > 0`;
    const best = new Array<number>(ARCADE_BUCKETS).fill(0);
    const bestForms = forms(() => new Array<number>(ARCADE_BUCKETS).fill(0));
    const bests = await this.db
      .prepare(
        `SELECT MIN(a.best_ms / ${ARCADE_BUCKET_MS}, ${ARCADE_BUCKETS - 1}) AS b, ${FORM_OF} AS f,
                COUNT(*) AS n ${active} GROUP BY b, f`,
      )
      .bind(since30)
      .all<{ b: number; f: keyof Forms<number>; n: number }>();
    for (const r of bests.results) {
      best[r.b]! += r.n;
      bestForms[r.f][r.b] = r.n;
    }

    /** A JSON column's entries summed by key over the active players. */
    const summed = async (column: 'by_day' | 'durations' | 'deaths' | 'pieces' | 'death_times') =>
      (
        await this.db
          .prepare(
            `SELECT j.key AS k, SUM(j.value) AS n
             FROM player_arcade a JOIN players p ON p.id = a.player, json_each(a.${column}) j
             WHERE p.last_seen >= ? AND a.runs > 0 GROUP BY k`,
          )
          .bind(since30)
          .all<{ k: string | number; n: number }>()
      ).results;

    const runs = new Map((await summed('by_day')).map((r) => [String(r.k), r.n]));
    const durations = new Array<number>(ARCADE_BUCKETS).fill(0);
    for (const r of await summed('durations')) durations[Number(r.k)] = r.n;
    const durationsForms = forms(() => new Array<number>(ARCADE_BUCKETS).fill(0));
    const told = await this.db
      .prepare(
        `SELECT f.key AS f, j.key AS k, SUM(j.value) AS n
         FROM player_arcade a JOIN players p ON p.id = a.player,
              json_each(a.durations_forms) f, json_each(f.value) j
         WHERE p.last_seen >= ?1 AND a.runs > 0 GROUP BY 1, 2
         UNION ALL
         SELECT ${ONLY_FORM} AS f, j.key AS k, SUM(j.value) AS n
         FROM player_arcade a JOIN players p ON p.id = a.player, json_each(a.durations) j
         WHERE p.last_seen >= ?1 AND a.runs > 0 AND a.durations_forms IS NULL GROUP BY 1, 2`,
      )
      .bind(since30)
      .all<{ f: keyof Forms<number>; k: number; n: number }>();
    for (const r of told.results) durationsForms[r.f][Number(r.k)]! += r.n;
    durationsForms.unknown = durations.map((n, i) =>
      Math.max(0, n - durationsForms.touch[i]! - durationsForms.desktop[i]!),
    );
    const deaths: Record<string, number> = {};
    for (const r of await summed('deaths')) deaths[String(r.k)] = r.n;
    // (json_each of a null column, an older client's, gives no row)
    const deathTimes: Record<string, number> = {};
    for (const r of await summed('death_times')) deathTimes[String(r.k)] = r.n;
    const pieces = (await summed('pieces'))
      .map((r) => ({ id: String(r.k), deaths: r.n }))
      .sort((x, y) => y.deaths - x.deaths || (x.id < y.id ? -1 : 1))
      .slice(0, ARCADE_TOP_PIECES);
    const median = histogramMedian(durations.map((n, i): [number, number] => [i, n]));

    return {
      players: best.reduce((s, n) => s + n, 0),
      best,
      bestForms,
      runsByDay: days.map((day) => ({ day, runs: runs.get(day) ?? 0 })),
      durations,
      durationsForms,
      medianMs: median === null ? null : median * ARCADE_BUCKET_MS,
      deaths,
      deathTimes,
      pieces,
    };
  }

  async cachedAggregates(
    now: number,
    chapters: readonly (readonly string[])[],
  ): Promise<StatsAggregates> {
    const cached = await this.db
      .prepare('SELECT at, json FROM stats_cache WHERE k = ?')
      .bind(CACHE_KEY)
      .first<{ at: number; json: string }>();
    if (cached && now >= cached.at && now - cached.at < STATS_CACHE_MS)
      return JSON.parse(cached.json) as StatsAggregates;
    const out = await this.aggregates(now, chapters);
    await this.db.batch([
      this.db
        .prepare(
          `INSERT INTO stats_cache (k, at, json) VALUES (?, ?, ?)
           ON CONFLICT (k) DO UPDATE SET at = excluded.at, json = excluded.json`,
        )
        .bind(CACHE_KEY, now, JSON.stringify(out)),
      this.db
        .prepare(
          `INSERT INTO stats_budget (day, rows) VALUES (?, 1)
           ON CONFLICT (day) DO UPDATE SET rows = rows + 1`,
        )
        .bind(dayOf(now)),
    ]);
    return out;
  }
}

/** The columns of player_arcade after `player`, in the order arcadeColumns gives them. */
const ARCADE_COLUMNS = [
  'runs',
  'best_ms',
  'by_day',
  'durations',
  'deaths',
  'pieces',
  'durations_forms',
  'death_times',
] as const;

/** A record as JSON, its keys sorted: the same values give the same text. */
const sortedJson = (r: Record<string, number>): string =>
  JSON.stringify(Object.fromEntries(Object.entries(r).sort(([a], [b]) => (a < b ? -1 : 1))));

/** The values of player_arcade's ARCADE_COLUMNS for these totals. */
function arcadeColumns(a: ArcadeTotals): (number | string | null)[] {
  return [
    a.runs,
    a.bestMs,
    sortedJson(a.byDay),
    JSON.stringify(a.durations),
    sortedJson(a.deaths),
    sortedJson(a.pieces),
    a.durationsForms
      ? JSON.stringify({ touch: a.durationsForms.touch, desktop: a.durationsForms.desktop })
      : null,
    a.deathTimes ? sortedJson(a.deathTimes) : null,
  ];
}

/** The median of the values a histogram counts (the one at index count/2), or null if empty. */
function histogramMedian(h: Histogram): number | null {
  const n = h.reduce((s, [, c]) => s + c, 0);
  if (n === 0) return null;
  let index = Math.floor(n / 2);
  for (const [v, c] of h) {
    if (index < c) return v;
    index -= c;
  }
  return null;
}
