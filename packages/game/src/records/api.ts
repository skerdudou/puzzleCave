import type { Mode } from '@puzzlecave/core';

/** The records Worker (the development server's own: .env.development). */
export const RECORDS_URL: string =
  import.meta.env.VITE_RECORDS_URL ?? 'https://puzzlecave-records.puzzlecave.workers.dev';

export interface LiveEntry {
  /**
   * the record to beat: the saved solution (listed or not; by null when uncredited), or a ranked
   * entry that equals or beats it
   */
  top: { moves: number; by: string | null };
  /** the 10th's moves when the ranking is full (a run enters below it), else null */
  cutoff: number | null;
  /** entries listed in the ranking (at most 10; an uncredited saved solution is not one) */
  count: number;
  fp: string;
}
/** level id → the level's ranking summary (ranked levels only) */
export type LiveTable = Record<string, LiveEntry>;

/** A row of a level's ranking, as `GET /board` gives it. */
export interface RankedEntry {
  rank: number;
  moves: number;
  /** null: no known author; '???': anonymous */
  by: string | null;
  /** when it was sent (ms since 1970); a repository solution's day (UTC midnight), null undated */
  at: number | null;
  mode: Mode;
}

export interface Submission {
  level: string;
  mode: Mode;
  /** UDLR letters */
  moves: string;
  /** the player's ranking id; absent: a record only, never listed (a player not taking part) */
  id?: string;
  /** the signature (initials or `???`), sent with `id` only */
  by?: string;
  fp: string;
}

export type Reason =
  | 'bad-request'
  | 'unknown-level'
  | 'version'
  | 'no-ranking'
  | 'bad-trigram'
  | 'not-ranked'
  /** the player's own entry on the level is as good already */
  | 'not-better'
  | 'not-won'
  /** this page's origin is not allowed to post (403) */
  | 'origin'
  | 'server';

/** The Worker's answer to a submission (mirrors packages/records, which the game does not import). */
export type SubmitAnswer =
  /**
   * `rank`: the place in the top 10 (null: a record sent without an id, never listed); `record`: a
   * new first place (strictly better); `at`: the stored entry's date (the Worker's clock)
   */
  | { ok: true; moves: number; rank: number | null; record: boolean; at: number }
  /** `cutoff`: the 10th's moves (a refusal as not-ranked) */
  | { ok: false; reason: Reason; cutoff?: number };

/** A ranking holds at most this many entries. */
export const RANKING_SIZE = 10;

const isCount = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0;
const isBy = (v: unknown): v is string | null => typeof v === 'string' || v === null;

/** Only the well-formed entries of a parsed table; the others are dropped silently. */
export function sanitiseTable(raw: unknown): LiveTable {
  const out: LiveTable = {};
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return out;
  for (const [id, e] of Object.entries(raw)) {
    const v = e as Partial<LiveEntry> | null;
    const top = v?.top as Partial<LiveEntry['top']> | null | undefined;
    if (
      typeof v === 'object' &&
      v !== null &&
      typeof top === 'object' &&
      top !== null &&
      isCount(top.moves) &&
      isBy(top.by) &&
      (v.cutoff === null || isCount(v.cutoff)) &&
      typeof v.count === 'number' &&
      Number.isInteger(v.count) &&
      v.count >= 0 && // 0: an uncredited saved solution is the record, nothing listed
      typeof v.fp === 'string'
    )
      out[id] = {
        top: { moves: top.moves, by: top.by },
        cutoff: v.cutoff,
        count: v.count,
        fp: v.fp,
      };
  }
  return out;
}

/**
 * No fetch in the e2e builds unless the page opted in (records.spec.ts, which mocks the Worker,
 * sets this storage flag): the other specs would log the unreachable URL's failed requests.
 */
const disabled = (): boolean => {
  if (import.meta.env.VITE_E2E !== '1') return false;
  try {
    return localStorage.getItem('puzzlecave.e2e.records') !== '1';
  } catch {
    return true;
  }
};

/** fetch with a timeout; every failure (network, timeout, aborted) rejects. */
async function timed(path: string, init: RequestInit, timeoutMs: number): Promise<Response> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    return await fetch(`${RECORDS_URL}${path}`, { ...init, signal: ctl.signal });
  } finally {
    clearTimeout(timer);
  }
}

/** The live records, or null (offline, slow, refused, unreadable): never throws, never logs. */
export async function fetchBest(timeoutMs = 4000): Promise<LiveTable | null> {
  if (disabled()) return null;
  try {
    const res = await timed('/best', {}, timeoutMs);
    if (!res.ok) return null;
    const body: unknown = await res.json();
    if (typeof body !== 'object' || body === null || Array.isArray(body)) return null;
    return sanitiseTable(body);
  } catch {
    return null;
  }
}

/** A level's ranking (at most 10 rows), or null (offline, slow, refused, unreadable): never throws. */
export async function fetchBoard(level: string, timeoutMs = 6000): Promise<RankedEntry[] | null> {
  if (disabled()) return null;
  try {
    const res = await timed(`/board?level=${encodeURIComponent(level)}`, {}, timeoutMs);
    if (!res.ok) return null;
    const body = (await res.json()) as { entries?: unknown } | null;
    if (!body || !Array.isArray(body.entries)) return null;
    const out: RankedEntry[] = [];
    for (const e of body.entries as (Partial<RankedEntry> | null)[]) {
      if (
        typeof e !== 'object' ||
        e === null ||
        !isCount(e.rank) ||
        !isCount(e.moves) ||
        !isBy(e.by) ||
        !(e.at === null || (typeof e.at === 'number' && Number.isFinite(e.at))) ||
        (e.mode !== 'normal' && e.mode !== 'master')
      )
        continue;
      out.push({ rank: e.rank, moves: e.moves, by: e.by, at: e.at, mode: e.mode });
    }
    return out.slice(0, RANKING_SIZE);
  } catch {
    return null;
  }
}

/** The Worker's answer, or 'network' where none came (offline, timeout, unreadable). */
export async function submitRecord(
  s: Submission,
  timeoutMs = 8000,
): Promise<SubmitAnswer | 'network'> {
  if (disabled()) return 'network';
  try {
    const res = await timed(
      '/submit',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(s),
      },
      timeoutMs,
    );
    const body = (await res.json()) as SubmitAnswer;
    if (typeof body !== 'object' || body === null || typeof body.ok !== 'boolean') return 'network';
    // an accepted answer without its date is unusable (the entry could not be recognised)
    if (body.ok && typeof body.at !== 'number') return 'network';
    return body;
  } catch {
    return 'network';
  }
}

/**
 * A call on the player's ranking identity (POST /rename, /forget-ranking, /adopt-ranking): 'ok',
 * 'retry' where it may succeed later (no answer, a refused origin, a Worker error), or 'drop' when
 * the Worker refused it for good (a malformed call, blocked initials).
 */
export async function rankingCall(
  path: '/rename' | '/forget-ranking' | '/adopt-ranking',
  body: Record<string, string>,
  timeoutMs = 8000,
): Promise<'ok' | 'retry' | 'drop'> {
  if (disabled()) return 'retry';
  try {
    const res = await timed(
      path,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      },
      timeoutMs,
    );
    if (res.ok) return 'ok';
    return res.status === 400 ? 'drop' : 'retry';
  } catch {
    return 'retry';
  }
}
