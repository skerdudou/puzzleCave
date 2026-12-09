import { createHash } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { initialState, parseMoves, parseSolution, step, type Dir } from '@puzzlecave/core';
import { levels } from './levelsData';
import { sqliteD1 } from './sqliteD1';
import { D1Store, MemoryStore, type NewEntry, type StoredEntry } from './store';
import { packEntries } from './testing';
import { handle, type Env } from './router';
import worker from './worker';

// the levels built in memory (no levels.gen.json needed), pc-04's baseline weakened so that its
// saved solution beats it
vi.mock('./levelsData', async () => {
  const { packEntries } = await import('./testing');
  const { entries, chapters } = packEntries();
  const pc04 = entries['pc-04']!;
  return { levels: { ...entries, 'pc-04': { ...pc04, best: pc04.best! + 10 } }, chapters };
});

const letters = (dirs: readonly Dir[]) => dirs.map((d) => d[0]!.toUpperCase()).join('');
const { solutions } = packEntries();
const saved = letters(parseSolution(solutions['pc-04']!));
const N = saved.length;
const pc04 = levels['pc-04']!;

const ORIGIN = 'https://skerdudou.github.io';
const env = {
  ALLOWED_ORIGINS: ORIGIN,
  REPO: 'skerdudou/puzzleCave',
  GITHUB_TOKEN: 'secret-token',
} as Env;

const post = (path: string, body: unknown, origin: string | null = ORIGIN) =>
  new Request(`https://records.example${path}`, {
    method: 'POST',
    headers: { ...(origin !== null ? { origin } : {}), 'content-type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
const submit = (body: unknown, origin: string | null = ORIGIN) => post('/submit', body, origin);

const get = (path: string) =>
  new Request(`https://records.example${path}`, { headers: { origin: ORIGIN } });

const ID = 'aZ09_-aZ09_-aZ09_-aZ09';
const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');
const run = { level: 'pc-04', mode: 'normal', moves: saved, id: ID, by: 'ABC', fp: pc04.fp };
/** The same run without a ranking id: a non-participant's. */
const { id: _id, by: _by, ...idless } = run;

let nextOwner = 1;

const row = (moves: number, over: Partial<NewEntry> = {}): NewEntry => ({
  level: 'pc-04',
  moves,
  mode: 'normal',
  by: 'XYZ',
  at: 1000,
  solution: 'U',
  fp: pc04.fp,
  owner: `owner-${nextOwner++}`,
  ...over,
});

/** A store holding `rows`, inserted in order. */
async function storeWith(rows: NewEntry[], store = new MemoryStore()) {
  for (const r of rows) await store.insert(r);
  return store;
}

const github = () => vi.fn(async () => new Response('{}', { status: 201 }));

afterEach(() => vi.restoreAllMocks());

describe('GET /best', () => {
  it("gives each bundled level's first, cutoff and count, the baseline included, cacheable", async () => {
    const store = await storeWith([
      row(50, { by: 'ABC' }),
      row(60, { level: 'pc-07', fp: 'deadbeef' }), // an older layout: counts too
      row(70, { level: 'pc-gone', fp: 'cafebabe' }), // a level no longer bundled
    ]);
    const res = await handle(get('/best'), env, { store });
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('public, max-age=300');
    const body = await res.json();
    expect(body['pc-04']).toEqual({
      top: { moves: 50, by: 'ABC' },
      cutoff: null,
      count: 2,
      fp: pc04.fp,
    });
    // an uncredited saved solution: the record reference, but no listed row
    const pc07 = levels['pc-07']!;
    expect(pc07.by).toBeUndefined();
    expect(body['pc-07']).toEqual({
      top: pc07.best! < 60 ? { moves: pc07.best, by: null } : { moves: 60, by: 'XYZ' },
      cutoff: null,
      count: 1,
      fp: pc07.fp,
    });
    expect(body).not.toHaveProperty('pc-gone');
  });

  it("pc-44: PFO+'s 253 first, PFO's archived 263 listed too", async () => {
    const body = await (await handle(get('/best'), env, { store: new MemoryStore() })).json();
    expect(body['pc-44']).toEqual({
      top: { moves: 253, by: 'PFO+' },
      cutoff: null,
      count: 2,
      fp: levels['pc-44']!.fp,
    });
  });

  it('leaves out the levels of a chapter without ranking', async () => {
    expect(levels['pc-01']!.ranked).toBe(false);
    const body = await (await handle(get('/best'), env, { store: new MemoryStore() })).json();
    expect(body).not.toHaveProperty('pc-01');
    expect(body).toHaveProperty('pc-04');
  });

  it("gives the 10th's moves as the cutoff of a full ranking", async () => {
    const store = await storeWith(Array.from({ length: 12 }, (_, i) => row(40 + i)));
    const body = await (await handle(get('/best'), env, { store })).json();
    expect(body['pc-04']).toMatchObject({ top: { moves: 40, by: 'XYZ' }, cutoff: 49, count: 10 });
  });
});

describe('GET /board', () => {
  it("lists a level's ranking, the baseline included, cacheable a minute", async () => {
    const store = await storeWith([
      row(N + 20, { by: '???', at: 5 }),
      row(N, { by: 'ABC', at: 7 }),
    ]);
    const res = await handle(get('/board?level=pc-04'), env, { store });
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('public, max-age=60');
    expect(res.headers.get('access-control-allow-origin')).toBe(ORIGIN);
    expect(await res.json()).toEqual({
      entries: [
        { rank: 1, moves: N, by: 'ABC', at: 7, mode: 'normal' },
        // the date of its `# by` line
        { rank: 2, moves: N + 10, by: 'PFO', at: Date.UTC(2026, 10, 13), mode: 'normal' },
        { rank: 3, moves: N + 20, by: '???', at: 5, mode: 'normal' },
      ],
    });
  });

  it('answers 404 unknown-level to an unknown or missing level', async () => {
    for (const path of ['/board?level=pc-999', '/board?level=__proto__', '/board']) {
      const res = await handle(get(path), env, { store: new MemoryStore() });
      expect(res.status).toBe(404);
      expect(res.headers.get('access-control-allow-origin')).toBe(ORIGIN);
      expect(await res.json()).toEqual({ ok: false, reason: 'unknown-level' });
    }
  });

  it('answers 404 no-ranking to a level of a chapter without ranking', async () => {
    const res = await handle(get('/board?level=pc-01'), env, { store: new MemoryStore() });
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ ok: false, reason: 'no-ranking' });
  });
});

describe('GET /health', () => {
  const answering = (status: number) => vi.fn(async () => new Response('[]', { status }));
  const health = async (fetchImpl: ReturnType<typeof answering>, e: Env = env) => {
    const res = await handle(get('/health'), e, { store: new MemoryStore(), fetchImpl });
    return { res, body: (await res.json()) as { github: string; status?: number } };
  };

  it("reads the repo's issues with the token, creating nothing, and is not cached", async () => {
    const fetchImpl = answering(200);
    const { res, body } = await health(fetchImpl);
    expect(res.status).toBe(200);
    expect(body).toEqual({ github: 'ok' });
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    expect(fetchImpl).toHaveBeenCalledOnce();
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(
      'https://api.github.com/repos/skerdudou/puzzleCave/issues?per_page=1&state=all',
    );
    expect(init.method ?? 'GET').toBe('GET');
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer secret-token');
  });

  it('says unauthorized when GitHub refuses the token (wrong or expired)', async () => {
    expect((await health(answering(401))).body).toEqual({ github: 'unauthorized' });
  });

  it("says forbidden when the token has no access to the repo's issues", async () => {
    expect((await health(answering(403))).body).toEqual({ github: 'forbidden' });
    expect((await health(answering(404))).body).toEqual({ github: 'forbidden' });
  });

  it('gives the status of any other answer, and an error when GitHub cannot be reached', async () => {
    expect((await health(answering(500))).body).toEqual({ github: 'error', status: 500 });
    const failing = vi.fn(async () => {
      throw new Error('offline');
    });
    expect((await health(failing as never)).body).toEqual({ github: 'error' });
  });

  it('says missing without calling GitHub when there is no token', async () => {
    const fetchImpl = answering(200);
    const { body } = await health(fetchImpl, { ...env, GITHUB_TOKEN: '' });
    expect(body).toEqual({ github: 'missing' });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('never gives the token back', async () => {
    for (const status of [200, 401, 403, 500]) {
      const res = await handle(get('/health'), env, {
        store: new MemoryStore(),
        fetchImpl: answering(status),
      });
      expect(await res.text()).not.toContain('secret-token');
    }
  });
});

describe('POST /submit', () => {
  it("answers the stored entry's at", async () => {
    const store = new MemoryStore();
    const res = await handle(submit(run), env, { store, fetchImpl: github() });
    const body = (await res.json()) as { at: number };
    const rows = await store.list('pc-04');
    expect(rows).toHaveLength(1);
    expect(body.at).toBe(rows[0]!.at);
  });

  it('stores a new record and opens one issue', async () => {
    const store = new MemoryStore();
    const fetchImpl = github();
    const res = await handle(submit(run), env, { store, fetchImpl });
    expect(await res.json()).toEqual({
      ok: true,
      moves: N,
      rank: 1,
      record: true,
      at: expect.any(Number),
    });

    expect(await store.list('pc-04')).toEqual([
      expect.objectContaining({
        level: 'pc-04',
        moves: N,
        mode: 'normal',
        by: 'ABC',
        solution: saved,
        fp: pc04.fp,
        owner: sha256(ID),
      }),
    ]);

    expect(fetchImpl).toHaveBeenCalledOnce();
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.github.com/repos/skerdudou/puzzleCave/issues');
    expect(init.method).toBe('POST');
    expect(init.headers).toEqual({
      Authorization: 'Bearer secret-token',
      Accept: 'application/vnd.github+json',
      'User-Agent': 'puzzlecave-records',
      'X-GitHub-Api-Version': '2022-11-28',
      'Content-Type': 'application/json',
    });
    const issue = JSON.parse(init.body as string);
    expect(issue.title).toBe(`pc-04: ${N} moves by ABC (record was ${N + 10})`);
    expect(issue.body).toContain(`Previous record: ${N + 10} by PFO`);
    expect(issue.labels).toEqual(['record']);
  });

  it('stores the moves without the refused ones; the issue gives them too', async () => {
    // a move into a wall at the start: refused (the counter does not move)
    const start = initialState(pc04.level, 'normal');
    const refused = (['up', 'down', 'left', 'right'] as const).find(
      (d) => step(start, d).state.moves === 0,
    )!;
    expect(refused).toBeDefined();
    const store = new MemoryStore();
    const fetchImpl = github();
    const padded = `${letters([refused, refused])}${saved}`;
    const res = await handle(submit({ ...run, moves: padded }), env, { store, fetchImpl });
    expect(await res.json()).toMatchObject({ ok: true, moves: N, rank: 1, record: true });
    expect((await store.list('pc-04'))[0]!.solution).toBe(saved);
    const [, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    const body = JSON.parse(init.body as string).body as string;
    // the issue's .sol holds exactly the stored moves, the refused ones left out
    const sol = /```\n([\s\S]*?)\n```/.exec(body)![1]!;
    expect(letters(parseSolution(sol))).toBe(saved);
  });

  it('enters the ranking at rank 4 without opening an issue', async () => {
    const store = await storeWith([row(N - 3), row(N - 2), row(N - 1)]);
    const fetchImpl = github();
    const res = await handle(submit(run), env, { store, fetchImpl });
    expect(await res.json()).toEqual({
      ok: true,
      moves: N,
      rank: 4,
      record: false,
      at: expect.any(Number),
    });
    expect(await store.list('pc-04')).toHaveLength(4);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('accepts an anonymous run, signed ???', async () => {
    const store = new MemoryStore();
    const res = await handle(submit({ ...run, by: '???' }), env, { store, fetchImpl: github() });
    expect(await res.json()).toEqual({
      ok: true,
      moves: N,
      rank: 1,
      record: true,
      at: expect.any(Number),
    });
    expect((await store.list('pc-04'))[0]?.by).toBe('???');
  });

  it('refuses a malformed signature', async () => {
    const res = await handle(submit({ ...run, by: 'A1C' }), env, { store: new MemoryStore() });
    expect(await res.json()).toEqual({ ok: false, reason: 'bad-trigram' });
  });

  it('refuses a run that does not enter a full ranking, storing nothing', async () => {
    const store = await storeWith(Array.from({ length: 10 }, (_, i) => row(N - 10 + i)));
    const fetchImpl = github();
    const res = await handle(submit(run), env, { store, fetchImpl });
    expect(await res.json()).toEqual({ ok: false, reason: 'not-ranked', cutoff: N - 1 });
    expect(await store.list('pc-04')).toHaveLength(10);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('a tie with the first enters second, no record', async () => {
    const store = await storeWith([row(N, { by: 'XYZ' })]);
    const fetchImpl = github();
    const res = await handle(submit(run), env, { store, fetchImpl });
    expect(await res.json()).toEqual({
      ok: true,
      moves: N,
      rank: 2,
      record: false,
      at: expect.any(Number),
    });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('prunes to 10 entries, whatever their layout: the ones pushed out go', async () => {
    const store = await storeWith([
      ...Array.from({ length: 8 }, (_, i) => row(N - 8 + i)),
      row(N + 1),
      row(N + 2, { by: 'OUT' }),
      row(1, { fp: 'deadbeef', by: 'OLD' }),
      row(1, { level: 'pc-07', fp: levels['pc-07']!.fp, by: 'KEP' }),
    ]);
    const res = await handle(submit(run), env, { store, fetchImpl: github() });
    expect(await res.json()).toEqual({
      ok: true,
      moves: N,
      rank: 10,
      record: false,
      at: expect.any(Number),
    });
    const left = await store.list('pc-04');
    expect(left).toHaveLength(10);
    expect(left.map((e) => e.by)).not.toContain('OUT');
    expect(left.map((e) => e.by)).toContain('OLD');
    expect(await store.list('pc-07')).toHaveLength(1);
  });

  it('keeps the entry and answers ok when GitHub fails', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    for (const fetchImpl of [
      vi.fn(async () => new Response('nope', { status: 500 })),
      vi.fn(async () => {
        throw new Error('network down');
      }),
    ]) {
      const store = new MemoryStore();
      const res = await handle(submit(run), env, { store, fetchImpl });
      expect(await res.json()).toEqual({
        ok: true,
        moves: N,
        rank: 1,
        record: true,
        at: expect.any(Number),
      });
      expect((await store.list('pc-04'))[0]?.moves).toBe(N);
      expect(fetchImpl).toHaveBeenCalledOnce();
    }
    expect(error).toHaveBeenCalledTimes(2);
  });

  it('answers bad-request to a body that is not JSON', async () => {
    const res = await handle(submit('{oops'), env, {
      store: new MemoryStore(),
      fetchImpl: github(),
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: false, reason: 'bad-request' });
  });

  it('knows no level named after an Object property', async () => {
    for (const level of ['constructor', '__proto__', 'toString']) {
      const res = await handle(submit({ ...run, level }), env, { store: new MemoryStore() });
      expect(await res.json()).toEqual({ ok: false, reason: 'unknown-level' });
    }
  });
});

describe('POST /submit with a ranking id: one place per player', () => {
  it('with id: enters and stores owner = sha256(id), never the id', async () => {
    const store = new MemoryStore();
    const res = await handle(submit(run), env, { store, fetchImpl: github() });
    expect(await res.json()).toMatchObject({ ok: true, rank: 1 });
    const rows = await store.list('pc-04');
    expect(rows).toEqual([expect.objectContaining({ owner: sha256(ID), by: 'ABC' })]);
    expect(JSON.stringify(rows)).not.toContain(ID);
  });

  it('same owner, equal or worse: not-better, the entry unchanged', async () => {
    for (const moves of [N, N - 1]) {
      const store = await storeWith([row(moves, { owner: sha256(ID), by: 'OLD' })]);
      const before = await store.list('pc-04');
      const fetchImpl = github();
      const res = await handle(submit(run), env, { store, fetchImpl });
      expect(await res.json()).toEqual({ ok: false, reason: 'not-better' });
      expect(await store.list('pc-04')).toEqual(before);
      expect(fetchImpl).not.toHaveBeenCalled();
    }
  });

  it('same owner, better: replaces, one row for the owner', async () => {
    const store = await storeWith([
      row(N + 5, { owner: sha256(ID), by: 'OLD' }),
      row(N + 3, { by: 'XYZ' }),
    ]);
    const res = await handle(submit(run), env, { store, fetchImpl: github() });
    expect(await res.json()).toMatchObject({ ok: true, moves: N, rank: 1, record: true });
    const mine = (await store.list('pc-04')).filter((e) => e.owner === sha256(ID));
    expect(mine).toEqual([expect.objectContaining({ moves: N, by: 'ABC' })]);
    expect((await store.list('pc-04')).map((e) => e.by).sort()).toEqual(['ABC', 'XYZ']);
  });

  it('same owner, an entry of an older layout: kept when better, like any other', async () => {
    const store = await storeWith([row(1, { owner: sha256(ID), fp: 'deadbeef' })]);
    const res = await handle(submit(run), env, { store, fetchImpl: github() });
    expect(await res.json()).toMatchObject({ ok: false, reason: 'not-better' });
    expect(await store.list('pc-04')).toEqual([
      expect.objectContaining({ moves: 1, fp: 'deadbeef' }),
    ]);
  });

  it('refuses an id without a signature', async () => {
    const { by: _b, ...unsigned } = run;
    const res = await handle(submit(unsigned), env, { store: new MemoryStore() });
    expect(await res.json()).toEqual({ ok: false, reason: 'bad-request' });
  });

  it('board and best never contain the owner', async () => {
    const store = new MemoryStore();
    await handle(submit(run), env, { store, fetchImpl: github() });
    for (const path of ['/board?level=pc-04', '/best']) {
      const text = await (await handle(get(path), env, { store })).text();
      expect(text).not.toContain(sha256(ID));
      expect(text).not.toContain('owner');
      expect(text).not.toContain(ID);
    }
  });
});

describe('POST /submit without a ranking id: records only', () => {
  it('a record: ok, rank null, an issue without a signature, nothing stored', async () => {
    const store = new MemoryStore();
    const fetchImpl = github();
    const res = await handle(submit(idless), env, { store, fetchImpl });
    expect(await res.json()).toEqual({
      ok: true,
      moves: N,
      rank: null,
      record: true,
      at: expect.any(Number),
    });
    expect(await store.all()).toEqual([]);
    expect(fetchImpl).toHaveBeenCalledOnce();
    const issue = JSON.parse(
      (fetchImpl.mock.calls[0] as unknown as [string, RequestInit])[1].body as string,
    );
    expect(issue.title).toBe(`pc-04: ${N} moves, anonymous (record was ${N + 10})`);
    expect(issue.body).not.toContain('# by');
  });

  it('not a record: not-ranked, nothing stored, no issue', async () => {
    const store = await storeWith([row(N - 1)]);
    const fetchImpl = github();
    const res = await handle(submit(idless), env, { store, fetchImpl });
    expect(await res.json()).toEqual({ ok: false, reason: 'not-ranked' });
    expect(await store.list('pc-04')).toHaveLength(1);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("v1.1.1's shape (by, no id): treated as without id", async () => {
    for (const by of ['ABC', '???']) {
      const store = new MemoryStore();
      const fetchImpl = github();
      const res = await handle(submit({ ...idless, by }), env, { store, fetchImpl });
      expect(await res.json()).toMatchObject({ ok: true, rank: null, record: true });
      expect(await store.all()).toEqual([]);
      const issue = JSON.parse(
        (fetchImpl.mock.calls[0] as unknown as [string, RequestInit])[1].body as string,
      );
      expect(issue.title).toContain('anonymous');
    }
    // not a record: refused as without id, not entered
    const store = await storeWith([row(N - 1)]);
    const res = await handle(submit({ ...idless, by: 'ABC' }), env, { store, fetchImpl: github() });
    expect(await res.json()).toEqual({ ok: false, reason: 'not-ranked' });
  });

  it('the same id-less record twice: the second is not-ranked, no second issue (anon_records)', async () => {
    const store = new MemoryStore();
    const fetchImpl = github();
    await handle(submit(idless), env, { store, fetchImpl });
    const res = await handle(submit(idless), env, { store, fetchImpl });
    expect(await res.json()).toEqual({ ok: false, reason: 'not-ranked' });
    expect(fetchImpl).toHaveBeenCalledOnce();
    expect(await store.anonBest('pc-04')).toBe(N);
  });

  it('an id-less run equal to or worse than the best id-less one: not-ranked, no issue', async () => {
    for (const seen of [N, N - 1]) {
      const store = new MemoryStore();
      await store.setAnonBest('pc-04', seen, 1);
      const fetchImpl = github();
      const res = await handle(submit(idless), env, { store, fetchImpl });
      expect(await res.json()).toEqual({ ok: false, reason: 'not-ranked' });
      expect(fetchImpl).not.toHaveBeenCalled();
      expect(await store.anonBest('pc-04')).toBe(seen);
    }
  });
});

describe('issues once per record', () => {
  const issueOf = (fetchImpl: ReturnType<typeof github>) =>
    JSON.parse((fetchImpl.mock.calls[0] as unknown as [string, RequestInit])[1].body as string);

  it("a participant's record no better than an id-less one: record, but no second issue", async () => {
    for (const seen of [N, N - 1]) {
      const store = new MemoryStore();
      await store.setAnonBest('pc-04', seen, 1);
      const fetchImpl = github();
      const res = await handle(submit(run), env, { store, fetchImpl });
      expect(await res.json()).toMatchObject({ ok: true, rank: 1, record: true });
      expect(fetchImpl).not.toHaveBeenCalled();
    }
  });

  it("a participant's record below the id-less one opens its issue", async () => {
    const store = new MemoryStore();
    await store.setAnonBest('pc-04', N + 1, 1);
    const fetchImpl = github();
    await handle(submit(run), env, { store, fetchImpl });
    expect(fetchImpl).toHaveBeenCalledOnce();
  });

  it('an id-less record whose issue fails: a server error, nothing kept, a resend tries again', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const store = new MemoryStore();
    const failing = vi.fn(async () => new Response('nope', { status: 500 }));
    const res = await handle(submit(idless), env, { store, fetchImpl: failing });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: false, reason: 'server' });
    expect(await store.all()).toEqual([]);
    expect(await store.anonBest('pc-04')).toBeNull();
    const fetchImpl = github();
    await handle(submit(idless), env, { store, fetchImpl });
    expect(fetchImpl).toHaveBeenCalledOnce();
    expect(await store.anonBest('pc-04')).toBe(N);
  });

  it("an id-less record's issue gives the better of the ranking's and the id-less record", async () => {
    const store = new MemoryStore();
    await store.setAnonBest('pc-04', N + 5, 1);
    const fetchImpl = github();
    await handle(submit(idless), env, { store, fetchImpl });
    const issue = issueOf(fetchImpl);
    expect(issue.title).toBe(`pc-04: ${N} moves, anonymous (record was ${N + 5})`);
    expect(issue.body).toContain(`Previous record: ${N + 5}\n`);
    // the ranking's record when it is the better one
    const other = new MemoryStore();
    await other.setAnonBest('pc-04', N + 20, 1);
    const again = github();
    await handle(submit(idless), env, { store: other, fetchImpl: again });
    expect(issueOf(again).title).toBe(`pc-04: ${N} moves, anonymous (record was ${N + 10})`);
  });
});

describe("the player's other submission stored meanwhile", () => {
  // the player's entry was not there when read, but is when written: the unique index refuses it
  class Unseen extends MemoryStore {
    override async ownEntry() {
      return null;
    }
  }

  it('answers not-better, not a server error, the entry unchanged', async () => {
    for (const store of [
      await storeWith([row(N + 5, { owner: sha256(ID), by: 'OLD' })], new Unseen()),
      await (async () => {
        const d1 = new (class extends D1Store {
          override async ownEntry() {
            return null;
          }
        })(sqliteD1());
        await d1.insert(row(N + 5, { owner: sha256(ID), by: 'OLD' }));
        return d1;
      })(),
    ]) {
      const fetchImpl = github();
      const res = await handle(submit(run), env, { store, fetchImpl });
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ ok: false, reason: 'not-better' });
      expect((await store.list('pc-04')).map((e) => e.by)).toEqual(['OLD']);
      expect(fetchImpl).not.toHaveBeenCalled();
    }
  });
});

describe('the origin of the POSTs', () => {
  const bodies: [string, unknown][] = [
    ['/submit', run],
    ['/rename', { id: ID, by: 'DEF' }],
    ['/forget-ranking', { id: ID }],
    ['/adopt-ranking', { from: ID, to: 'B'.repeat(22) }],
  ];

  it('answers 403 origin without an allowed origin, changing nothing', async () => {
    for (const [path, body] of bodies)
      for (const origin of [null, 'https://evil.example']) {
        const store = await storeWith([row(N + 5, { owner: sha256(ID) })]);
        const before = await store.all();
        const fetchImpl = github();
        const res = await handle(post(path, body, origin), env, { store, fetchImpl });
        expect(res.status).toBe(403);
        expect(await res.json()).toEqual({ ok: false, reason: 'origin' });
        expect(await store.all()).toEqual(before);
        expect(fetchImpl).not.toHaveBeenCalled();
      }
  });
});

describe('size caps', () => {
  // a valid run padded past 16 KB: only the size makes it a bad request
  const padded = { ...run, pad: 'x'.repeat(17 * 1024) };

  it('refuses a body over 16 KB, read without a content-length header', async () => {
    const req = submit(padded);
    expect(req.headers.get('content-length')).toBeNull();
    const fetchImpl = github();
    const store = new MemoryStore();
    const res = await handle(req, env, { store, fetchImpl });
    expect(await res.json()).toEqual({ ok: false, reason: 'bad-request' });
    expect(await store.list('pc-04')).toEqual([]);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('refuses a content-length over 16 KB without reading the body', async () => {
    const req = new Request('https://records.example/submit', {
      method: 'POST',
      headers: { origin: ORIGIN, 'content-length': String(16 * 1024 + 1) },
      body: JSON.stringify(run),
    });
    const text = vi.spyOn(req, 'text');
    const json = vi.spyOn(req, 'json');
    const res = await handle(req, env, { store: new MemoryStore(), fetchImpl: github() });
    expect(await res.json()).toEqual({ ok: false, reason: 'bad-request' });
    expect(text).not.toHaveBeenCalled();
    expect(json).not.toHaveBeenCalled();
  });

  it('accepts a body just under the cap', async () => {
    const res = await handle(submit({ ...run, pad: 'x'.repeat(15 * 1024) }), env, {
      store: new MemoryStore(),
      fetchImpl: github(),
    });
    expect(await res.json()).toMatchObject({ ok: true, moves: N });
  });
});

describe('entries written meanwhile', () => {
  // other submissions were stored between this one's read and its write
  class Racing extends MemoryStore {
    private first = true;
    override async list(level: string) {
      if (this.first) {
        this.first = false;
        return [];
      }
      return super.list(level);
    }
  }

  it('answers not-ranked, keeps nothing and opens no issue when pushed out of the ranking', async () => {
    const store = await storeWith(
      Array.from({ length: 10 }, (_, i) => row(10 + i)),
      new Racing(),
    );
    const fetchImpl = github();
    const res = await handle(submit(run), env, { store, fetchImpl });
    expect(await res.json()).toEqual({ ok: false, reason: 'not-ranked', cutoff: 19 });
    const left = await store.list('pc-04');
    expect(left).toHaveLength(10);
    expect(left.map((e) => e.moves)).not.toContain(N);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('does not prune an entry inserted after its ranking was read', async () => {
    // another submission's insert lands between this one's list and its prune
    class Interleaved extends MemoryStore {
      private reads = 0;
      override async list(level: string) {
        const out = await super.list(level);
        if (++this.reads === 2) await super.insert(row(N + 30, { by: 'NEW' }));
        return out;
      }
    }
    const store = await storeWith(
      Array.from({ length: 9 }, (_, i) => row(10 + i)),
      new Interleaved(),
    );
    const res = await handle(submit(run), env, { store, fetchImpl: github() });
    expect(await res.json()).toEqual({
      ok: true,
      moves: N,
      rank: 10,
      record: false,
      at: expect.any(Number),
    });
    // the other submission prunes its own entry when it reads the ranking
    expect((await store.list('pc-04')).map((e) => e.by)).toContain('NEW');
  });

  it('opens no issue when a better first arrived meanwhile', async () => {
    const store = await storeWith([row(10)], new Racing());
    const fetchImpl = github();
    const res = await handle(submit(run), env, { store, fetchImpl });
    expect(await res.json()).toEqual({
      ok: true,
      moves: N,
      rank: 2,
      record: false,
      at: expect.any(Number),
    });
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe('an unexpected error', () => {
  class Broken extends MemoryStore {
    override async list(): Promise<StoredEntry[]> {
      throw new Error('D1 down');
    }
    override async all(): Promise<StoredEntry[]> {
      throw new Error('D1 down');
    }
  }

  it('answers 500 with CORS and reason server, logged without the token', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    for (const req of [submit(run), get('/best'), get('/board?level=pc-04')]) {
      const res = await handle(req, env, { store: new Broken(), fetchImpl: github() });
      expect(res.status).toBe(500);
      expect(res.headers.get('access-control-allow-origin')).toBe(ORIGIN);
      expect(await res.json()).toEqual({ ok: false, reason: 'server' });
    }
    expect(error).toHaveBeenCalledTimes(3);
    expect(JSON.stringify(error.mock.calls.map((c) => c.map(String)))).not.toContain(
      'secret-token',
    );
  });
});

describe('CORS', () => {
  const best = (origin: string) =>
    handle(new Request('https://records.example/best', { headers: { origin } }), env, {
      store: new MemoryStore(),
    });

  it('echoes an allowed origin; localhost only when ALLOWED_ORIGINS lists it', async () => {
    expect((await best(ORIGIN)).headers.get('access-control-allow-origin')).toBe(ORIGIN);
    // the production settings: no localhost
    expect((await best('http://localhost:5173')).headers.get('access-control-allow-origin')).toBe(
      null,
    );
    const dev = { ...env, ALLOWED_ORIGINS: `${ORIGIN}, http://localhost:*` } as Env;
    const from = async (origin: string) =>
      (
        await handle(new Request('https://records.example/best', { headers: { origin } }), dev, {
          store: new MemoryStore(),
        })
      ).headers.get('access-control-allow-origin');
    // `:*`: any port of that origin, and nothing else
    expect(await from('http://localhost:5173')).toBe('http://localhost:5173');
    expect(await from('http://localhost:5233')).toBe('http://localhost:5233');
    expect(await from('http://localhost')).toBeNull();
    expect(await from('https://localhost:5173')).toBeNull();
    expect(await from('http://localhost:5173.evil.example')).toBeNull();
    expect(await from(ORIGIN)).toBe(ORIGIN);
  });

  it('leaves the header out for another origin', async () => {
    for (const origin of [
      'https://evil.example',
      'http://localhost.evil.example',
      'https://localhost:5173',
    ])
      expect((await best(origin)).headers.get('access-control-allow-origin')).toBeNull();
  });

  it('preflight allows the authorization header and answers 204', async () => {
    const res = await handle(
      new Request('https://records.example/submit', {
        method: 'OPTIONS',
        headers: { origin: ORIGIN },
      }),
      env,
      { store: new MemoryStore() },
    );
    expect(res.status).toBe(204);
    expect(res.headers.get('access-control-allow-origin')).toBe(ORIGIN);
    expect(res.headers.get('access-control-allow-methods')).toBe('GET, POST');
    expect(res.headers.get('access-control-allow-headers')).toBe('content-type, authorization');
  });
});

describe('the default export', () => {
  it('routes through handle; an unknown path is a 404', async () => {
    const res = await worker.fetch(new Request('https://records.example/nope'), env);
    expect(res.status).toBe(404);
  });
});
