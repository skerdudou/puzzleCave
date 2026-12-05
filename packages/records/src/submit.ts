// The checks of a submitted solution, in a fixed order: the cheap ones first, and the replay only
// for a run shorter than the record, so its cost is bounded by the record's length.
import { isTrigramAllowed, parseMoves, replay, type Mode } from '@puzzlecave/core';
import type { LevelEntry } from './levels';
import type { StoredRecord } from './store';

export type Reason =
  | 'bad-request'
  | 'unknown-level'
  | 'version'
  | 'proven'
  | 'bad-trigram'
  | 'not-better'
  | 'not-won'
  // an unexpected error in the Worker (the router's answer, never checkSubmission's)
  | 'server';

/** The most letters a submission may hold (far above any record), so the replay stays bounded. */
export const MAX_MOVES = 10_000;

/** The body of POST /submit. */
export interface Submission {
  level: string;
  mode: Mode;
  /** U/D/L/R letters */
  moves: string;
  by: string;
  fp: string;
}

export type Previous = { moves: number; by: string } | undefined;

export type CheckResult =
  { ok: true; moves: number; previous: Previous } | { ok: false; reason: Reason; record?: number };

const MOVES_RE = /^[UDLR]+$/;

/** True when `input` has the shape of a submission (the values themselves checked later). */
export function isSubmission(input: unknown): input is Submission {
  if (typeof input !== 'object' || input === null) return false;
  const o = input as Record<string, unknown>;
  return (
    typeof o.level === 'string' &&
    (o.mode === 'normal' || o.mode === 'master') &&
    typeof o.moves === 'string' &&
    o.moves.length <= MAX_MOVES &&
    MOVES_RE.test(o.moves) &&
    typeof o.by === 'string' &&
    typeof o.fp === 'string'
  );
}

/**
 * Whether a submission beats the level's record: the lower of the bundled baseline and the stored
 * record (`current`, which counts only on the same layout).
 */
export function checkSubmission(
  input: unknown,
  entry: LevelEntry | undefined,
  current: StoredRecord | undefined,
): CheckResult {
  if (!isSubmission(input)) return { ok: false, reason: 'bad-request' };
  if (!entry) return { ok: false, reason: 'unknown-level' };
  if (input.fp !== entry.fp) return { ok: false, reason: 'version' };
  if (entry.proven) return { ok: false, reason: 'proven' };
  if (!isTrigramAllowed(input.by)) return { ok: false, reason: 'bad-trigram' };

  let previous: Previous =
    entry.best !== undefined ? { moves: entry.best, by: entry.by ?? '' } : undefined;
  if (current && current.fp === entry.fp && (!previous || current.moves <= previous.moves))
    previous = { moves: current.moves, by: current.by };
  const record = previous?.moves ?? Infinity;
  // before any replay: a run is never shorter than its letters
  if (input.moves.length >= record) return { ok: false, reason: 'not-better', record };

  const end = replay(entry.level, parseMoves(input.moves), input.mode);
  if (end.status !== 'won') return { ok: false, reason: 'not-won' };
  if (end.moves >= record) return { ok: false, reason: 'not-better', record };
  return { ok: true, moves: end.moves, previous };
}
