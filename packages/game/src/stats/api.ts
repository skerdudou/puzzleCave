import { RECORDS_URL } from '../records/api';

// The body of POST /stats, mirrored from packages/records/src/statsBatch.ts (the game does not
// import packages/records).

export type Medal = 'gold' | 'silver' | 'bronze';
export type MasterMedal = 'master' | 'grandMaster';

/** One level's progress as the player has it now, with the attempts since the last batch. */
export interface LevelDelta {
  level: string;
  completed: boolean;
  bestMoves?: number;
  bestTimeMs?: number;
  masterBestMoves?: number;
  masterBestTimeMs?: number;
  medals: { moves?: Medal; time?: Medal; master?: MasterMedal };
  attempts: number;
  /** the attempt (1-based, among this batch's) that was the first win */
  winAt?: number;
}

export interface Batch {
  id: string;
  /** the sending device's random id: `seq` counts that device's batches */
  device: string;
  seq: number;
  version: string;
  launches: number;
  playMs: number;
  levels: LevelDelta[];
}

/** The Worker's caps per batch: beyond them it refuses the whole batch. */
export const MAX_LAUNCHES = 50;
export const MAX_PLAY_MS = 24 * 3600 * 1000;
export const MAX_ATTEMPTS = 500;

/**
 * What became of a batch: `ok` acknowledged; `busy` the Worker's daily budget is spent, and
 * `offline` no answer came (or the origin was refused): both keep the batch for later; `refused`
 * the Worker refused its content, and it is dropped.
 */
export type SendResult = 'ok' | 'busy' | 'refused' | 'offline';

/**
 * No fetch in the e2e builds unless the page opted in (a spec that mocks the Worker sets this
 * storage flag): the other specs would log the unreachable URL's failed requests.
 */
const disabled = (): boolean => {
  if (import.meta.env.VITE_E2E !== '1') return false;
  try {
    return localStorage.getItem('puzzlecave.e2e.stats') !== '1';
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

/**
 * A POST of a JSON body as text/plain: a simple request, without a CORS preflight. `keepalive`
 * lets it finish after the page is hidden or closed.
 */
const post = (path: string, body: unknown, keepalive: boolean | undefined, timeoutMs: number) =>
  timed(
    path,
    {
      method: 'POST',
      headers: { 'content-type': 'text/plain' },
      body: JSON.stringify(body),
      ...(keepalive ? { keepalive } : {}),
    },
    timeoutMs,
  );

/** Sends a batch; never throws, never logs. */
export async function postBatch(
  b: Batch,
  opts: { keepalive?: boolean } = {},
  timeoutMs = 8000,
): Promise<SendResult> {
  if (disabled()) return 'offline';
  try {
    const res = await post('/stats', b, opts.keepalive, timeoutMs);
    if (res.status === 400) return 'refused';
    if (res.status === 503) return 'busy';
    if (!res.ok) return 'offline';
    const body = (await res.json()) as { ok?: unknown } | null;
    return body?.ok === true ? 'ok' : 'offline';
  } catch {
    return 'offline';
  }
}

/**
 * Asks the Worker to delete an id's rows. True once it answered for the id (deleted, or refused
 * as malformed: asking again would not help); false to ask again later. Never throws.
 */
export async function postForget(id: string, timeoutMs = 8000): Promise<boolean> {
  if (disabled()) return false;
  try {
    const res = await post('/stats/forget', { id }, undefined, timeoutMs);
    return res.ok || res.status === 400;
  } catch {
    return false;
  }
}

/**
 * What GET /stats answered: the aggregates, a refused key (401), or nothing usable (offline, or
 * any other failure).
 */
export type StatsResult =
  | { status: 'ok'; data: unknown }
  | { status: 'unauthorized' }
  | { status: 'offline' };

/** GET /stats with its outcome told apart (the Stats page). Never throws. */
export async function fetchStatsResult(key: string, timeoutMs = 15000): Promise<StatsResult> {
  if (disabled()) return { status: 'offline' };
  try {
    const res = await timed('/stats', { headers: { authorization: `Bearer ${key}` } }, timeoutMs);
    if (res.status === 401) return { status: 'unauthorized' };
    if (!res.ok) return { status: 'offline' };
    return { status: 'ok', data: (await res.json()) as unknown };
  } catch {
    return { status: 'offline' };
  }
}

/** The aggregates of GET /stats (the Stats page), or null when unavailable. Never throws. */
export async function fetchStats(key: string, timeoutMs = 15000): Promise<unknown | null> {
  const r = await fetchStatsResult(key, timeoutMs);
  return r.status === 'ok' ? r.data : null;
}
