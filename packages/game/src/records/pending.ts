import { levelFingerprint } from '@puzzlecave/core';
import { levelById } from '../levels';
import { PREVIEW } from '../preview';
import { browserStorage, type KV } from '../save';
import { ID_SHAPE } from '../stats/identity';
import { submitRecord, type Submission, type SubmitAnswer } from './api';
import { ANONYMOUS, rankingBy, rankingSave } from './identity';
import { applyAccepted, effectiveRecord } from './liveRecords';
import { markSent } from './sent';

export const PENDING_KEY = PREVIEW
  ? 'puzzlecave.preview.records.pending'
  : 'puzzlecave.records.pending';

type Accepted = Extract<SubmitAnswer, { ok: true }>;
type Send = (s: Submission) => Promise<SubmitAnswer | 'network'>;

/** Answers after which the submission is tried again at a later launch. */
const RETRY = new Set(['network', 'version', 'unknown-level', 'server', 'origin']);
// (not-ranked, not-better, no-ranking, bad-request, bad-trigram, not-won: dropped without a message)

/**
 * A stored submission of the right shape (the storage may hold anything): with a ranking id and
 * its signature, or with no id (a record of a player not taking part; an entry of an earlier
 * version, signed without an id, is sent as such a record).
 */
function isSubmission(v: unknown): v is Submission {
  if (typeof v !== 'object' || v === null) return false;
  const s = v as Record<string, unknown>;
  const signed =
    s.id === undefined
      ? s.by === undefined || typeof s.by === 'string'
      : typeof s.id === 'string' && ID_SHAPE.test(s.id) && typeof s.by === 'string';
  return (
    typeof s.level === 'string' &&
    (s.mode === 'normal' || s.mode === 'master') &&
    typeof s.moves === 'string' &&
    /^[UDLR]+$/.test(s.moves) &&
    signed &&
    typeof s.fp === 'string'
  );
}

function load(storage: KV | null, key: string): Submission[] {
  try {
    const raw = storage?.getItem(key);
    const v: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(v) ? v.filter(isSubmission) : [];
  } catch {
    return [];
  }
}

/**
 * Submissions not delivered yet (offline, a Worker error), one per level (the shortest): in
 * memory, mirrored to `storage` (null: memory only). `fpOf` gives a level's current fingerprint.
 */
export function makePending(
  storage: KV | null,
  key: string,
  fpOf: (id: string) => string | undefined,
  /** called with each accepted listed submission, to show it as the live record at once */
  onAccepted: (s: Submission, answer: Accepted) => void = () => {},
  /** called with the level and the time of each accepted listed submission (the player's own entries) */
  onSent: (levelId: string, at: number) => void = () => {},
  /**
   * The save's ranking id now (null: not taking part): an entry made under another id is dropped
   * unsent. Not given: every entry is sent.
   */
  currentId?: () => string | null,
  /** the save's signature now: an entry of the save's id is sent signed with it */
  currentBy: () => string | null = () => null,
  /**
   * A level's best known moves: an entry without an id (a record only) no longer strictly below
   * them is dropped unsent (the Worker would refuse it). Not given: every such entry is sent.
   */
  recordOf: (level: string) => { moves: number } | undefined = () => undefined,
) {
  let list = load(storage, key);
  /**
   * What is sent for an entry: the save's signature now for an entry of its id (the player may
   * have changed the initials since); no signature at all without an id (an entry of v1.1.1 kept
   * the initials it was signed with: never sent).
   */
  const outgoing = (p: Submission): Submission => {
    if (p.id === undefined) {
      const { by: _by, ...rest } = p;
      return rest;
    }
    const by = p.id === currentId?.() ? currentBy() : null;
    return by !== null ? { ...p, by } : p;
  };
  const save = () => {
    try {
      storage?.setItem(key, JSON.stringify(list));
    } catch {
      // memory only
    }
  };
  return {
    add(s: Submission): void {
      const old = list.find((p) => p.level === s.level);
      if (old && old.moves.length <= s.moves.length) return;
      list = [...list.filter((p) => p.level !== s.level), s];
      save();
    },
    take: (): Submission[] => [...list],
    /** Drops what no longer matches its level or the player's id, sends the rest, keeps what may succeed later. */
    async flush(send: Send): Promise<void> {
      const done: Submission[] = [];
      const id = currentId?.();
      const todo = list.filter((p) => {
        // another level now, or another ranking id (the player left the ranking, or the cloud
        // save brought another device's id): dropped without a message
        const otherId = p.id !== undefined && id !== undefined && p.id !== id;
        // a record only, no longer one: dropped too
        const record = p.id === undefined ? recordOf(p.level) : undefined;
        const beaten = record !== undefined && p.moves.length >= record.moves;
        if (p.fp === fpOf(p.level) && !otherId && !beaten) return true;
        done.push(p);
        return false;
      });
      for (const p of todo) {
        let reason: string;
        const out = outgoing(p);
        try {
          const answer = await send(out);
          reason = answer === 'network' ? 'network' : answer.ok ? '' : answer.reason;
          // a record sent without an id is never listed: neither the live record nor an own entry
          if (answer !== 'network' && answer.ok && answer.rank !== null) {
            onAccepted(out, answer);
            onSent(p.level, answer.at);
          }
        } catch {
          continue; // kept
        }
        if (!RETRY.has(reason)) done.push(p);
      }
      // (what was added while sending stays)
      list = list.filter((p) => !done.includes(p));
      save();
    },
  };
}

const fpOf = (id: string) => {
  try {
    return levelFingerprint(levelById(id));
  } catch {
    return undefined;
  }
};
const pending = makePending(
  browserStorage(),
  PENDING_KEY,
  fpOf,
  (s, a) => applyAccepted(s.level, s.fp, s.by ?? ANONYMOUS, a.moves, a.record),
  markSent,
  () => rankingSave()?.ranking?.id ?? null,
  () => {
    const data = rankingSave();
    return data ? rankingBy(data) : null;
  },
  effectiveRecord,
);

export const addPending = pending.add;
export const flushPending = (send: Send = submitRecord): Promise<void> => pending.flush(send);
