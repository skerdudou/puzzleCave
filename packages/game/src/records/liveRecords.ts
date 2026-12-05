import { best, bestBy } from 'virtual:levels';
import { levelFingerprint } from '@puzzlecave/core';
import { levelById } from '../levels';
import { PREVIEW } from '../preview';
import { browserStorage, type KV } from '../save';
import { fetchBest, sanitiseTable, type LiveEntry, type LiveTable } from './api';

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
    if (l && l.fp === fpOf(id) && (base === undefined || l.moves <= base.moves))
      return { moves: l.moves, by: l.by };
    return base;
  };
}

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
    setLiveRecord(levelId: string, entry: LiveEntry): void {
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
export const refreshLiveRecords = (): Promise<void> => live.refresh();
export const setLiveRecord = live.setLiveRecord;
