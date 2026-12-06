import { best, bestBy } from 'virtual:levels';
import { levelFingerprint } from '@puzzlecave/core';
import { isRanked, levelById } from '../levels';
import { PREVIEW } from '../preview';
import { browserStorage, type KV } from '../save';
import { RANKING_SIZE, fetchBest, sanitiseTable, type LiveEntry, type LiveTable } from './api';

export const LIVE_KEY = PREVIEW ? 'puzzlecave.preview.records.live' : 'puzzlecave.records.live';

export interface Effective {
  moves: number;
  /** undefined: a built-in solution without a `# by` line */
  by?: string;
}

/**
 * The lower of the built-in record and the live one, built from injected tables. A live entry
 * counts only for the same level (`fpOf`); on equal moves, the live one wins.
 */
export function makeEffectiveRecord(
  builtIn: Record<string, number>,
  builtInBy: Record<string, string>,
  fpOf: (id: string) => string | undefined,
  live: () => LiveTable,
): (id: string) => Effective | undefined {
  return (id) => {
    const b = builtIn[id];
    const base: Effective | undefined =
      b === undefined ? undefined : { moves: b, by: builtInBy[id] };
    const l = live()[id];
    if (l && l.fp === fpOf(id) && (base === undefined || l.top.moves <= base.moves))
      return { moves: l.top.moves, by: l.top.by ?? undefined };
    return base;
  };
}

/**
 * Whether a won run of `moves` enters the level's ranking, built from injected tables; undefined
 * when it does not (the level is not ranked, or the ranking is full and the run is not below its
 * 10th). `record`: strictly below the first. Without usable live data for the level (none, or
 * another layout), only a run strictly below the built-in record is offered (as a record): the
 * ranking's state is unknown. The rank is not estimated: the Worker answers it.
 */
export function makeEntersRanking(
  builtIn: Record<string, number>,
  fpOf: (id: string) => string | undefined,
  live: () => LiveTable,
  ranked: (id: string) => boolean,
): (id: string, moves: number) => { record: boolean } | undefined {
  return (id, moves) => {
    if (!ranked(id)) return undefined;
    const l = live()[id];
    if (l && l.fp === fpOf(id)) {
      if (l.cutoff !== null && moves >= l.cutoff) return undefined;
      return { record: moves < l.top.moves };
    }
    // nothing known of the ranking: offered only for a run below the built-in record
    const b = builtIn[id];
    return b !== undefined && moves < b ? { record: true } : undefined;
  };
}

/** A ranking holds at most this many entries (see api.ts). */
export { RANKING_SIZE };

function load(storage: KV | null, key: string): LiveTable {
  try {
    const raw = storage?.getItem(key);
    const v: unknown = raw ? JSON.parse(raw) : {};
    return sanitiseTable(v);
  } catch {
    return {};
  }
}

/** The live table's cache: in memory, mirrored to `storage` (null: memory only). */
export function makeLiveRecords(storage: KV | null, key: string) {
  let cache = load(storage, key);
  const persist = () => {
    try {
      storage?.setItem(key, JSON.stringify(cache));
    } catch {
      // memory only
    }
  };
  return {
    table: (): LiveTable => cache,
    /**
     * After an accepted submission: a new record (`record`) becomes the cached `top`, the count
     * grows by one (capped at 10) and the cutoff stays as it was (a full ranking's new 10th is
     * unknown until the next refresh). Another entry of the ranking changes nothing here. Without
     * a cached entry for this layout, a one-entry ranking is made.
     */
    applyAccepted(levelId: string, fp: string, by: string, moves: number, record: boolean): void {
      if (!record) return;
      const old = cache[levelId];
      const entry: LiveEntry =
        old && old.fp === fp
          ? { ...old, top: { moves, by }, count: Math.min(RANKING_SIZE, old.count + 1) }
          : { top: { moves, by }, cutoff: null, count: 1, fp };
      cache = { ...cache, [levelId]: entry };
      persist();
    },
    /** Replaces the cache with the fetched table; any failure leaves it as it was. */
    async refresh(fetcher: () => Promise<LiveTable | null> = fetchBest): Promise<void> {
      try {
        const t = await fetcher();
        if (t) {
          cache = t;
          persist();
        }
      } catch {
        // offline: the cache stays
      }
    },
  };
}

const live = makeLiveRecords(browserStorage(), LIVE_KEY);

export const effectiveRecord = makeEffectiveRecord(
  best,
  bestBy,
  (id) => {
    try {
      return levelFingerprint(levelById(id));
    } catch {
      return undefined;
    }
  },
  live.table,
);
export const entersRanking = makeEntersRanking(
  best,
  (id) => {
    try {
      return levelFingerprint(levelById(id));
    } catch {
      return undefined;
    }
  },
  live.table,
  isRanked,
);
export const refreshLiveRecords = (): Promise<void> => live.refresh();
export const applyAccepted = live.applyAccepted;
