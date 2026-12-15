// The records Worker: each level has a top 10 (the players' entries and the repository's credited
// solutions). GET /best gives every level's record and cutoff, GET /board one level's ranking, POST
// /submit checks a solution, keeps it in D1 when it enters the top 10 (one place per player, known
// by the SHA-256 of their ranking id) and opens a GitHub issue when it is a new record; sent
// without an id, a solution counts as a record only and is never kept. POST /rename,
// /forget-ranking and /adopt-ranking manage a player's entries (rankingRoutes.ts). GET
// /arcade/board and POST /arcade/submit are the arcade top 100, each run replayed (arcadeRoutes.ts).
import type { D1Database } from '@cloudflare/workers-types';
import { normalizeMoves, parseMoves } from '@puzzlecave/core';
import { arcadeBoard, submitArcade } from './arcadeRoutes';
import { D1ArcadeStore, type ArcadeStore } from './arcadeStore';
import { issueFor } from './issue';
import type { LevelEntry } from './levels';
import { levels } from './levelsData';
import { forgetStats, getStats, keyMatches, postStats } from './stats';
import { D1StatsStore, type StatsStore } from './statsStore';
import { cutoffOf, rankedRows, rankingFor, recordTop } from './ranking';
import { D1Store, type NewEntry, type RecordStore, type StoredEntry } from './store';
import { ownerOf } from './owner';
import { adoptRanking, forgetRanking, renameRanking, type RouteAnswer } from './rankingRoutes';
import { ANONYMOUS, checkSubmission, isSubmission, type Previous, type Reason } from './submit';

export interface Env {
  DB: D1Database;
  /** the origins allowed to call the Worker, comma-separated (`http://localhost:*`: any port) */
  ALLOWED_ORIGINS: string;
  /** owner/name of the repository receiving the issues */
  REPO: string;
  /** a secret: fine-grained token, this repository only, Issues: write */
  GITHUB_TOKEN: string;
  /** "1": older arcade rules replayed while accepted (arcadeRules); else only the current ones */
  ARCADE_GRACE?: string;
  /** a secret: the bearer key of GET /stats (unset: the route answers 503) */
  STATS_KEY?: string;
}

export interface Deps {
  store?: RecordStore;
  fetchImpl?: typeof fetch;
  stats?: StatsStore;
  arcade?: ArcadeStore;
}

/**
 * Whether `origin` is one of ALLOWED_ORIGINS: an exact origin, or `scheme://host:*`, that origin
 * on any port (wrangler dev's `.dev.vars`: `http://localhost:*`).
 */
function originAllowed(origin: string, allowedOrigins: string): boolean {
  return allowedOrigins
    .split(',')
    .map((o) => o.trim())
    .some((a) =>
      a.endsWith(':*')
        ? origin.startsWith(a.slice(0, -1)) && /^\d+$/.test(origin.slice(a.length - 1))
        : a === origin,
    );
}

function corsHeaders(request: Request, env: Env): Record<string, string> {
  const origin = request.headers.get('origin');
  const ok = origin !== null && originAllowed(origin, env.ALLOWED_ORIGINS);
  return ok ? { 'Access-Control-Allow-Origin': origin, Vary: 'Origin' } : { Vary: 'Origin' };
}

function json(
  body: unknown,
  cors: Record<string, string>,
  extra: Record<string, string> = {},
  status = 200,
) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...cors, ...extra },
  });
}

/** A bundled level's entry: own keys only ("constructor" or "__proto__" is no level). */
function levelOf(id: string | null): LevelEntry | undefined {
  return id !== null && Object.hasOwn(levels, id) ? levels[id] : undefined;
}

interface Best {
  /** the record to beat (recordTop): the saved solution, listed or not, or a better listed row */
  top: { moves: number; by: string | null };
  /** the 10th's moves when the ranking is full (a run must be strictly below it), else null */
  cutoff: number | null;
  /** the listed rows (an uncredited saved solution takes no place) */
  count: number;
  fp: string;
}

/**
 * Every ranked level's record to beat, cutoff and count (none: no saved solution and no entry).
 */
async function best(store: RecordStore) {
  const byLevel = new Map<string, StoredEntry[]>();
  for (const e of await store.all()) {
    const list = byLevel.get(e.level);
    if (list) list.push(e);
    else byLevel.set(e.level, [e]);
  }
  const out: Record<string, Best> = {};
  for (const [id, entry] of Object.entries(levels)) {
    if (!entry.ranked) continue;
    const ranking = rankingFor(entry, byLevel.get(id) ?? []);
    const top = recordTop(entry, ranking);
    if (top)
      out[id] = {
        top,
        cutoff: cutoffOf(ranking),
        count: ranking.length,
        fp: entry.fp,
      };
  }
  return out;
}

/** The headers of a GitHub REST call made with the Worker's token. */
function githubHeaders(env: Env): Record<string, string> {
  return {
    Authorization: `Bearer ${env.GITHUB_TOKEN}`,
    Accept: 'application/vnd.github+json',
    'User-Agent': 'puzzlecave-records',
    'X-GitHub-Api-Version': '2022-11-28',
  };
}

/** Opens the issue announcing the record `r`; whether GitHub created it (a failure is logged). */
async function openIssue(
  r: NewEntry,
  previous: Previous,
  env: Env,
  fetchImpl: typeof fetch,
): Promise<boolean> {
  const entry = levels[r.level]!;
  const issue = issueFor(r, previous, entry.level.name, entry.lowerBound);
  try {
    const res = await fetchImpl(`https://api.github.com/repos/${env.REPO}/issues`, {
      method: 'POST',
      headers: { ...githubHeaders(env), 'Content-Type': 'application/json' },
      body: JSON.stringify(issue),
    });
    if (!res.ok) throw new Error(`GitHub answered ${res.status}: ${await res.text()}`);
    return true;
  } catch (err) {
    // the record is kept: it matters more than the alert
    console.error(`issue for ${r.level} (${r.moves} moves by ${r.by}) not created:`, err);
    return false;
  }
}

/** Whether `err` is a UNIQUE constraint failure (D1's, SQLite's and MemoryStore's message). */
function isUniqueViolation(err: unknown): boolean {
  return err instanceof Error && err.message.includes('UNIQUE constraint failed');
}

/**
 * The largest body POST /submit and the ranking routes read (a real submission, at most MAX_MOVES
 * letters, is far below).
 */
export const MAX_BODY = 16 * 1024;

/**
 * The largest body POST /arcade/submit reads: the longest legal run, a move every 4 ticks up to
 * MAX_RUN_TICKS, is about 60 KB of text.
 */
export const ARCADE_MAX_BODY = 80 * 1024;

/** The body's JSON, or undefined when it is larger than `max` or not JSON. */
async function readBody(request: Request, max = MAX_BODY): Promise<{ input: unknown } | undefined> {
  const length = request.headers.get('content-length');
  if (length !== null && !(Number(length) <= max)) return undefined;
  const text = await request.text();
  if (new TextEncoder().encode(text).length > max) return undefined;
  try {
    return { input: JSON.parse(text) };
  } catch {
    return undefined;
  }
}

async function submit(request: Request, env: Env, store: RecordStore, fetchImpl: typeof fetch) {
  const body = await readBody(request);
  if (!body) return { ok: false, reason: 'bad-request' } as const;
  const { input } = body;
  const s = isSubmission(input) ? input : undefined;
  const entry = s ? levelOf(s.level) : undefined;
  const stored = s && entry ? await store.list(s.level) : [];
  const owner = s?.id !== undefined ? await ownerOf(s.id) : undefined;
  const own = s && owner !== undefined ? await store.ownEntry(s.level, owner) : null;
  const result = checkSubmission(input, entry, stored, own);
  if (!result.ok || !s || !entry) return result;
  // the moves that count only (a refused one, into a wall, is left out): stored, and the issue's .sol
  const solution = normalizeMoves(entry.level, parseMoves(s.moves), s.mode)
    .moves.map((d) => d[0]!.toUpperCase())
    .join('');
  const added: NewEntry = {
    level: s.level,
    moves: result.moves,
    mode: s.mode,
    // without an id: an anonymous record, whatever `by` a v1.1.1 game sent
    by: owner !== undefined ? s.by! : ANONYMOUS,
    at: Date.now(),
    solution,
    fp: entry.fp,
    owner: owner ?? '',
  };
  if (owner === undefined) {
    // a record sent without an id is never listed; a record only when strictly below the best one
    // already sent without an id too, so that a resend opens no second issue
    const seen = await store.anonBest(s.level);
    if (seen !== null && added.moves >= seen) return { ok: false, reason: 'not-ranked' } as const;
    // the record it beats: the ranking's, or a better one sent without an id
    const previous: Previous =
      seen !== null && (!result.previous || seen < result.previous.moves)
        ? { moves: seen, by: null }
        : result.previous;
    // kept only once its issue is open; else a server error, so that the game keeps the run and
    // sends it again at a later launch
    if (!(await openIssue(added, previous, env, fetchImpl)))
      return { ok: false, reason: 'server' } as const;
    await store.setAnonBest(s.level, added.moves, added.at);
    return { ok: true, moves: result.moves, rank: null, record: true, at: added.at } as const;
  }
  // one place per player: the new entry takes the place of the player's older one, at once
  let id: number;
  try {
    id = await store.replace(added, own?.id ?? null);
  } catch (err) {
    // the player's other submission on the level stored its entry meanwhile (the unique index):
    // this one is no longer the player's better run to keep
    if (isUniqueViolation(err)) return { ok: false, reason: 'not-better' } as const;
    throw err;
  }
  // the ranking as it is now (other entries may have arrived since the read): only its stored
  // entries stay, which drops the ones pushed out and those of an older layout; an entry inserted
  // after this read (above the last id read) is left to its own submission
  const read = await store.list(s.level);
  const rows = rankedRows(entry, read);
  const keep = rows.flatMap((r) => (r.id !== undefined ? [r.id] : []));
  await store.prune(s.level, keep, Math.max(id, ...read.map((e) => e.id)));
  const rank = rows.find((r) => r.id === id)?.rank;
  if (rank === undefined) {
    // pushed out by entries written meanwhile
    const cutoff = cutoffOf(rows);
    return { ok: false, reason: 'not-ranked', ...(cutoff !== null ? { cutoff } : {}) } as const;
  }
  // a record only when still first: a better or equal run may have been stored meanwhile
  const record = result.record && rank === 1;
  // an issue once per record: none when a record sent without an id is already as good
  if (record) {
    const seen = await store.anonBest(s.level);
    if (seen === null || added.moves < seen)
      await openIssue(added, result.previous, env, fetchImpl);
  }
  return { ok: true, moves: result.moves, rank, record, at: added.at } as const;
}

/**
 * GET /board?level=<id>: the level's ranking, or the reason it has none (an unknown level, or a
 * level of a chapter without ranking).
 */
async function board(url: URL, store: RecordStore) {
  const id = url.searchParams.get('level');
  const entry = levelOf(id);
  if (!entry || id === null) return { reason: 'unknown-level' } as const;
  if (!entry.ranked) return { reason: 'no-ranking' } as const;
  return { entries: rankingFor(entry, await store.list(id)) };
}

/**
 * GET /health: whether GitHub accepts the Worker's token for the repo's issues, checked by reading
 * one issue (nothing is created). The secret cannot be read back, so this is how its deployed value
 * is checked, and how its expiry shows. The token itself is never given back.
 */
async function health(env: Env, fetchImpl: typeof fetch) {
  if (!env.GITHUB_TOKEN) return { github: 'missing' } as const;
  try {
    const res = await fetchImpl(
      `https://api.github.com/repos/${env.REPO}/issues?per_page=1&state=all`,
      { method: 'GET', headers: githubHeaders(env) },
    );
    if (res.ok) return { github: 'ok' } as const;
    if (res.status === 401) return { github: 'unauthorized' } as const;
    // a fine-grained token without access to the repo gets 404 (the repo looks absent) or 403
    if (res.status === 403 || res.status === 404) return { github: 'forbidden' } as const;
    return { github: 'error', status: res.status } as const;
  } catch {
    return { github: 'error' } as const;
  }
}

/**
 * Whether a POST comes from an allowed origin: the game's pages only (CORS alone would not stop a
 * script calling from elsewhere, nor a request without an origin).
 */
function postAllowed(request: Request, env: Env): boolean {
  const origin = request.headers.get('origin');
  return origin !== null && originAllowed(origin, env.ALLOWED_ORIGINS);
}

/** The ranking identity's POST routes, each handling the body's JSON. */
const RANKING_ROUTES: Record<
  string,
  (input: unknown, store: RecordStore, arcade: ArcadeStore) => Promise<RouteAnswer>
> = {
  '/rename': renameRanking,
  '/forget-ranking': forgetRanking,
  '/adopt-ranking': adoptRanking,
};

/** The router; the tests give it a store and a fetch of their own. */
export async function handle(request: Request, env: Env, deps: Deps = {}): Promise<Response> {
  const cors = corsHeaders(request, env);
  if (request.method === 'OPTIONS')
    return new Response(null, {
      status: 204,
      headers: {
        ...cors,
        'Access-Control-Allow-Methods': 'GET, POST',
        'Access-Control-Allow-Headers': 'content-type, authorization',
      },
    });
  try {
    const store = deps.store ?? new D1Store(env.DB);
    const fetchImpl = deps.fetchImpl ?? ((input, init) => fetch(input, init));
    const url = new URL(request.url);
    const { pathname } = url;
    if (pathname === '/best' && request.method === 'GET')
      return json(await best(store), cors, { 'Cache-Control': 'public, max-age=300' });
    if (pathname === '/board' && request.method === 'GET') {
      const out = await board(url, store);
      if ('entries' in out) return json(out, cors, { 'Cache-Control': 'public, max-age=60' });
      return json({ ok: false, reason: out.reason satisfies Reason }, cors, {}, 404);
    }
    if (pathname === '/health' && request.method === 'GET')
      return json(await health(env, fetchImpl), cors, { 'Cache-Control': 'no-store' });
    if (pathname === '/stats' || pathname === '/stats/forget') {
      const stats = deps.stats ?? new D1StatsStore(env.DB);
      if (request.method === 'POST' && !postAllowed(request, env))
        return json({ ok: false, reason: 'origin' }, cors, {}, 403);
      if (pathname === '/stats' && request.method === 'POST') {
        const out = await postStats(request, stats);
        return json(out, cors, {}, out.ok ? 200 : out.reason === 'busy' ? 503 : 400);
      }
      if (pathname === '/stats/forget' && request.method === 'POST') {
        const out = await forgetStats(request, stats);
        return json(out, cors, {}, out.ok ? 200 : 400);
      }
      if (pathname === '/stats' && request.method === 'GET') {
        if (!env.STATS_KEY) return json({ ok: false, reason: 'unavailable' }, cors, {}, 503);
        if (!keyMatches(request, env.STATS_KEY))
          return json({ ok: false, reason: 'unauthorized' }, cors, {}, 401);
        return json(await getStats(stats), cors, { 'Cache-Control': 'no-store' });
      }
    }
    const arcadeStore = deps.arcade ?? new D1ArcadeStore(env.DB);
    if (pathname === '/arcade/board' && request.method === 'GET')
      return json(await arcadeBoard(arcadeStore), cors, { 'Cache-Control': 'public, max-age=60' });
    if (pathname === '/arcade/submit' && request.method === 'POST') {
      if (!postAllowed(request, env)) return json({ ok: false, reason: 'origin' }, cors, {}, 403);
      const body = await readBody(request, ARCADE_MAX_BODY);
      if (!body) return json({ ok: false, reason: 'bad-request' }, cors, {}, 400);
      const out = await submitArcade(body.input, arcadeStore, Date.now(), env.ARCADE_GRACE === '1');
      return json(out.body, cors, {}, out.status);
    }
    const route = Object.hasOwn(RANKING_ROUTES, pathname) ? RANKING_ROUTES[pathname] : undefined;
    if (request.method === 'POST' && (pathname === '/submit' || route)) {
      if (!postAllowed(request, env)) return json({ ok: false, reason: 'origin' }, cors, {}, 403);
      if (!route) return json(await submit(request, env, store, fetchImpl), cors);
      const body = await readBody(request);
      if (!body) return json({ ok: false, reason: 'bad-request' }, cors, {}, 400);
      const out = await route(body.input, store, arcadeStore);
      return json(out.body, cors, {}, out.status);
    }
    return new Response('Not found', { status: 404, headers: cors });
  } catch (err) {
    // the error only: never the request's headers or the token
    console.error(`${request.method} ${new URL(request.url).pathname} failed:`, err);
    return new Response(JSON.stringify({ ok: false, reason: 'server' satisfies Reason }), {
      status: 500,
      headers: { 'Content-Type': 'application/json', ...cors },
    });
  }
}
