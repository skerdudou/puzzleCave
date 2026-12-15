import type { SaveData } from '../save';
import type { ArcadeBoardRow, ArcadeSubmission } from './arcadeApi';
import {
  ARCADE_RETRY,
  addArcadePending,
  flushArcadePending,
  type ArcadeSent,
} from './arcadePending';
import { rankingBy } from './identity';

/** The arcade board's places (docs/superpowers/specs/2026-12-09-arcade-design.md › Ranking). */
export const ARCADE_BOARD_SIZE = 100;

/** A run over: its text (`formatArcadeRun`), its end tick, its length in ms. */
export interface ArcadeRunDone {
  text: string;
  ticks: number;
  ms: number;
}

/**
 * The submission a run over makes, if any: only while the player takes part in the rankings,
 * for a new personal best (`bestMs`: the best before this run) that beats the board's 100th (on
 * equal ticks the earlier run stays ahead), or when the board is unknown (offline) or not full.
 */
export function arcadeSubmission(
  data: SaveData,
  run: ArcadeRunDone,
  bestMs: number,
  board: readonly ArcadeBoardRow[] | null,
): ArcadeSubmission | null {
  const id = data.ranking?.id ?? null;
  const by = rankingBy(data);
  if (id === null || by === null) return null;
  if (run.ms <= bestMs) return null;
  const last = board && board.length >= ARCADE_BOARD_SIZE ? board[ARCADE_BOARD_SIZE - 1] : null;
  if (last && run.ticks <= last.ticks) return null;
  return { run: run.text, id, by };
}

/**
 * What became of a run sent: its place; kept to be sent later (no connection: queued; the
 * records Worker not updated yet: later); refused for rules the Worker no longer takes (the game
 * not updated in time: outdated); or nothing to say.
 */
export type ArcadeSendOutcome =
  | { sent: 'ranked'; rank: number }
  | { sent: 'queued' }
  | { sent: 'later' }
  | { sent: 'outdated' }
  | { sent: 'none' };

/**
 * Sends a run: queued first (a page closed while sending loses nothing), then the queue flushed
 * (never two flushes at once, arcadePending). No answer for it, or one worth trying again: it
 * stays queued, sent at a later launch.
 */
export async function sendArcadeRun(
  s: ArcadeSubmission,
  deps: { add: (s: ArcadeSubmission) => void; flush: () => Promise<ArcadeSent[]> } = {
    add: addArcadePending,
    flush: () => flushArcadePending(),
  },
): Promise<ArcadeSendOutcome> {
  deps.add(s);
  const answer = (await deps.flush()).find((a) => a.run === s.run)?.answer;
  if (!answer) return { sent: 'queued' };
  if (answer.ok) return { sent: 'ranked', rank: answer.rank };
  if (answer.reason === 'outdated') return { sent: 'outdated' };
  // refused, but worth trying again: still in the queue (arcadePending keeps it)
  if (answer.reason === 'newer') return { sent: 'later' };
  return ARCADE_RETRY.has(answer.reason) ? { sent: 'queued' } : { sent: 'none' };
}
