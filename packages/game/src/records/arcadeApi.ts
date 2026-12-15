import { PREVIEW } from '../preview';
import { browserStorage, type KV } from '../save';
import { RECORDS_URL } from './api';

/** A row of the arcade board, as `GET /arcade/board` gives it (best first). */
export interface ArcadeBoardRow {
  by: string;
  ticks: number;
  /** when it was sent (ms since 1970, the Worker's clock) */
  at: number;
}

export interface ArcadeSubmission {
  /** the run, as `formatArcadeRun` writes it */
  run: string;
  /** the player's ranking id */
  id: string;
  /** the signature (initials or `???`) */
  by: string;
}

export type ArcadeReason =
  | 'bad-request'
  /** this page's origin is not allowed to post */
  | 'origin'
  | 'bad-run'
  | 'too-long'
  | 'seed-taken'
  | 'not-ranked'
  | 'no-ranking'
  /** rules no longer accepted: the game was not updated in time (the run is dropped) */
  | 'outdated'
  /** rules newer than the Worker's (deployed after the game): sent again later */
  | 'newer'
  | 'server';

/** The Worker's answer to a run (mirrors packages/records, which the game does not import). */
export type ArcadeAnswer =
  { ok: true; rank: number; ticks: number; at: number } | { ok: false; reason: ArcadeReason };

/** The player's last accepted run: its ticks and its date (to find the player's own row). */
export interface ArcadeMine {
  ticks: number;
  at: number;
}

export const ARCADE_MINE_KEY = PREVIEW
  ? 'puzzlecave.preview.arcade.mine'
  : 'puzzlecave.arcade.mine';

const isCount = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0;

/** Same opt-in as records/api.ts: no fetch in the e2e builds unless the page asked for it. */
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

/** The arcade board (at most 100 rows), or null (offline, slow, refused, unreadable): never throws. */
export async function fetchArcadeBoard(timeoutMs = 6000): Promise<ArcadeBoardRow[] | null> {
  if (disabled()) return null;
  try {
    // revalidated every time: the Worker lets a copy live a minute, and right after a run is
    // ranked the browser's copy would still show the board from before it
    const res = await timed('/arcade/board', { cache: 'no-cache' }, timeoutMs);
    if (!res.ok) return null;
    const body = (await res.json()) as { rows?: unknown } | null;
    if (!body || !Array.isArray(body.rows)) return null;
    const out: ArcadeBoardRow[] = [];
    for (const r of body.rows as (Partial<ArcadeBoardRow> | null)[]) {
      if (typeof r !== 'object' || r === null) return null;
      if (typeof r.by !== 'string' || !isCount(r.ticks) || !isCount(r.at)) return null;
      out.push({ by: r.by, ticks: r.ticks, at: r.at });
    }
    return out;
  } catch {
    return null;
  }
}

/** Remembers an accepted run (`storage` null: nothing kept). */
function rememberMine(storage: KV | null, answer: ArcadeMine): void {
  try {
    storage?.setItem(ARCADE_MINE_KEY, JSON.stringify({ ticks: answer.ticks, at: answer.at }));
  } catch {
    // not kept
  }
}

/** The last accepted run's ticks and date, or null (none yet, or an unreadable stored value). */
export function lastArcadeRanked(storage: KV | null = browserStorage()): ArcadeMine | null {
  try {
    const raw = storage?.getItem(ARCADE_MINE_KEY);
    if (!raw) return null;
    const v = JSON.parse(raw) as Partial<ArcadeMine> | null;
    return v && isCount(v.ticks) && isCount(v.at) ? { ticks: v.ticks, at: v.at } : null;
  } catch {
    return null;
  }
}

/**
 * The Worker's answer, or 'network' where none came (offline, timeout, unreadable). An accepted
 * run is remembered as the player's last (`lastArcadeRanked`).
 */
export async function submitArcade(
  s: ArcadeSubmission,
  timeoutMs = 8000,
): Promise<ArcadeAnswer | 'network'> {
  if (disabled()) return 'network';
  try {
    const res = await timed(
      '/arcade/submit',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(s),
      },
      timeoutMs,
    );
    const body = (await res.json()) as Partial<ArcadeAnswer> | null;
    if (typeof body !== 'object' || body === null || typeof body.ok !== 'boolean') return 'network';
    if (body.ok) {
      const a = body as Partial<Extract<ArcadeAnswer, { ok: true }>>;
      // an accepted answer without its numbers is unusable (the player's row could not be found)
      if (!isCount(a.rank) || !isCount(a.ticks) || !isCount(a.at)) return 'network';
      rememberMine(browserStorage(), { ticks: a.ticks, at: a.at });
      return { ok: true, rank: a.rank, ticks: a.ticks, at: a.at };
    }
    const f = body as Partial<Extract<ArcadeAnswer, { ok: false }>>;
    return typeof f.reason === 'string' ? { ok: false, reason: f.reason } : 'network';
  } catch {
    return 'network';
  }
}
