import type { Mode } from '@puzzlecave/core';

/** The records Worker (the development server's own: .env.development). */
export const RECORDS_URL: string =
  import.meta.env.VITE_RECORDS_URL ?? 'https://puzzlecave-records.cf-mail-test.workers.dev';

export interface LiveEntry {
  moves: number;
  by: string;
  at: number;
  fp: string;
}
/** level id → the live record */
export type LiveTable = Record<string, LiveEntry>;

export interface Submission {
  level: string;
  mode: Mode;
  /** UDLR letters */
  moves: string;
  by: string;
  fp: string;
}

export type Reason =
  | 'bad-request'
  | 'unknown-level'
  | 'version'
  | 'no-ranking'
  | 'bad-trigram'
  | 'not-better'
  | 'not-won'
  | 'server';

/** The Worker's answer to a submission (mirrors packages/records, which the game does not import). */
export type SubmitAnswer =
  | { ok: true; moves: number }
  /** `record`: the stored record's moves (a refusal as not-better) */
  | { ok: false; reason: Reason; record?: number };

/** Only the well-formed entries of a parsed table; the others are dropped silently. */
export function sanitiseTable(raw: unknown): LiveTable {
  const out: LiveTable = {};
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return out;
  for (const [id, e] of Object.entries(raw)) {
    const v = e as Partial<LiveEntry> | null;
    if (
      typeof v === 'object' &&
      v !== null &&
      typeof v.moves === 'number' &&
      Number.isFinite(v.moves) &&
      v.moves > 0 &&
      typeof v.by === 'string' &&
      typeof v.fp === 'string' &&
      typeof v.at === 'number'
    )
      out[id] = { moves: v.moves, by: v.by, at: v.at, fp: v.fp };
  }
  return out;
}

/** No fetch in the e2e tests unless they mock a records URL (the config sets VITE_RECORDS_URL). */
const disabled = () =>
  import.meta.env.VITE_E2E === '1' && import.meta.env.VITE_RECORDS_URL === undefined;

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
    return body;
  } catch {
    return 'network';
  }
}
