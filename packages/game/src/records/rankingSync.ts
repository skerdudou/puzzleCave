import { PREVIEW } from '../preview';
import { browserStorage, type KV, type SaveData } from '../save';
import { ID_SHAPE } from '../stats/identity';
import { rankingCall } from './api';
import { rankingBy, setRankingChoice, type RankingChoice } from './identity';

export const SYNC_KEY = PREVIEW ? 'puzzlecave.preview.records.sync' : 'puzzlecave.records.sync';

/**
 * A call on the player's ranking identity still to make: sign all of the id's entries anew, delete
 * them (the player left the ranking), or move `from`'s entries to `to` (the cloud save gave this
 * device another device's id).
 */
export type SyncOp =
  | { kind: 'rename'; id: string; by: string }
  | { kind: 'forget'; id: string }
  | { kind: 'adopt'; from: string; to: string };

/** 'retry': kept for later, the rest of the queue waiting behind it (the calls' order matters). */
export type SendOp = (op: SyncOp) => Promise<'ok' | 'retry' | 'drop'>;

interface Stored {
  ops: SyncOp[];
  /** the ranking id last seen in the save (null: none); absent: never looked */
  seen?: string | null;
}

const isId = (v: unknown): v is string => typeof v === 'string' && ID_SHAPE.test(v);

function isOp(v: unknown): v is SyncOp {
  if (typeof v !== 'object' || v === null) return false;
  const o = v as Record<string, unknown>;
  if (o.kind === 'rename') return isId(o.id) && typeof o.by === 'string';
  if (o.kind === 'forget') return isId(o.id);
  if (o.kind === 'adopt') return isId(o.from) && isId(o.to) && o.from !== o.to;
  return false;
}

function load(storage: KV | null, key: string): Stored {
  try {
    const raw = storage?.getItem(key);
    const v = (raw ? JSON.parse(raw) : {}) as Partial<Stored> | null;
    const ops = Array.isArray(v?.ops) ? v.ops.filter(isOp) : [];
    const seen = v?.seen === null || isId(v?.seen) ? v.seen : undefined;
    return seen === undefined ? { ops } : { ops, seen };
  } catch {
    return { ops: [] };
  }
}

const sameOp = (a: SyncOp, b: SyncOp) => JSON.stringify(a) === JSON.stringify(b);

/**
 * The queue of calls on the player's ranking identity: in memory, mirrored to `storage` (null:
 * memory only) with the id last seen in the save. Sent in order; one that fails for now stops the
 * flush, to be tried again at the next one (the next launch at the latest).
 */
export function makeRankingSync(storage: KV | null, key: string, send: SendOp) {
  const state = load(storage, key);
  const save = () => {
    try {
      storage?.setItem(key, JSON.stringify(state));
    } catch {
      // memory only
    }
  };
  const push = (op: SyncOp) => {
    if (!state.ops.some((o) => sameOp(o, op))) state.ops.push(op);
    save();
  };
  let running: Promise<void> | null = null;
  const run = async () => {
    // what is queued while sending is sent in the same run
    while (state.ops.length > 0) {
      const op = state.ops[0]!;
      let answer: 'ok' | 'retry' | 'drop';
      try {
        answer = await send(op);
      } catch {
        answer = 'retry';
      }
      if (answer === 'retry') return;
      state.ops = state.ops.filter((o) => o !== op);
      save();
    }
  };
  const sync = {
    /** The id's entries signed `by` from now on: one rename per id is kept, the latest. */
    queueRename(id: string, by: string): void {
      state.ops = state.ops.filter((o) => !(o.kind === 'rename' && o.id === id));
      push({ kind: 'rename', id, by });
    },
    /** The id's entries deleted: a rename of the id still queued has no use left. */
    queueForget(id: string): void {
      state.ops = state.ops.filter((o) => !(o.kind === 'rename' && o.id === id));
      push({ kind: 'forget', id });
    },
    queueAdopt(from: string, to: string): void {
      if (from !== to) push({ kind: 'adopt', from, to });
    },
    take: (): SyncOp[] => [...state.ops],
    /**
     * Sends the queue. A flush asked while one runs waits for it, then sends what it left (what
     * was queued as it ended), so that no call is ever sent twice at once.
     */
    flush(): Promise<void> {
      if (running) return running.then(() => (state.ops.length > 0 ? sync.flush() : undefined));
      running = run().finally(() => {
        running = null;
      });
      return running;
    },
    /**
     * Follows the save's ranking id from one look to the next (the launch, a cloud merge): an id
     * replaced by another (the cloud save took another device's) has its entries adopted by the
     * new one, then signed as the player chose; an id gone (the player left the ranking, maybe on
     * another device) has its entries forgotten. The first look only remembers the id. A save
     * without the field (not chosen yet, a file from before it) says nothing: nothing is queued
     * and the id seen stays.
     */
    follow(data: SaveData): void {
      if (data.ranking === undefined) return;
      const current = data.ranking.id;
      const seen = state.seen;
      state.seen = current;
      // the id in use again (the player left offline, then a merge brought the id back): its
      // entries are the player's, a forget of it still queued must not delete them
      if (current !== null)
        state.ops = state.ops.filter((o) => !(o.kind === 'forget' && o.id === current));
      if (seen !== undefined && seen !== null && seen !== current) {
        // (an id is null only with the choice off: sanitiseRanking, setRankingChoice)
        if (current === null) {
          if (data.ranking.choice === 'off') sync.queueForget(seen);
        } else {
          sync.queueAdopt(seen, current);
          const by = rankingBy(data);
          if (by !== null) sync.queueRename(current, by);
        }
      }
      save();
    },
  };
  return sync;
}

/**
 * The player's ranking choice made on the welcome screen or in the options: `trigram`, when given,
 * becomes the saved initials. Returns the calls it needs: the entries of an id kept signed anew
 * when their signature changed (new initials, initials to anonymous or back), or the old id's
 * entries forgotten when the player leaves. A new id has no entries yet: nothing to call.
 */
export function rankingChanges(
  data: SaveData,
  choice: RankingChoice,
  trigram: string | undefined,
  now: number,
): SyncOp[] {
  const before = rankingBy(data);
  if (trigram !== undefined) data.trigram = trigram;
  const { oldId } = setRankingChoice(data, choice, now);
  if (oldId === null) return [];
  if (choice === 'off') return data.ranking?.id === null ? [{ kind: 'forget', id: oldId }] : [];
  const by = rankingBy(data);
  return by !== null && by !== before && data.ranking?.id === oldId
    ? [{ kind: 'rename', id: oldId, by }]
    : [];
}

const sendOp: SendOp = (op) => {
  if (op.kind === 'rename') return rankingCall('/rename', { id: op.id, by: op.by });
  if (op.kind === 'forget') return rankingCall('/forget-ranking', { id: op.id });
  return rankingCall('/adopt-ranking', { from: op.from, to: op.to });
};
const sync = makeRankingSync(browserStorage(), SYNC_KEY, sendOp);

/** Sends the queued calls (at launch, and after each one queued); never throws. */
export const flushRankingSync = (): Promise<void> => sync.flush();
export function queueRename(id: string, by: string): void {
  sync.queueRename(id, by);
  void flushRankingSync();
}
export function queueForget(id: string): void {
  sync.queueForget(id);
  void flushRankingSync();
}
export function queueAdopt(from: string, to: string): void {
  sync.queueAdopt(from, to);
  void flushRankingSync();
}
/** After the save's ranking id may have changed under this device (a launch, a cloud merge). */
export function followRankingId(data: SaveData): void {
  sync.follow(data);
  void flushRankingSync();
}
/**
 * Applies the player's ranking choice (rankingChanges) and queues the calls it needs, then sends
 * them. Saving is the caller's.
 */
export function chooseRanking(
  data: SaveData,
  choice: RankingChoice,
  trigram: string | undefined,
  now: number,
): void {
  for (const op of rankingChanges(data, choice, trigram, now)) {
    if (op.kind === 'forget') sync.queueForget(op.id);
    else if (op.kind === 'rename') sync.queueRename(op.id, op.by);
  }
  followRankingId(data);
}
