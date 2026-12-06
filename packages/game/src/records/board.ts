import type { RankedEntry } from './api';

/** A row of the ranking screen, ready to show. */
export interface BoardRow {
  rank: number;
  moves: number;
  /** the initials (`ABC+` optimized), `???` anonymous or without a known author */
  label: string;
  /** a short date in the game language, `—` for an undated solution of the repository */
  date: string;
  /** sent from this device */
  mine: boolean;
}

export const entryLabel = (by: string | null): string => by ?? '???';

const DAY_MS = 86_400_000;

/**
 * A short date in `lang`, `—` without one. A UTC midnight is a day of a `# by` line (a solution of
 * the repository): shown as that day in every time zone (a player's entry at that exact
 * millisecond would be shown in UTC too: no harm).
 */
export function shortDate(at: number | null, lang: string): string {
  if (at === null) return '—';
  try {
    const day = at % DAY_MS === 0 ? { timeZone: 'UTC' } : {};
    return new Intl.DateTimeFormat(lang, { dateStyle: 'short', ...day }).format(at);
  } catch {
    return new Date(at).toISOString().slice(0, 10);
  }
}

/**
 * The ranking's rows; `optimized`: some label is an optimized solution's (`ABC+`), for the
 * legend under the list. `mine` tells the player's own entries by their date.
 */
export function boardRows(
  entries: readonly RankedEntry[],
  lang: string,
  mine: (at: number) => boolean,
): { rows: BoardRow[]; optimized: boolean } {
  const rows = entries.map((e) => ({
    rank: e.rank,
    moves: e.moves,
    label: entryLabel(e.by),
    date: shortDate(e.at, lang),
    mine: e.at !== null && mine(e.at),
  }));
  return { rows, optimized: rows.some((r) => r.label.endsWith('+')) };
}

/** The ranking's row height and text sizes (base px) where there is room: today's look. */
const ROW = { rowH: 28, size: 13, dateSize: 11 } as const;

/**
 * The rows' height and text sizes (base px) so that `count` rows fit in `available` base px: as
 * they are with room, else shorter rows and smaller text (a phone in landscape), never unreadable.
 */
export function rowMetrics(
  available: number,
  count: number,
): { rowH: number; size: number; dateSize: number } {
  const rowH = Math.min(ROW.rowH, Math.floor(available / Math.max(1, count)));
  if (rowH >= ROW.rowH) return { ...ROW };
  const size = Math.max(8, Math.min(ROW.size, Math.round(rowH * 0.55)));
  return { rowH, size, dateSize: Math.max(7, size - 2) };
}
