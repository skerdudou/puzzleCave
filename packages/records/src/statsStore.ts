import type { D1Database, D1PreparedStatement } from '@cloudflare/workers-types';
import type { Totals } from './statsBatch';

export type ApplyResult = 'ok' | 'busy' | 'stale';

/** A histogram: [value, count] pairs, value ascending. */
type Histogram = [number, number][];

export interface StatsAggregates {
  players: { active7: number; active30: number; total: number };
  /** over the players active in 30 days */
  medianLaunches: number | null;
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
      masterMoves: Histogram;
      firstWin: Histogram;
    }
  >;
  chapters: { first: string; any: number; all: number }[];
  /** over the players active in 30 days: 7 counts, in the order of the launch buckets */
  launchesHist: number[];
  /** over the players active in 30 days: 7 counts, in the order of the play-time buckets */
  playHist: number[];
  /** setting key → value (as a string) → players active in 30 days; includes 'platform' */
  settings: Record<string, Record<string, number>>;
  /** the players active each UTC day: the last 30 days ending today, oldest first (0 if none) */
  activeDays: [string, number][];
}

export interface StatsStore {
  /**
   * Replaces the player's totals, unless the day's write budget is spent ('busy') or the stored
   * stamp is newer ('stale', nothing written; an equal stamp is applied).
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

/** The UTC date, YYYY-MM-DD. */
const dayOf = (ms: number): string => new Date(ms).toISOString().slice(0, 10);

/**
 * The statistics in D1 (see migrations/0002_stats.sql, 0004_stats_totals.sql,
 * 0006_stats_days.sql).
 */
export class D1StatsStore implements StatsStore {
  constructor(private readonly db: D1Database) {}

  async apply(t: Totals, now: number, dailyRows: number): Promise<ApplyResult> {
    const stored = await this.db
      .prepare('SELECT stamp, last_seen FROM players WHERE id = ?')
      .bind(t.id)
      .first<{ stamp: number; last_seen: number }>();
    if (stored && t.stamp < stored.stamp) return 'stale';

    const day = dayOf(now);
    // the player's first send applied today: they count among the day's actives
    const firstToday = !stored || dayOf(stored.last_seen) < day;
    // the player row, one row per level, the day's actives (when counted) and the budget row
    const rows = 1 + t.levels.length + (firstToday ? 1 : 0) + 1;
    const today = await this.db
      .prepare('SELECT rows FROM stats_budget WHERE day = ?')
      .bind(day)
      .first<{ rows: number }>();
    if ((today?.rows ?? 0) + rows > dailyRows) return 'busy';

    const statements: D1PreparedStatement[] = [
      this.db
        .prepare(
          `INSERT INTO players (id, version, first_seen, last_seen, launches, play_ms, stamp,
             settings, platform)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT (id) DO UPDATE SET
             version = excluded.version, last_seen = excluded.last_seen,
             launches = excluded.launches, play_ms = excluded.play_ms, stamp = excluded.stamp,
             settings = COALESCE(excluded.settings, players.settings),
             platform = COALESCE(excluded.platform, players.platform)`,
        )
        .bind(
          t.id,
          t.version,
          now,
          now,
          t.launches,
          t.playMs,
          t.stamp,
          t.settings ? JSON.stringify(t.settings) : null,
          t.platform ?? null,
        ),
    ];
    for (const l of t.levels) {
      statements.push(
        this.db
          .prepare(
            `INSERT INTO player_levels (player, level, completed, best_moves, best_time_ms,
               master_best_moves, master_best_time_ms, medal_moves, medal_time, medal_master,
               attempts, first_win_attempts)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT (player, level) DO UPDATE SET
               completed = excluded.completed, best_moves = excluded.best_moves,
               best_time_ms = excluded.best_time_ms,
               master_best_moves = excluded.master_best_moves,
               master_best_time_ms = excluded.master_best_time_ms,
               medal_moves = excluded.medal_moves, medal_time = excluded.medal_time,
               medal_master = excluded.medal_master,
               attempts = excluded.attempts, first_win_attempts = excluded.first_win_attempts`,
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
          ),
      );
    }
    if (firstToday) {
      statements.push(
        this.db
          .prepare(
            `INSERT INTO stats_days (day, players) VALUES (?, 1)
             ON CONFLICT (day) DO UPDATE SET players = players + 1`,
          )
          .bind(day),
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
      if (active30 === 0) return null;
      const row = await this.db
        .prepare(
          `SELECT ${column} AS v FROM players WHERE last_seen >= ?
           ORDER BY ${column} LIMIT 1 OFFSET ?`,
        )
        .bind(since30, Math.floor(active30 / 2))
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
        masterMoves: [],
        firstWin: [],
      };
    }
    const histogram = async (
      expr: string,
      column: 'moves' | 'timeDs' | 'masterMoves' | 'firstWin',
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
    await histogram('best_time_ms / 100', 'timeDs', 'best_time_ms');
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
    const bucketed = async (column: string, edges: number[]): Promise<number[]> => {
      const index = edges.map((e) => `(${column} >= ${e})`).join(' + ');
      const { results } = await this.db
        .prepare(`SELECT ${index} AS b, COUNT(*) AS n FROM players WHERE last_seen >= ? GROUP BY b`)
        .bind(since30)
        .all<{ b: number; n: number }>();
      const out = new Array<number>(7).fill(0);
      for (const r of results) out[r.b] = r.n;
      return out;
    };
    const launchesHist = await bucketed('launches', [2, 3, 6, 11, 21, 51]);
    const playHist = await bucketed(
      'play_ms',
      [5, 15, 30, 60, 120, 300].map((m) => m * MIN),
    );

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
      .prepare('SELECT day, players FROM stats_days WHERE day >= ? AND day <= ?')
      .bind(days[0], days.at(-1))
      .all<{ day: string; players: number }>();
    const byDay = new Map(dayRows.results.map((r) => [r.day, r.players]));
    const activeDays = days.map((d): [string, number] => [d, byDay.get(d) ?? 0]);

    return {
      players: { active7, active30, total },
      medianLaunches: await median('launches'),
      medianPlayMs: await median('play_ms'),
      levels,
      chapters: chapterRows,
      launchesHist,
      playHist,
      settings,
      activeDays,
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
