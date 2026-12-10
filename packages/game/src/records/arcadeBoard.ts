import { arcade } from '@puzzlecave/core';
import { formatTime } from '../format';
import type { ArcadeBoardRow, ArcadeMine } from './arcadeApi';
import { entryLabel, shortDate } from './board';

/** A row of the arcade ranking screen, ready to show. */
export interface ArcadeRankRow {
  rank: number;
  /** the initials, `???` anonymous */
  label: string;
  /** the run's time, as the game writes times */
  time: string;
  date: string;
  /** the player's last accepted run */
  mine: boolean;
}

/**
 * The arcade ranking's rows (best first, as the Worker sends them). `mine`: the player's last
 * accepted run, found by its date and its ticks; only the first row that matches is lit.
 */
export function arcadeRows(
  entries: readonly ArcadeBoardRow[],
  lang: string,
  mine: ArcadeMine | null,
): ArcadeRankRow[] {
  let lit = false;
  return entries.map((e, i) => {
    const isMine = !lit && mine !== null && e.at === mine.at && e.ticks === mine.ticks;
    if (isMine) lit = true;
    return {
      rank: i + 1,
      label: entryLabel(e.by === '' ? null : e.by),
      time: formatTime(e.ticks * arcade.TICK_MS),
      date: shortDate(e.at, lang),
      mine: isMine,
    };
  });
}
