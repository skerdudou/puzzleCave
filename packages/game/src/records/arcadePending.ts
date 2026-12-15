import { PREVIEW } from '../preview';
import { browserStorage, type KV } from '../save';
import { ID_SHAPE } from '../stats/identity';
import { submitArcade, type ArcadeAnswer, type ArcadeSubmission } from './arcadeApi';
import { rankingBy, rankingSave } from './identity';

export const ARCADE_PENDING_KEY = PREVIEW
  ? 'puzzlecave.preview.arcade.pending'
  : 'puzzlecave.arcade.pending';

type Send = (s: ArcadeSubmission) => Promise<ArcadeAnswer | 'network'>;

/** A run sent and the Worker's answer to it. */
export interface ArcadeSent {
  /** the run, as `formatArcadeRun` writes it */
  run: string;
  answer: ArcadeAnswer;
}

/** Answers after which the run is tried again at a later launch. */
export const ARCADE_RETRY: ReadonlySet<string> = new Set(['network', 'server', 'origin', 'newer']);
// (everything else is dropped without a message)

/** At most this many runs wait (the longest ones, which rank best). */
const MAX_PENDING = 5;

/** A stored run of the right shape (the storage may hold anything). */
function isSubmission(v: unknown): v is ArcadeSubmission {
  if (typeof v !== 'object' || v === null) return false;
  const s = v as Record<string, unknown>;
  return (
    typeof s.run === 'string' &&
    s.run !== '' &&
    typeof s.id === 'string' &&
    ID_SHAPE.test(s.id) &&
    typeof s.by === 'string'
  );
}

function load(storage: KV | null, key: string): ArcadeSubmission[] {
  try {
    const raw = storage?.getItem(key);
    const v: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(v) ? v.filter(isSubmission).slice(0, MAX_PENDING) : [];
  } catch {
    return [];
  }
}

/** Runs not delivered yet (offline, a Worker error): in memory, mirrored to `storage` (null: memory only). */
export function makeArcadePending(
  storage: KV | null,
  key: string,
  /**
   * The save's ranking id now (null: not taking part): a run queued under another id is dropped
   * unsent. Not given: every run is sent.
   */
  currentId?: () => string | null,
  /** the save's signature now: a run of the save's id is sent signed with it */
  currentBy: () => string | null = () => null,
) {
  let list = load(storage, key);
  /** What is sent for a run: the save's signature now (the player may have changed the initials since). */
  const outgoing = (p: ArcadeSubmission): ArcadeSubmission => {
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
  /** Sends every run once; keeps those that may succeed later. */
  async function flushOnce(send: Send): Promise<ArcadeSent[]> {
    const sent: ArcadeSent[] = [];
    const done: ArcadeSubmission[] = [];
    const id = currentId?.();
    for (const p of [...list]) {
      // another ranking id (the player left the ranking, or the cloud save brought another
      // device's id): dropped without a message
      if (id !== undefined && p.id !== id) {
        done.push(p);
        continue;
      }
      try {
        const answer = await send(outgoing(p));
        if (answer === 'network') continue; // kept
        sent.push({ run: p.run, answer });
        if (answer.ok || !ARCADE_RETRY.has(answer.reason)) done.push(p);
      } catch {
        // kept
      }
    }
    // (what was added while sending stays)
    list = list.filter((p) => !done.includes(p));
    save();
    return sent;
  }
  /** the flush sending now, and the one asked for meanwhile (to run once it is over) */
  let running: Promise<ArcadeSent[]> | null = null;
  let next: Promise<ArcadeSent[]> | null = null;
  const flush = (send: Send): Promise<ArcadeSent[]> => {
    if (!running) {
      running = flushOnce(send).finally(() => {
        running = null;
      });
      return running;
    }
    next ??= running.then(() => {
      next = null;
      return flush(send);
    });
    return next;
  };
  return {
    add(s: ArcadeSubmission): void {
      if (list.some((p) => p.run === s.run)) return;
      // the longest runs first, the others forgotten beyond the limit
      list = [...list, s].sort((a, b) => b.run.length - a.run.length).slice(0, MAX_PENDING);
      save();
    },
    get size(): number {
      return list.length;
    },
    /**
     * Sends every run; keeps those that may succeed later; gives the Worker's answers with their
     * runs (none for 'network'). Never two at once (a run would be sent twice): asked while one
     * sends, it runs once that one is over, a single one for all who asked meanwhile (with the
     * runs added since).
     */
    flush,
  };
}

const pending = makeArcadePending(
  browserStorage(),
  ARCADE_PENDING_KEY,
  () => rankingSave()?.ranking?.id ?? null,
  () => {
    const data = rankingSave();
    return data ? rankingBy(data) : null;
  },
);

export const addArcadePending = pending.add;
export const arcadePendingSize = (): number => pending.size;
export const flushArcadePending = (send: Send = submitArcade): Promise<ArcadeSent[]> =>
  pending.flush(send);
