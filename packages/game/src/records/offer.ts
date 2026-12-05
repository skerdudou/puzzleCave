import { levelFingerprint, normalizeMoves, type Dir, type Mode } from '@puzzlecave/core';
import type { MessageKey } from '../i18n';
import { levelById, provenOptimum } from '../levels';
import { toSaved } from '../replayText';
import type { Submission } from './api';
import { effectiveRecord, entersRanking } from './liveRecords';

/**
 * What the offer says: the proven optimum found (a proven level), a new record (strictly below
 * the best known), or a place in the top 10.
 */
export type OfferKind = 'optimum' | 'new' | 'top';

export interface RecordOfferInfo {
  kind: OfferKind;
  /** the best known solution's moves (a new record only) */
  from?: number;
  /** this run's moves (the refused ones left out) */
  to: number;
  /** what to send, but the signature */
  submission: Omit<Submission, 'by'>;
}

/**
 * The offer to sign a won run that enters the level's ranking (`entersRanking`), whatever its
 * medal; undefined when the run is lost (`won`, or its moves replayed), the level has no ranking,
 * or the run does not enter it. The moves the game refused (into a wall) are not counted nor sent.
 */
export function recordOffer(
  levelId: string,
  mode: Mode,
  moveLog: readonly Dir[],
  won: boolean,
): RecordOfferInfo | undefined {
  if (!won) return undefined;
  const level = levelById(levelId);
  const { moves, status } = normalizeMoves(level, moveLog, mode);
  if (status !== 'won') return undefined;
  const to = moves.length;
  const enters = entersRanking(levelId, to);
  if (!enters) return undefined;
  const submission = {
    level: levelId,
    mode,
    moves: toSaved(moves, mode).moves,
    fp: levelFingerprint(level),
  };
  const proven = provenOptimum(levelId);
  if (proven !== undefined) return { kind: to <= proven ? 'optimum' : 'top', to, submission };
  const record = enters.record ? effectiveRecord(levelId) : undefined;
  if (record) return { kind: 'new', from: record.moves, to, submission };
  return { kind: 'top', to, submission };
}

/** The offer panel's text: its message key and the values it names. */
export function offerMessage(offer: RecordOfferInfo): {
  key: Extract<MessageKey, 'recordOfferNew' | 'recordOfferTop' | 'recordOfferOptimum'>;
  vars: Record<string, number>;
} {
  if (offer.kind === 'new')
    return { key: 'recordOfferNew', vars: { from: offer.from ?? offer.to, to: offer.to } };
  if (offer.kind === 'optimum') return { key: 'recordOfferOptimum', vars: { to: offer.to } };
  return { key: 'recordOfferTop', vars: { to: offer.to } };
}
