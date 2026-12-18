import { RECORDS_URL } from '../records/api';

// The body of POST /stats, mirrored from packages/records/src/statsBatch.ts (the game does not
// import packages/records).

export type Medal = 'gold' | 'silver' | 'bronze';
export type MasterMedal = 'master' | 'grandMaster';

/** One level's progress as this id's save has it now, with its total attempts. */
export interface LevelTotals {
  level: string;
  completed: boolean;
  bestMoves?: number;
  bestTimeMs?: number;
  /** the device the best time was set on (absent: not noted) */
  timeForm?: 'touch' | 'desktop';
  masterBestMoves?: number;
  masterBestTimeMs?: number;
  medals: { moves?: Medal; time?: Medal; master?: MasterMedal };
  /** total attempts of this id's save on the level */
  attempts: number;
  /** the attempts up to and including the first win (needs completed) */
  firstWin?: number;
}

/** The game's settings worth counting; every key is optional, a bad one is dropped by the Worker. */
export interface StatsSettings {
  /** what the device is played with: a touch screen, or a mouse and keyboard */
  form?: 'touch' | 'desktop';
  lang?: string;
  repeatRate?: number;
  cloud?: boolean;
  ranking?: 'initials' | 'anonymous' | 'off' | 'none';
  music?: boolean;
  musicVolume?: number;
  sfx?: boolean;
  sfxVolume?: number;
  vibration?: boolean;
  touchControl?: string;
  dragMode?: string;
  dragStep?: number;
  torchlight?: boolean;
  dust?: boolean;
  vignette?: boolean;
  smoothing?: boolean;
}

/**
 * The arcade runs of every device of the save, added up (src/stats/play.ts arcadeTotals; the
 * Worker's caps: 40 duration buckets, 30 days, 12 death keys, 120 piece ids).
 */
export interface ArcadeTotals {
  runs: number;
  /** the longest run, ms */
  bestMs: number;
  /** 'YYYY-MM-DD' (UTC) → runs that day, the 30 latest days */
  byDay: Record<string, number>;
  /** runs by 15 s bucket, the last taking every longer run */
  durations: number[];
  /** `durations` of the touch devices and of the desktop ones; the rest did not tell */
  durationsForms?: { touch: number[]; desktop: number[] };
  /** `${cause}:${phase}` → deaths; cause red | water | rock, phase 0 to 3 */
  deaths: Record<string, number>;
  /** piece id → deaths on it */
  pieces: Record<string, number>;
  /** `${cause}:${bucket}` → deaths, the buckets of `durations` (absent before the first counted) */
  deathTimes?: Record<string, number>;
}

/** The totals of a stats id: they replace the stored ones, unless the stored stamp is newer. */
export interface Totals {
  id: string;
  version: string;
  /** freshness of the save these totals come from (ms) */
  stamp: number;
  launches: number;
  /** the time in levels and arcade runs (until v1.1.4, `playMs`: the menus included) */
  gameMs: number;
  levels: LevelTotals[];
  /**
   * the game time (ms) of the save's touch devices and of its desktop ones; the rest of gameMs is
   * from devices that did not tell (absent from older clients)
   */
  forms?: { touch: number; desktop: number };
  /** this device's settings (absent from older clients) */
  settings?: StatsSettings;
  /** the build's platform (`[a-z0-9-]{1,16}`; absent from older clients) */
  platform?: string;
  /** the arcade runs; absent when none or unchanged since the Worker acknowledged them */
  arcade?: ArcadeTotals;
}

/** The Worker's caps on totals: beyond them it refuses the whole body. */
export const MAX_LAUNCHES = 100_000;
export const MAX_PLAY_MS = 36_000_000_000; // 10 000 h
export const MAX_ATTEMPTS = 100_000;

/**
 * What became of a send: `ok` acknowledged; `busy` the Worker's daily budget is spent, and `offline`
 * no answer came (or the origin was refused): both send again later; `refused` the Worker refused
 * the content, sent again only once it changed.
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

/** Sends the totals; never throws, never logs. */
export async function postTotals(
  t: Totals,
  opts: { keepalive?: boolean } = {},
  timeoutMs = 8000,
): Promise<SendResult> {
  if (disabled()) return 'offline';
  try {
    const res = await post('/stats', t, opts.keepalive, timeoutMs);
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
  { status: 'ok'; data: unknown } | { status: 'unauthorized' } | { status: 'offline' };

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
