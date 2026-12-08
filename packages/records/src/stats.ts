// The statistics routes (design: docs/superpowers/specs/2026-12-06-analytics-design.md): POST
// /stats takes a player's totals, POST /stats/forget deletes a player, GET /stats gives the
// aggregates to the owner's page.
import { chapters, levels } from './levelsData';
import { ID_RE, parseTotals } from './statsBatch';
import { STATS_DAILY_ROWS, type StatsAggregates, type StatsStore } from './statsStore';

/** The largest body of POST /stats (a full send of every level of a large save is below). */
export const MAX_STATS_BODY = 64 * 1024;

/** The body's JSON (sent as text/plain, no preflight), or undefined when too large or not JSON. */
async function readJson(request: Request): Promise<{ input: unknown } | undefined> {
  const length = request.headers.get('content-length');
  if (length !== null && !(Number(length) <= MAX_STATS_BODY)) return undefined;
  const text = await request.text();
  if (new TextEncoder().encode(text).length > MAX_STATS_BODY) return undefined;
  try {
    return { input: JSON.parse(text) };
  } catch {
    return undefined;
  }
}

export type StatsAnswer =
  { ok: true } | { ok: false; reason: 'bad-request' } | { ok: false; reason: 'busy' };

/** POST /stats: a stale send (older stamp than the stored) is answered ok too, so no retry. */
export async function postStats(request: Request, store: StatsStore): Promise<StatsAnswer> {
  const body = await readJson(request);
  if (!body) return { ok: false, reason: 'bad-request' };
  const totals = parseTotals(body.input, (id) => Object.hasOwn(levels, id));
  if (!totals) return { ok: false, reason: 'bad-request' };
  const result = await store.apply(totals, Date.now(), STATS_DAILY_ROWS);
  return result === 'busy' ? { ok: false, reason: 'busy' } : { ok: true };
}

/** POST /stats/forget: `{id}`. */
export async function forgetStats(request: Request, store: StatsStore): Promise<StatsAnswer> {
  const body = await readJson(request);
  const id = (body?.input as { id?: unknown } | null | undefined)?.id;
  if (typeof id !== 'string' || !ID_RE.test(id)) return { ok: false, reason: 'bad-request' };
  await store.forget(id);
  return { ok: true };
}

/** Whether the request carries `Authorization: Bearer <key>` (equal-length strings compared in constant time). */
export function keyMatches(request: Request, key: string): boolean {
  const given = request.headers.get('authorization') ?? '';
  const want = `Bearer ${key}`;
  const a = new TextEncoder().encode(given);
  const b = new TextEncoder().encode(want);
  // a length mismatch is rejected first (the length of the key is no secret worth the complexity)
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i]! ^ b[i]!;
  return diff === 0;
}

/**
 * GET /stats: the aggregates, kept ten minutes in D1 (the Cache API does nothing on workers.dev),
 * so that the page does not scan the tables on every load.
 */
export function getStats(store: StatsStore): Promise<StatsAggregates> {
  return store.cachedAggregates(Date.now(), chapters);
}
