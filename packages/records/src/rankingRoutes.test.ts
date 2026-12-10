import { describe, expect, it, vi } from 'vitest';
import { MemoryArcadeStore } from './arcadeStore';
import { levels } from './levelsData';
import { ownerOf } from './owner';
import { handle, type Env } from './router';
import { sqliteD1 } from './sqliteD1';
import { D1Store, type NewEntry } from './store';

// the levels built in memory (no levels.gen.json needed)
vi.mock('./levelsData', async () => {
  const { packEntries } = await import('./testing');
  const { entries, chapters } = packEntries();
  return { levels: entries, chapters };
});

const ORIGIN = 'https://skerdudou.github.io';
const env = { ALLOWED_ORIGINS: ORIGIN, REPO: 'a/b', GITHUB_TOKEN: 't' } as Env;
const ME = 'aZ09_-aZ09_-aZ09_-aZ09';
const OTHER = 'B'.repeat(22);

const post = (path: string, body: unknown) =>
  new Request(`https://records.example${path}`, {
    method: 'POST',
    headers: { origin: ORIGIN, 'content-type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });

const row = (level: string, moves: number, owner: string, over: Partial<NewEntry> = {}) => ({
  level,
  moves,
  mode: 'normal' as const,
  by: 'ABC',
  at: 1000,
  solution: 'U',
  fp: levels[level]!.fp,
  owner,
  ...over,
});

/** A D1 store over a fresh SQLite, holding `rows`. */
async function storeWith(rows: NewEntry[]) {
  const store = new D1Store(sqliteD1());
  for (const r of rows) await store.insert(r);
  return store;
}

const call = async (store: D1Store, path: string, body: unknown) => {
  const res = await handle(post(path, body), env, { store, arcade: new MemoryArcadeStore() });
  return { status: res.status, body: await res.json() };
};

describe('POST /rename', () => {
  it('renames every entry of the player, answers the count; the board shows the new signature', async () => {
    const me = await ownerOf(ME);
    const store = await storeWith([
      row('pc-04', 300, me),
      row('pc-07', 300, me),
      row('pc-04', 310, await ownerOf(OTHER), { by: 'XYZ' }),
    ]);
    expect(await call(store, '/rename', { id: ME, by: 'DEF' })).toEqual({
      status: 200,
      body: { ok: true, count: 2 },
    });
    const board = await (
      await handle(
        new Request('https://records.example/board?level=pc-04', { headers: { origin: ORIGIN } }),
        env,
        { store },
      )
    ).json();
    const bys = (board as { entries: { by: string; moves: number }[] }).entries.map((e) => [
      e.by,
      e.moves,
    ]);
    expect(bys).toContainEqual(['DEF', 300]);
    expect(bys).toContainEqual(['XYZ', 310]);
    expect(bys).not.toContainEqual(['ABC', 300]);
    // anonymous again
    expect((await call(store, '/rename', { id: ME, by: '???' })).body).toEqual({
      ok: true,
      count: 2,
    });
  });

  it('answers count 0 for a player without entries', async () => {
    const store = await storeWith([]);
    expect((await call(store, '/rename', { id: ME, by: 'DEF' })).body).toEqual({
      ok: true,
      count: 0,
    });
  });

  it('refuses a bad shape (400 bad-request) and a blocked or malformed signature', async () => {
    const store = await storeWith([row('pc-04', 300, await ownerOf(ME))]);
    for (const body of [
      '{oops',
      null,
      { id: ME },
      { by: 'DEF' },
      { id: 'short', by: 'DEF' },
      { id: ME, by: 7 },
    ])
      expect(await call(store, '/rename', body)).toEqual({
        status: 400,
        body: { ok: false, reason: 'bad-request' },
      });
    for (const by of ['FDP', 'A1C', 'abc'])
      expect(await call(store, '/rename', { id: ME, by })).toEqual({
        status: 400,
        body: { ok: false, reason: 'bad-trigram' },
      });
    expect((await store.all())[0]!.by).toBe('ABC');
  });
});

describe('POST /forget-ranking', () => {
  it("deletes the player's entries, and only those", async () => {
    const store = await storeWith([
      row('pc-04', 300, await ownerOf(ME)),
      row('pc-07', 300, await ownerOf(ME)),
      row('pc-04', 310, await ownerOf(OTHER)),
    ]);
    expect(await call(store, '/forget-ranking', { id: ME })).toEqual({
      status: 200,
      body: { ok: true },
    });
    expect((await store.all()).map((e) => e.moves)).toEqual([310]);
    // again: nothing left, still ok
    expect((await call(store, '/forget-ranking', { id: ME })).body).toEqual({ ok: true });
  });

  it('refuses a bad shape', async () => {
    const store = await storeWith([]);
    for (const body of ['{oops', {}, { id: 'short' }, { id: 7 }])
      expect(await call(store, '/forget-ranking', body)).toEqual({
        status: 400,
        body: { ok: false, reason: 'bad-request' },
      });
  });
});

describe('POST /adopt-ranking', () => {
  it('keeps per level the better of the two and moves the rest to the new id', async () => {
    const from = await ownerOf(OTHER);
    const to = await ownerOf(ME);
    const store = await storeWith([
      row('pc-04', 300, from, { by: 'FRM' }),
      row('pc-04', 310, to, { by: 'TOO' }),
      row('pc-07', 320, from, { by: 'FRM' }),
      row('pc-07', 305, to, { by: 'TOO' }),
      row('pc-08', 400, from, { by: 'FRM' }),
    ]);
    expect(await call(store, '/adopt-ranking', { from: OTHER, to: ME })).toEqual({
      status: 200,
      body: { ok: true },
    });
    const all = (await store.all()).map((e) => [e.level, e.owner, e.moves, e.by]).sort();
    expect(all).toEqual(
      [
        ['pc-04', to, 300, 'FRM'],
        ['pc-07', to, 305, 'TOO'],
        ['pc-08', to, 400, 'FRM'],
      ].sort(),
    );
  });

  it('refuses the same id twice, or a malformed one (400 bad-request)', async () => {
    const store = await storeWith([row('pc-04', 300, await ownerOf(ME))]);
    for (const body of [
      { from: ME, to: ME },
      { from: ME },
      { to: ME },
      { from: 'short', to: ME },
      '{oops',
    ])
      expect(await call(store, '/adopt-ranking', body)).toEqual({
        status: 400,
        body: { ok: false, reason: 'bad-request' },
      });
    expect(await store.all()).toHaveLength(1);
  });
});
