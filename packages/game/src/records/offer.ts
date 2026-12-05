import { levelFingerprint, normalizeMoves, type Dir, type Mode } from '@puzzlecave/core';
import { levelById, provenOptimum } from '../levels';
import { toSaved } from '../replayText';
import type { Submission } from './api';
import { effectiveRecord } from './liveRecords';

export interface RecordOfferInfo {
  /** the best known solution's moves */
  from: number;
  /** this run's moves (the refused ones left out) */
  to: number;
  /** what to send, but the player's initials */
  submission: Omit<Submission, 'by'>;
}

/**
 * The offer to send a won run that beats the best known solution (the built-in or the live
 * record); undefined when the run is lost (`won`, or its moves replayed), the level is proven
 * optimal, it has no record, or the run does not beat it. The moves the game refused (into a wall) are not counted nor sent.
 */
export function recordOffer(
  levelId: string,
  mode: Mode,
  moveLog: readonly Dir[],
  won: boolean,
): RecordOfferInfo | undefined {
  if (!won || provenOptimum(levelId) !== undefined) return undefined;
  const record = effectiveRecord(levelId);
  if (!record) return undefined;
  const level = levelById(levelId);
  const { moves, status } = normalizeMoves(level, moveLog, mode);
  if (status !== 'won' || moves.length >= record.moves) return undefined;
  return {
    from: record.moves,
    to: moves.length,
    submission: {
      level: levelId,
      mode,
      moves: toSaved(moves, mode).moves,
      fp: levelFingerprint(level),
    },
  };
}
