import type { D1Database, D1PreparedStatement } from '@cloudflare/workers-types';
import type { Batch } from './statsBatch';

export type ApplyResult = 'ok' | 'duplicate' | 'busy';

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
}

export interface StatsStore {
  /** Adds a batch, once (by its device's seq), unless the day's write budget is spent. */
  apply(b: Batch, now: number, dailyRows: number): Promise<ApplyResult>;
  /** Deletes the player, its levels and its devices. */
  forget(id: string): Promise<void>;
  /** Deletes the players unseen for a long time, and the old budget days. */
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

/** The UTC date, YYYY-MM-DD. */
const dayOf = (ms: number): string => new Date(ms).toISOString().slice(0, 10);

/** The statistics in D1 (see migrations/0002_stats.sql). */
export class D1StatsStore implements StatsStore {
  constructor(private readonly db: D1Database) {}

  async apply(b: Batch, now: number, dailyRows: number): Promise<ApplyResult> {
    const seen = await this.db
      .prepare('SELECT last_seq FROM stats_devices WHERE player = ? AND device = ?')
      .bind(b.id, b.device)
      .first<{ last_seq: number }>();
    if (seen && b.seq <= seen.last_seq) return 'duplicate';

    // the player row, one row per level, the device row and the budget row
    const rows = 1 + b.levels.length + 1 + 1;
    const day = dayOf(now);
    const today = await this.db
      .prepare('SELECT rows FROM stats_budget WHERE day = ?')
      .bind(day)
      .first<{ rows: number }>();
    if ((today?.rows ?? 0) + rows > dailyRows) return 'busy';

    const statements: D1PreparedStatement[] = [
      this.db
        .prepare(
          `INSERT INTO players (id, version, first_seen, last_seen, launches, play_ms)
           VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT (id) DO UPDATE SET
             version = excluded.version, last_seen = excluded.last_seen,
             launches = launches + excluded.launches, play_ms = play_ms + excluded.play_ms`,
        )
        .bind(b.id, b.version, now, now, b.launches, b.playMs),
      this.db
        .prepare(
          `INSERT INTO stats_devices (player, device, last_seq) VALUES (?, ?, ?)
           ON CONFLICT (player, device) DO UPDATE SET last_seq = excluded.last_seq`,
        )
        .bind(b.id, b.device, b.seq),
    ];
    for (const l of b.levels) {
      // in the update, a bare column is the old row's: the first win is the attempts before this
      // batch plus its own win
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
               attempts = attempts + excluded.attempts,
               first_win_attempts = COALESCE(first_win_attempts, attempts + ?)`,
          )
          .bind(
            b.id,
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
            l.winAt ?? null,
            l.winAt ?? null,
          ),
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
      this.db.prepare('DELETE FROM stats_devices WHERE player = ?').bind(id),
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
          `DELETE FROM stats_devices
           WHERE player IN (SELECT id FROM players WHERE last_seen < ?)`,
        )
        .bind(cutoff),
      this.db.prepare('DELETE FROM players WHERE last_seen < ?').bind(cutoff),
      this.db
        .prepare('DELETE FROM stats_budget WHERE day < ?')
        .bind(dayOf(now - BUDGET_DAYS * DAY_MS)),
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

    return {
      players: { active7, active30, total },
      medianLaunches: await median('launches'),
      medianPlayMs: await median('play_ms'),
      levels,
      chapters: chapterRows,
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
