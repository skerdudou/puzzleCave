import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseSolution, type Dir } from '@puzzlecave/core';
import { levels } from './levelsData';
import { MemoryStore, type StoredRecord } from './store';
import { packEntries } from './testing';
import worker, { handle, type Env } from './worker';

// the levels built in memory (no levels.gen.json needed), pc-04's baseline weakened so that its
// saved solution beats it
vi.mock('./levelsData', async () => {
  const { packEntries } = await import('./testing');
  const { entries } = packEntries();
  const pc04 = entries['pc-04']!;
  return { levels: { ...entries, 'pc-04': { ...pc04, best: pc04.best! + 10 } } };
});

const letters = (dirs: readonly Dir[]) => dirs.map((d) => d[0]!.toUpperCase()).join('');
const { solutions } = packEntries();
const saved = letters(parseSolution(solutions['pc-04']!));
const pc04 = levels['pc-04']!;

const ORIGIN = 'https://skerdudou.github.io';
const env = {
  ALLOWED_ORIGINS: ORIGIN,
  REPO: 'skerdudou/puzzleCave',
  GITHUB_TOKEN: 'secret-token',
} as Env;

const submit = (body: unknown, origin = ORIGIN) =>
  new Request('https://records.example/submit', {
    method: 'POST',
    headers: { origin, 'content-type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });

const run = { level: 'pc-04', mode: 'normal', moves: saved, by: 'ABC', fp: pc04.fp };

const github = () => vi.fn(async () => new Response('{}', { status: 201 }));

afterEach(() => vi.restoreAllMocks());

describe('GET /best', () => {
  it('gives the stored records of the bundled layouts only, cacheable', async () => {
    const store = new MemoryStore();
    const row = (level: string, fp: string, moves: number): StoredRecord => ({
      level,
      moves,
      mode: 'normal',
      by: 'ABC',
      at: 1000,
      solution: 'U',
      fp,
    });
    await store.put(row('pc-04', pc04.fp, 50));
    await store.put(row('pc-07', 'deadbeef', 60)); // an older layout
    await store.put(row('pc-gone', 'cafebabe', 70)); // a level no longer bundled
    const res = await handle(
      new Request('https://records.example/best', { headers: { origin: ORIGIN } }),
      env,
      { store },
    );
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('public, max-age=300');
    expect(await res.json()).toEqual({ 'pc-04': { moves: 50, by: 'ABC', at: 1000, fp: pc04.fp } });
  });
});

describe('POST /submit', () => {
  it('stores a better record and opens one issue', async () => {
    const store = new MemoryStore();
    const fetchImpl = github();
    const res = await handle(submit(run), env, { store, fetchImpl });
    expect(await res.json()).toEqual({ ok: true, moves: saved.length });

    const rec = await store.get('pc-04');
    expect(rec).toMatchObject({
      level: 'pc-04',
      moves: saved.length,
      mode: 'normal',
      by: 'ABC',
      solution: saved,
      fp: pc04.fp,
    });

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
    expect(issue.title).toBe(
      `pc-04: ${saved.length} moves by ABC (record was ${saved.length + 10})`,
    );
    expect(issue.labels).toEqual(['record']);
  });

  it('keeps the record and answers ok when GitHub fails', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    for (const fetchImpl of [
      vi.fn(async () => new Response('nope', { status: 500 })),
      vi.fn(async () => {
        throw new Error('network down');
      }),
    ]) {
      const store = new MemoryStore();
      const res = await handle(submit(run), env, { store, fetchImpl });
      expect(await res.json()).toEqual({ ok: true, moves: saved.length });
      expect((await store.get('pc-04'))?.moves).toBe(saved.length);
      expect(fetchImpl).toHaveBeenCalledOnce();
    }
    expect(error).toHaveBeenCalledTimes(2);
  });

  it('refuses a run that does not beat the record, without storing or opening an issue', async () => {
    const store = new MemoryStore();
    const fetchImpl = github();
    await handle(submit(run), env, { store, fetchImpl });
    const again = await handle(submit({ ...run, by: 'XYZ' }), env, { store, fetchImpl });
    expect(await again.json()).toEqual({ ok: false, reason: 'not-better', record: saved.length });
    expect((await store.get('pc-04'))?.by).toBe('ABC');
    expect(fetchImpl).toHaveBeenCalledOnce();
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

describe('CORS', () => {
  const best = (origin: string) =>
    handle(new Request('https://records.example/best', { headers: { origin } }), env, {
      store: new MemoryStore(),
    });

  it('echoes an allowed origin, and any localhost port', async () => {
    expect((await best(ORIGIN)).headers.get('access-control-allow-origin')).toBe(ORIGIN);
    expect((await best('http://localhost:5173')).headers.get('access-control-allow-origin')).toBe(
      'http://localhost:5173',
    );
  });

  it('leaves the header out for another origin', async () => {
    for (const origin of [
      'https://evil.example',
      'http://localhost.evil.example',
      'https://localhost:5173',
    ])
      expect((await best(origin)).headers.get('access-control-allow-origin')).toBeNull();
  });

  it('answers a preflight with 204', async () => {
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
    expect(res.headers.get('access-control-allow-headers')).toBe('content-type');
  });
});

describe('the default export', () => {
  it('routes through handle; an unknown path is a 404', async () => {
    const res = await worker.fetch(new Request('https://records.example/nope'), env);
    expect(res.status).toBe(404);
  });
});
