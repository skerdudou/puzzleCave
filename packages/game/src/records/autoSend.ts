import { levelFingerprint, normalizeMoves, type Dir, type Mode } from '@puzzlecave/core';
import { isRanked, levelById } from '../levels';
import { toSaved } from '../replayText';
import { submitRecord, type Submission } from './api';
import { rankingBy, rankingSave } from './identity';
import { applyAccepted, effectiveRecord, entersRanking } from './liveRecords';
import { addPending } from './pending';
import { markSent } from './sent';

/**
 * What became of a won run (docs/superpowers/specs/2026-12-07-ranking-id-design.md › Result
 * screen): listed at `rank` (`record`: a new first place), a record sent without an id (never
 * listed), not better than the player's own entry, pushed out of the top 10 meanwhile (`recordOnly`:
 * a record sent without an id, beaten meanwhile), kept to be sent later, refused, or nothing sent
 * at all.
 */
export type SendOutcome =
  | { kind: 'ranked'; rank: number; record: boolean }
  | { kind: 'record' }
  | { kind: 'not-better' }
  | { kind: 'not-ranked'; recordOnly?: true }
  | { kind: 'pending' }
  | { kind: 'refused' }
  | { kind: 'none' };

/** Answers after which the run is kept to be sent at a later launch. */
const RETRY = new Set(['version', 'unknown-level', 'server', 'origin']);

/**
 * The submission a won run makes, if any: taking part, a run that enters the level's top 10 (with
 * the player's id and signature); not taking part, a run strictly better than the best known (with
 * neither). The moves the game refused (into a wall) are not counted nor sent.
 */
export function runSubmission(
  levelId: string,
  mode: Mode,
  moveLog: readonly Dir[],
): Submission | null {
  if (!isRanked(levelId)) return null;
  const level = levelById(levelId);
  const { moves, status } = normalizeMoves(level, moveLog, mode);
  if (status !== 'won') return null;
  const base = {
    level: levelId,
    mode,
    moves: toSaved(moves, mode).moves,
    fp: levelFingerprint(level),
  };
  const data = rankingSave();
  const id = data?.ranking?.id ?? null;
  const by = data ? rankingBy(data) : null;
  if (id !== null && by !== null)
    return entersRanking(levelId, moves.length) ? { ...base, id, by } : null;
  const record = effectiveRecord(levelId);
  return record === undefined || moves.length < record.moves ? base : null;
}

/**
 * Sends a won run on a ranked level without asking (once per result). Accepted and listed: shown
 * at once as the live record (a new first place), and kept as the player's own entry. No answer,
 * or one worth trying again later: kept, with its id, to be sent at a later launch.
 */
export function autoSend(
  levelId: string,
  mode: Mode,
  moveLog: readonly Dir[],
): Promise<SendOutcome> {
  return sendRun(runSubmission(levelId, mode, moveLog));
}

/** Sends the submission a won run makes (runSubmission; null: nothing to send), as autoSend. */
export async function sendRun(s: Submission | null): Promise<SendOutcome> {
  if (!s) return { kind: 'none' };
  const answer = await submitRecord(s);
  if (answer !== 'network' && answer.ok) {
    if (answer.rank === null) return { kind: 'record' };
    applyAccepted(s.level, s.fp, s.by!, answer.moves, answer.record);
    markSent(s.level, answer.at);
    return { kind: 'ranked', rank: answer.rank, record: answer.record };
  }
  if (answer === 'network' || RETRY.has(answer.reason)) {
    addPending(s);
    return { kind: 'pending' };
  }
  if (answer.reason === 'not-ranked')
    return s.id === undefined ? { kind: 'not-ranked', recordOnly: true } : { kind: 'not-ranked' };
  if (answer.reason === 'not-better') return { kind: 'not-better' };
  return { kind: 'refused' };
}
