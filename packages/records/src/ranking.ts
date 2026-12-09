// A level's top 10: the players' entries of its current layout and the fixed rows (the credited
// solutions of the repository: the saved one when it has a `# by` line, and the credited archived
// ones), ordered by moves, then by date, then fixed rows ahead of players' entries. An uncredited
// saved solution is not listed and takes no place; it stays the record reference (recordTop).
import type { Mode } from '@puzzlecave/core';
import type { FixedRow, LevelEntry } from './levels';
import type { StoredEntry } from './store';

/** The most entries a level's ranking keeps. */
export const TOP = 10;

/** A row of a level's ranking, as GET /board gives it. */
export interface RankedEntry {
  /** 1 for the first */
  rank: number;
  moves: number;
  /** the trigram, `???` (anonymous), or a fixed row's label like `ABC+` */
  by: string;
  /** when it was submitted (ms since the epoch); a fixed row's day (UTC midnight), null undated */
  at: number | null;
  mode: Mode;
}

/** A ranked row and the id of its stored entry (none for a fixed row). */
export type RankedRow = RankedEntry & { id?: number };

/** The level's fixed rows: the credited saved solution first, then the credited archived ones. */
export function fixedRows(entry: LevelEntry): FixedRow[] {
  const saved: FixedRow[] =
    entry.best !== undefined && entry.by !== undefined
      ? [{ moves: entry.best, by: entry.by, at: entry.bestAt ?? null }]
      : [];
  return [...saved, ...(entry.archived ?? [])];
}

/** The ranking with the stored entries' ids (the router prunes the others). */
export function rankedRows(entry: LevelEntry, stored: readonly StoredEntry[]): RankedRow[] {
  // every stored entry counts, whatever layout it was played on: a level does not change its play
  // once released (a migration empties its ranking if it ever must)
  const rows: Omit<RankedRow, 'rank'>[] = stored.map(({ id, moves, by, at, mode }) => ({
    id,
    moves,
    by,
    at,
    mode,
  }));
  for (const f of fixedRows(entry)) {
    // not when a player entry is that very solution (same author, same moves: brought into the
    // repository); an optimized one (ABC+) makes way once a player entry equals or beats it
    const optimized = f.by.endsWith('+');
    if (
      stored.some(
        (e) => (e.by === f.by && e.moves === f.moves) || (optimized && e.moves <= f.moves),
      )
    )
      continue;
    // the repository's solutions are played in normal mode
    rows.push({ moves: f.moves, by: f.by, at: f.at, mode: 'normal' });
  }
  // stable: fixed rows of equal moves and date keep their order
  rows.sort(
    (a, b) =>
      a.moves - b.moves ||
      (a.at ?? Number.MIN_SAFE_INTEGER) - (b.at ?? Number.MIN_SAFE_INTEGER) || // undated first
      (a.id === undefined ? 0 : 1) - (b.id === undefined ? 0 : 1) || // fixed rows first
      (a.id ?? 0) - (b.id ?? 0),
  );
  return rows.slice(0, TOP).map((r, i) => ({ rank: i + 1, ...r }));
}

/** The level's ranking: at most TOP rows, the listed fixed rows included. */
export function rankingFor(entry: LevelEntry, stored: readonly StoredEntry[]): RankedEntry[] {
  return rankedRows(entry, stored).map(({ id: _id, ...r }) => r);
}

/** The 10th's moves when the ranking is full (a run must be strictly below it), else null. */
export function cutoffOf(ranking: readonly RankedEntry[]): number | null {
  return ranking.length >= TOP ? ranking[TOP - 1]!.moves : null;
}

/**
 * The record a new record must beat (strictly): the lower of the saved solution (listed or not)
 * and the ranking's first. The first listed row when it equals or beats the saved solution, else
 * the saved solution, `by` null when it is uncredited; undefined with neither.
 */
export function recordTop(
  entry: LevelEntry,
  ranking: readonly RankedEntry[],
): { moves: number; by: string | null } | undefined {
  const first = ranking[0];
  if (entry.best !== undefined && (first === undefined || entry.best < first.moves))
    return { moves: entry.best, by: entry.by ?? null };
  return first && { moves: first.moves, by: first.by };
}
