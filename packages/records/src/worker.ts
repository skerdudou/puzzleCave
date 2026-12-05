// The records Worker: GET /best gives the players' records, POST /submit checks a solution, keeps a
// better record in D1 and opens a GitHub issue carrying it.
import type { D1Database } from '@cloudflare/workers-types';
import { issueFor } from './issue';
import { levels } from './levelsData';
import { D1Store, type RecordStore, type StoredRecord } from './store';
import { checkSubmission, isSubmission, type Previous, type Reason } from './submit';

export interface Env {
  DB: D1Database;
  /** the origins allowed to call the Worker, comma-separated (any http://localhost:<port> too) */
  ALLOWED_ORIGINS: string;
  /** owner/name of the repository receiving the issues */
  REPO: string;
  /** a secret: fine-grained token, this repository only, Issues: write */
  GITHUB_TOKEN: string;
}

export interface Deps {
  store?: RecordStore;
  fetchImpl?: typeof fetch;
}

const LOCALHOST = /^http:\/\/localhost:\d+$/;

function corsHeaders(request: Request, env: Env): Record<string, string> {
  const origin = request.headers.get('origin');
  const allowed = env.ALLOWED_ORIGINS.split(',').map((o) => o.trim());
  const ok = origin !== null && (allowed.includes(origin) || LOCALHOST.test(origin));
  return ok ? { 'Access-Control-Allow-Origin': origin, Vary: 'Origin' } : { Vary: 'Origin' };
}

function json(body: unknown, cors: Record<string, string>, extra: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    headers: { 'Content-Type': 'application/json', ...cors, ...extra },
  });
}

/** The players' records of the bundled layouts (a stored row of an older layout is left out). */
async function best(store: RecordStore) {
  const out: Record<string, { moves: number; by: string; at: number; fp: string }> = {};
  for (const r of await store.all())
    if (levels[r.level]?.fp === r.fp)
      out[r.level] = { moves: r.moves, by: r.by, at: r.at, fp: r.fp };
  return out;
}

async function openIssue(
  r: StoredRecord,
  previous: Previous,
  env: Env,
  fetchImpl: typeof fetch,
): Promise<void> {
  const entry = levels[r.level]!;
  const issue = issueFor(r, previous, entry.level.name, entry.lowerBound);
  try {
    const res = await fetchImpl(`https://api.github.com/repos/${env.REPO}/issues`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env.GITHUB_TOKEN}`,
        Accept: 'application/vnd.github+json',
        'User-Agent': 'puzzlecave-records',
        'X-GitHub-Api-Version': '2022-11-28',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(issue),
    });
    if (!res.ok) throw new Error(`GitHub answered ${res.status}: ${await res.text()}`);
  } catch (err) {
    // the record is kept: it matters more than the alert
    console.error(`issue for ${r.level} (${r.moves} moves by ${r.by}) not created:`, err);
  }
}

/** The largest body POST /submit reads (a real one, at most MAX_MOVES letters, is far below). */
export const MAX_BODY = 16 * 1024;

/** The body's JSON, or undefined when it is too large or not JSON. */
async function readBody(request: Request): Promise<{ input: unknown } | undefined> {
  const length = request.headers.get('content-length');
  if (length !== null && !(Number(length) <= MAX_BODY)) return undefined;
  const text = await request.text();
  if (new TextEncoder().encode(text).length > MAX_BODY) return undefined;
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
  // own keys only: "constructor" or "__proto__" is no level
  const entry = s && Object.hasOwn(levels, s.level) ? levels[s.level] : undefined;
  const current = s && entry ? await store.get(s.level) : undefined;
  const result = checkSubmission(input, entry, current);
  if (!result.ok || !s) return result;
  const record: StoredRecord = {
    level: s.level,
    moves: result.moves,
    mode: s.mode,
    by: s.by,
    at: Date.now(),
    solution: s.moves,
    fp: entry!.fp,
  };
  if (!(await store.put(record))) {
    // a better record was stored since it was read: no issue
    const stored = await store.get(s.level);
    return {
      ok: false,
      reason: 'not-better',
      ...(stored !== undefined ? { record: stored.moves } : {}),
    } as const;
  }
  await openIssue(record, result.previous, env, fetchImpl);
  return { ok: true, moves: result.moves } as const;
}

/** The router; the tests give it a store and a fetch of their own. */
export async function handle(request: Request, env: Env, deps: Deps = {}): Promise<Response> {
  const cors = corsHeaders(request, env);
  if (request.method === 'OPTIONS')
    return new Response(null, {
      status: 204,
      headers: {
        ...cors,
        'Access-Control-Allow-Methods': 'GET, POST',
        'Access-Control-Allow-Headers': 'content-type',
      },
    });
  try {
    const store = deps.store ?? new D1Store(env.DB);
    const fetchImpl = deps.fetchImpl ?? ((input, init) => fetch(input, init));
    const { pathname } = new URL(request.url);
    if (pathname === '/best' && request.method === 'GET')
      return json(await best(store), cors, { 'Cache-Control': 'public, max-age=300' });
    if (pathname === '/submit' && request.method === 'POST')
      return json(await submit(request, env, store, fetchImpl), cors);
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

export default {
  fetch: (request: Request, env: Env) => handle(request, env),
};
