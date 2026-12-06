import type { RankedEntry } from './api';

/** A row of the ranking screen, ready to show. */
export interface BoardRow {
  rank: number;
  moves: number;
  /** the initials (`ABC+` optimized), `???` anonymous or without a known author */
  label: string;
  /** a short date in the game language, `—` for the baseline */
  date: string;
  /** sent from this device */
  mine: boolean;
}

export const entryLabel = (by: string | null): string => by ?? '???';

export function shortDate(at: number | null, lang: string): string {
  if (at === null) return '—';
  try {
    return new Intl.DateTimeFormat(lang, { dateStyle: 'short' }).format(at);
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
