import { levelFingerprint } from '@puzzlecave/core';
import { levelById } from '../levels';
import { PREVIEW } from '../preview';
import { browserStorage, type KV } from '../save';
import { submitRecord, type LiveEntry, type Submission, type SubmitAnswer } from './api';
import { setLiveRecord } from './liveRecords';

export const PENDING_KEY = PREVIEW
  ? 'puzzlecave.preview.records.pending'
  : 'puzzlecave.records.pending';

type Send = (s: Submission) => Promise<SubmitAnswer | 'network'>;

/** Answers after which the submission is tried again at a later launch. */
const RETRY = new Set(['network', 'version', 'unknown-level', 'server']);

function load(storage: KV | null, key: string): Submission[] {
  try {
    const raw = storage?.getItem(key);
    const v: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(v) ? (v as Submission[]) : [];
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
  /** called with each accepted submission, to show it as the live record at once */
  onAccepted: (levelId: string, entry: LiveEntry) => void = () => {},
) {
  let list = load(storage, key);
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
    /** Drops what no longer matches its level, sends the rest, keeps what may succeed later. */
    async flush(send: Send): Promise<void> {
      const done: Submission[] = [];
      const todo = list.filter((p) => {
        if (p.fp === fpOf(p.level)) return true;
        done.push(p); // another level now: dropped without a message
        return false;
      });
      for (const p of todo) {
        let reason: string;
        try {
          const answer = await send(p);
          reason = answer === 'network' ? 'network' : answer.ok ? '' : answer.reason;
          if (answer !== 'network' && answer.ok)
            onAccepted(p.level, { moves: answer.moves, by: p.by, at: Date.now(), fp: p.fp });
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
const pending = makePending(browserStorage(), PENDING_KEY, fpOf, setLiveRecord);

export const addPending = pending.add;
export const takePending = pending.take;
export const flushPending = (send: Send = submitRecord): Promise<void> => pending.flush(send);
