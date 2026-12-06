// A level's top 10: the players' entries of its current layout and the baseline (the repository's
// saved solution), ordered by moves, then by date, the baseline ahead of any entry of its moves.
import type { Mode } from '@puzzlecave/core';
import type { LevelEntry } from './levels';
import type { StoredEntry } from './store';

/** The most entries a level's ranking keeps. */
export const TOP = 10;

/** A row of a level's ranking, as GET /board gives it. */
export interface RankedEntry {
  /** 1 for the first */
  rank: number;
  moves: number;
  /** the trigram, `???` (anonymous), a label like `ABC+`, or null: the baseline's unknown author */
  by: string | null;
  /** when it was submitted (ms since the epoch); null for the baseline */
  at: number | null;
  mode: Mode;
}

/** A ranked row and the id of its stored entry (none for the baseline). */
export type RankedRow = RankedEntry & { id?: number };

/** The ranking with the stored entries' ids (the router prunes the others). */
export function rankedRows(entry: LevelEntry, stored: readonly StoredEntry[]): RankedRow[] {
  const current = stored.filter((e) => e.fp === entry.fp);
  const rows: Omit<RankedRow, 'rank'>[] = current.map(({ id, moves, by, at, mode }) => ({
    id,
    moves,
    by,
    at,
    mode,
  }));
  const best = entry.best;
  // the baseline, unless a player entry is that very solution (same author, same moves; a baseline
  // without author is an anonymous entry brought in); an optimized one (ABC+) makes way once a
  // player entry equals or beats it
  const optimized = entry.by?.endsWith('+') ?? false;
  const author = entry.by ?? '???';
  if (
    best !== undefined &&
    !current.some((e) => (e.by === author && e.moves === best) || (optimized && e.moves <= best))
  )
    // the saved solutions are played in normal mode
    rows.push({ moves: best, by: entry.by ?? null, at: null, mode: 'normal' });
  rows.sort(
    (a, b) =>
      a.moves - b.moves ||
      (a.at ?? -1) - (b.at ?? -1) || // the baseline (no date) first
      (a.id ?? 0) - (b.id ?? 0),
  );
  return rows.slice(0, TOP).map((r, i) => ({ rank: i + 1, ...r }));
}

/** The level's ranking: at most TOP rows, the baseline included. */
export function rankingFor(entry: LevelEntry, stored: readonly StoredEntry[]): RankedEntry[] {
  return rankedRows(entry, stored).map(({ id: _id, ...r }) => r);
}

/** The 10th's moves when the ranking is full (a run must be strictly below it), else null. */
export function cutoffOf(ranking: readonly RankedEntry[]): number | null {
  return ranking.length >= TOP ? ranking[TOP - 1]!.moves : null;
}
