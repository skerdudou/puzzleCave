import { describe, expect, it, vi } from 'vitest';
import { chapters } from './levelsData';
import { handle, type Env } from './router';
import { sqliteD1 } from './sqliteD1';
import { D1StatsStore, type StatsStore } from './statsStore';

// the levels built in memory (no levels.gen.json needed)
vi.mock('./levelsData', async () => {
  const { packEntries } = await import('./testing');
  const { entries, chapters } = packEntries();
  return { levels: entries, chapters };
});

const ORIGIN = 'https://skerdudou.github.io';
const KEY = 'k'.repeat(32);
const env = { ALLOWED_ORIGINS: ORIGIN, REPO: 'a/b', GITHUB_TOKEN: 't', STATS_KEY: KEY } as Env;
const ID = 'AAAAAAAAAAAAAAAAAAAAAA';
const lv = chapters[0]![0]!;

const batch = (over: Record<string, unknown> = {}) => ({
  id: ID,
  device: 'DDDDDDDDDDDDDDDDDDDDDD',
  seq: 1,
  version: '1.1.0',
  launches: 1,
  playMs: 1000,
  levels: [{ level: lv, completed: true, medals: {}, attempts: 1, winAt: 1, bestMoves: 5 }],
  ...over,
});
const post = (body: unknown, origin = ORIGIN, path = '/stats') =>
  new Request(`https://records.example${path}`, {
    method: 'POST',
    headers: { origin, 'content-type': 'text/plain' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
const get = (auth?: string) =>
  new Request('https://records.example/stats', {
    headers: { origin: ORIGIN, ...(auth ? { authorization: auth } : {}) },
  });
const fresh = () => {
  const db = sqliteD1();
  return { db, stats: new D1StatsStore(db) };
};
const players = async (db: ReturnType<typeof sqliteD1>) =>
  (await db.prepare('SELECT launches FROM players').all<{ launches: number }>()).results;

describe('POST /stats', () => {
  it('stores a batch and answers ok', async () => {
    const { db, stats } = fresh();
    const res = await handle(post(batch()), env, { stats });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(await players(db)).toEqual([{ launches: 1 }]);
  });

  it('answers ok to a resent batch without counting it twice', async () => {
    const { db, stats } = fresh();
    await handle(post(batch()), env, { stats });
    const res = await handle(post(batch()), env, { stats });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(await players(db)).toEqual([{ launches: 1 }]);
  });

  it('counts the batches of two devices sharing an id, both numbered 1', async () => {
    const { db, stats } = fresh();
    await handle(post(batch()), env, { stats });
    const res = await handle(post(batch({ device: 'EEEEEEEEEEEEEEEEEEEEEE' })), env, { stats });
    expect(await res.json()).toEqual({ ok: true });
    expect(await players(db)).toEqual([{ launches: 2 }]);
  });

  it('takes a body up to 64 KB (a full send of a large save)', async () => {
    const { db, stats } = fresh();
    // levels the Worker does not know are skipped: they only make the body large
    const filler = Array.from({ length: 500 }, (_, i) => ({
      level: `unknown-level-${i}`.padEnd(60, 'x'),
      completed: false,
      medals: {},
      attempts: 0,
    }));
    const body = JSON.stringify(batch({ levels: [...batch().levels, ...filler] }));
    expect(body.length).toBeGreaterThan(40 * 1024);
    expect(body.length).toBeLessThan(64 * 1024);
    const res = await handle(post(body), env, { stats });
    expect(res.status).toBe(200);
    expect(await players(db)).toEqual([{ launches: 1 }]);
  });

  it('answers 400 to a malformed body and to a body over 64 KB', async () => {
    const { stats } = fresh();
    for (const body of ['not json', JSON.stringify(batch({ seq: 0 })), 'x'.repeat(65 * 1024)]) {
      const res = await handle(post(body), env, { stats });
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ ok: false, reason: 'bad-request' });
    }
  });

  it('answers 503 busy past the budget', async () => {
    const stats: StatsStore = {
      apply: async () => 'busy',
      forget: async () => {},
      purge: async () => {},
      aggregates: async () => {
        throw new Error('unused');
      },
      cachedAggregates: async () => {
        throw new Error('unused');
      },
    };
    const res = await handle(post(batch()), env, { stats });
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ ok: false, reason: 'busy' });
  });

  it('refuses an origin that is not allowed, or none', async () => {
    for (const path of ['/stats', '/stats/forget']) {
      for (const origin of ['https://evil.example', null]) {
        const { db, stats } = fresh();
        const req = new Request(`https://records.example${path}`, {
          method: 'POST',
          headers: origin === null ? {} : { origin },
          body: JSON.stringify(path === '/stats' ? batch() : { id: ID }),
        });
        const res = await handle(req, env, { stats });
        expect(res.status).toBe(403);
        expect(await res.json()).toEqual({ ok: false, reason: 'origin' });
        expect(res.headers.get('access-control-allow-origin')).toBeNull();
        expect(await players(db)).toEqual([]);
      }
    }
  });

  it('forgets a player', async () => {
    const { db, stats } = fresh();
    await handle(post(batch()), env, { stats });
    const res = await handle(post({ id: ID }, ORIGIN, '/stats/forget'), env, { stats });
    expect(await res.json()).toEqual({ ok: true });
    expect(await players(db)).toEqual([]);
    const bad = await handle(post({ id: 'x' }, ORIGIN, '/stats/forget'), env, { stats });
    expect(bad.status).toBe(400);
  });
});

describe('GET /stats', () => {
  it('needs the key', async () => {
    const { stats } = fresh();
    expect((await handle(get(), env, { stats })).status).toBe(401);
    expect((await handle(get('Bearer nope'), env, { stats })).status).toBe(401);
    const ok = await handle(get(`Bearer ${KEY}`), env, { stats });
    expect(ok.status).toBe(200);
    expect(ok.headers.get('cache-control')).toBe('no-store');
    const unset = { ...env, STATS_KEY: undefined } as Env;
    expect((await handle(get(`Bearer ${KEY}`), unset, { stats })).status).toBe(503);
  });

  it('chapters come from the bundled chapters', async () => {
    const { stats } = fresh();
    const res = await handle(get(`Bearer ${KEY}`), env, { stats });
    const out = (await res.json()) as { chapters: { first: string }[] };
    expect(out.chapters[0]!.first).toBe(chapters[0]![0]);
  });
});
