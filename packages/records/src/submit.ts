// The checks of a submitted solution, in a fixed order: the cheap ones first, and the replay only
// for a run that may enter the level's top 10, so its cost is bounded by the 10th's length once
// the ranking is full (before: by 3 × the baseline, or MAX_MOVES without one). A submission
// without a ranking id (a player who does not take part, or a game still on v1.1.1) is a record or
// nothing: it must be strictly below the record, which also bounds its replay.
import { isTrigramAllowed, parseMoves, replay, type Mode } from '@puzzlecave/core';
import type { LevelEntry } from './levels';
import { RANKING_ID_RE } from './owner';
import { cutoffOf, rankingFor, recordTop } from './ranking';
import type { StoredEntry } from './store';

export type Reason =
  | 'bad-request'
  | 'unknown-level'
  | 'version'
  // the level's chapter has no ranking
  | 'no-ranking'
  | 'bad-trigram'
  // does not enter the level's top 10 (without an id: is no record)
  | 'not-ranked'
  // the player's own entry on the level is equal or better
  | 'not-better'
  | 'not-won'
  // an unexpected error in the Worker (the router's answer, never checkSubmission's)
  | 'server';

/** The most letters a submission may hold (far above any record), so the replay stays bounded. */
export const MAX_MOVES = 10_000;

/** The most letters a submission may hold while the ranking has room, given the baseline's moves. */
export const roomBound = (baseline: number): number => Math.min(MAX_MOVES, 3 * baseline);

/** The signature of an anonymous entry (accepted besides an allowed trigram). */
export const ANONYMOUS = '???';

/** The body of POST /submit. */
export interface Submission {
  level: string;
  mode: Mode;
  /** U/D/L/R letters */
  moves: string;
  /** the player's ranking id (RANKING_ID_RE); absent: a record only, never listed */
  id?: string;
  /** a trigram, or ANONYMOUS; required with `id`, ignored without (v1.1.1 sends one) */
  by?: string;
  fp: string;
}

/** The record before the submission, recordTop (by null: an uncredited saved solution). */
export type Previous = { moves: number; by: string | null } | undefined;

export type CheckResult =
  | { ok: true; moves: number; record: boolean; previous: Previous }
  | { ok: false; reason: Reason; cutoff?: number };

const MOVES_RE = /^[UDLR]+$/;

/** True when `input` has the shape of a submission (the values themselves checked later). */
export function isSubmission(input: unknown): input is Submission {
  if (typeof input !== 'object' || input === null) return false;
  const o = input as Record<string, unknown>;
  const signed =
    o.id === undefined
      ? o.by === undefined || typeof o.by === 'string'
      : typeof o.id === 'string' && RANKING_ID_RE.test(o.id) && typeof o.by === 'string';
  return (
    typeof o.level === 'string' &&
    (o.mode === 'normal' || o.mode === 'master') &&
    typeof o.moves === 'string' &&
    o.moves.length <= MAX_MOVES &&
    MOVES_RE.test(o.moves) &&
    signed &&
    typeof o.fp === 'string'
  );
}

/**
 * Whether a submission enters the level's top 10 (its listed rows: the fixed ones and the `stored`
 * entries of the level's layout), and whether it is a record: strictly below recordTop. `own` is
 * the submitting player's entry on the level: on this layout, the run must beat it. Without an id,
 * only a record passes.
 */
export function checkSubmission(
  input: unknown,
  entry: LevelEntry | undefined,
  stored: readonly StoredEntry[],
  own: StoredEntry | null = null,
): CheckResult {
  if (!isSubmission(input)) return { ok: false, reason: 'bad-request' };
  if (!entry) return { ok: false, reason: 'unknown-level' };
  if (input.fp !== entry.fp) return { ok: false, reason: 'version' };
  if (!entry.ranked) return { ok: false, reason: 'no-ranking' };
  const ranked = input.id !== undefined;
  if (ranked && input.by !== ANONYMOUS && !isTrigramAllowed(input.by!))
    return { ok: false, reason: 'bad-trigram' };

  const ranking = rankingFor(entry, stored);
  // the saved solution counts even when it is not listed (uncredited)
  const previous: Previous = recordTop(entry, ranking);
  if (!ranked) return checkRecord(input, entry, previous);
  const cutoff = cutoffOf(ranking);
  // before any replay: a run is never shorter than its letters
  if (cutoff !== null && input.moves.length >= cutoff)
    return { ok: false, reason: 'not-ranked', cutoff };
  // with room: at most 3 × the baseline (a run that long is no solution worth ranking), so the
  // replay stays bounded by the level's size rather than by MAX_MOVES
  if (cutoff === null && entry.best !== undefined && input.moves.length > roomBound(entry.best))
    return { ok: false, reason: 'not-ranked' };

  const end = replay(entry.level, parseMoves(input.moves), input.mode);
  if (end.status !== 'won') return { ok: false, reason: 'not-won' };
  if (cutoff !== null && end.moves >= cutoff) return { ok: false, reason: 'not-ranked', cutoff };
  // one place per player: an entry of an older layout is no longer listed and simply replaced
  if (own && own.fp === entry.fp && own.moves <= end.moves)
    return { ok: false, reason: 'not-better' };
  return { ok: true, moves: end.moves, record: !previous || end.moves < previous.moves, previous };
}

/** A submission without an id: accepted only strictly below the record. */
function checkRecord(input: Submission, entry: LevelEntry, previous: Previous): CheckResult {
  // before any replay: a run is never shorter than its letters
  if (previous && input.moves.length >= previous.moves) return { ok: false, reason: 'not-ranked' };
  const end = replay(entry.level, parseMoves(input.moves), input.mode);
  if (end.status !== 'won') return { ok: false, reason: 'not-won' };
  if (previous && end.moves >= previous.moves) return { ok: false, reason: 'not-ranked' };
  return { ok: true, moves: end.moves, record: true, previous };
}
