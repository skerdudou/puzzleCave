import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { arcade } from '@puzzlecave/core';
import { botRun } from '../../core/src/arcade/testBot';
import { ARCADE_TOP, MemoryArcadeStore, type ArcadeRow } from './arcadeStore';
import { ownerOf } from './owner';
import { ARCADE_MAX_BODY, handle, type Env } from './router';
import { MemoryStore } from './store';
import * as v1 from './arcadeRules/v1/world';
import { Rng as v1Rng } from './arcadeRules/v1/rng';

// the router imports the levels, built in memory here (no levels.gen.json needed)
vi.mock('./levelsData', () => ({ levels: {}, chapters: [] }));

const ORIGIN = 'https://skerdudou.github.io';
const env = { ALLOWED_ORIGINS: ORIGIN, REPO: 'a/b', GITHUB_TOKEN: 't' } as Env;
const ME = 'aZ09_-aZ09_-aZ09_-aZ09';
const OTHER = 'B'.repeat(22);
const NOW = 1_800_000_000_000;

/** A run the bot played to its death, as the game would send it: its text, seed and ticks. */
function played(seed: number) {
  const run = botRun(seed, arcade.MAX_RUN_TICKS);
  expect(run.status).toBe('dead');
  return { run: arcade.formatArcadeRun(run), seed, ticks: run.tick };
}

/** Two runs of different seeds, the first lasting less than the second. */
function twoRuns() {
  const a = played(1);
  for (let seed = 2; ; seed++) {
    const b = played(seed);
    if (b.ticks > a.ticks) return { worse: a, better: b };
    if (b.ticks < a.ticks) return { worse: b, better: a };
  }
}

const request = (path: string, init: RequestInit & { origin?: string | null } = {}) => {
  const { origin = ORIGIN, ...rest } = init;
  return new Request(`https://records.example${path}`, {
    ...rest,
    headers: {
      ...(origin !== null ? { origin } : {}),
      'content-type': 'application/json',
    },
  });
};

async function submit(store: MemoryArcadeStore, body: unknown, origin: string | null = ORIGIN) {
  const res = await handle(
    request('/arcade/submit', {
      method: 'POST',
      origin,
      body: typeof body === 'string' ? body : JSON.stringify(body),
    }),
    env,
    { store: new MemoryStore(), arcade: store },
  );
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

async function board(store: MemoryArcadeStore) {
  const res = await handle(request('/arcade/board'), env, {
    store: new MemoryStore(),
    arcade: store,
  });
  return (await res.json()) as { rows: Record<string, unknown>[] };
}

const row = (
  owner: string,
  seed: number,
  ticks: number,
  at: number,
  by = 'ABC',
): ArcadeRow & {
  run: string;
} => ({ owner, seed, by, ticks, at, run: `arcade ${seed} ${ticks}` });

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => vi.useRealTimers());

describe('POST /arcade/submit', () => {
  it('stores an accepted run: rank 1, the replay ticks, the server time', async () => {
    const store = new MemoryArcadeStore();
    const r = played(5);
    expect(await submit(store, { run: r.run, id: ME, by: 'DEF' })).toEqual({
      status: 200,
      body: { ok: true, rank: 1, ticks: r.ticks, at: NOW },
    });
    expect(await store.board()).toEqual([
      { owner: await ownerOf(ME), seed: 5, by: 'DEF', ticks: r.ticks, at: NOW },
    ]);
  });

  it('is ranked anonymously without by', async () => {
    const store = new MemoryArcadeStore();
    await submit(store, { run: played(5).run, id: ME });
    expect((await store.board())[0]!.by).toBe('???');
  });

  it("scores the replay, never the client's end tick", async () => {
    const store = new MemoryArcadeStore();
    const r = played(5);
    const head = `arcade/${arcade.RULES} 5`;
    const claimed = r.run.replace(`${head} ${r.ticks}`, `${head} ${r.ticks + 3000}`);
    expect(claimed).not.toBe(r.run);
    expect(await submit(store, { run: claimed, id: ME })).toMatchObject({
      body: { ok: true, ticks: r.ticks },
    });
  });

  it('answers not-ranked to the same run again', async () => {
    const store = new MemoryArcadeStore();
    const r = played(5);
    await submit(store, { run: r.run, id: ME });
    expect((await submit(store, { run: r.run, id: ME })).body).toEqual({
      ok: false,
      reason: 'not-ranked',
    });
    expect(await store.board()).toHaveLength(1);
  });

  it("replaces the owner's row with a better run (one row)", async () => {
    const store = new MemoryArcadeStore();
    const { worse, better } = twoRuns();
    await submit(store, { run: worse.run, id: ME });
    expect((await submit(store, { run: better.run, id: ME })).body).toMatchObject({
      ok: true,
      rank: 1,
      ticks: better.ticks,
    });
    expect(await store.board()).toMatchObject([{ seed: better.seed, ticks: better.ticks }]);
    // a worse one afterwards changes nothing
    expect((await submit(store, { run: worse.run, id: ME })).body).toMatchObject({
      reason: 'not-ranked',
    });
    expect(await store.board()).toHaveLength(1);
  });

  it("refuses another owner's run on a seed already listed (seed-taken)", async () => {
    const store = new MemoryArcadeStore();
    const r = played(5);
    await submit(store, { run: r.run, id: ME });
    expect((await submit(store, { run: r.run, id: OTHER })).body).toEqual({
      ok: false,
      reason: 'seed-taken',
    });
    expect(await store.board()).toHaveLength(1);
  });

  it('refuses a run the replay cannot play (bad-run)', async () => {
    const store = new MemoryArcadeStore();
    const r = played(5);
    for (const run of [
      'nonsense',
      '',
      // a move at a tick the run is long past
      r.run.replace(/^(arcade\/\d+ \d+ \d+)/, '$1 0r,0r'),
      // a run not dead at its end
      `arcade/${arcade.RULES} 5 100`,
      `arcade/${arcade.RULES} 5 0`,
    ])
      expect(await submit(store, { run, id: ME })).toEqual({
        status: 200,
        body: { ok: false, reason: 'bad-run' },
      });
    expect(await store.board()).toEqual([]);
  });

  it('refuses a run of rules newer than its own (newer: the game sends it again later)', async () => {
    const store = new MemoryArcadeStore();
    const r = played(5);
    const ahead = r.run.replace(/^arcade\/\d+/, `arcade/${arcade.RULES + 1}`);
    expect((await submit(store, { run: ahead, id: ME })).body).toEqual({
      ok: false,
      reason: 'newer',
    });
    expect(await store.board()).toEqual([]);
  });

  it('refuses a run longer than the Worker replays (too-long)', async () => {
    const store = new MemoryArcadeStore();
    expect(
      (await submit(store, { run: `arcade/${arcade.RULES} 5 ${arcade.MAX_RUN_TICKS + 1}`, id: ME }))
        .body,
    ).toEqual({
      ok: false,
      reason: 'too-long',
    });
  });

  it('reads the longest legal run (a move every 4 ticks up to MAX_RUN_TICKS), not a bad-request', async () => {
    const store = new MemoryArcadeStore();
    const moves: string[] = [];
    for (let tick = 0; tick < arcade.MAX_RUN_TICKS; tick += 4)
      moves.push(`${tick}${'udlr'[(tick / 4) % 4]}`);
    const run = `arcade/${arcade.RULES} 5 ${arcade.MAX_RUN_TICKS} ${moves.join(',')}`;
    expect(new TextEncoder().encode(run).length).toBeGreaterThan(16 * 1024);
    const out = await submit(store, { run, id: ME, by: 'DEF' });
    expect(out.body.reason).not.toBe('bad-request');
  });

  it('refuses a body past ARCADE_MAX_BODY (400 bad-request)', async () => {
    const store = new MemoryArcadeStore();
    expect(await submit(store, { run: 'x'.repeat(ARCADE_MAX_BODY), id: ME })).toEqual({
      status: 400,
      body: { ok: false, reason: 'bad-request' },
    });
  });

  it('keeps the best 100, and refuses a run below the 100th (not-ranked)', async () => {
    const store = new MemoryArcadeStore();
    const r = played(5);
    // 100 owners on other seeds, all better than the run
    for (let i = 0; i < ARCADE_TOP; i++)
      await store.put(row(`owner${i}`, 1000 + i, r.ticks + 10 + i, 1000));
    expect((await submit(store, { run: r.run, id: ME })).body).toEqual({
      ok: false,
      reason: 'not-ranked',
    });
    expect(await store.board()).toHaveLength(ARCADE_TOP);
  });

  it('pushes the 100th out when a run enters a full board', async () => {
    const store = new MemoryArcadeStore();
    const r = played(5);
    for (let i = 0; i < ARCADE_TOP; i++)
      await store.put(row(`owner${i}`, 1000 + i, r.ticks - 1 - i, 1000));
    expect((await submit(store, { run: r.run, id: ME })).body).toMatchObject({ ok: true, rank: 1 });
    const rows = await store.board();
    expect(rows).toHaveLength(ARCADE_TOP);
    expect(rows.some((e) => e.owner === 'owner99')).toBe(false);
  });

  it('ranks equal ticks by the earlier time first', async () => {
    const store = new MemoryArcadeStore();
    const r = played(5);
    await store.put(row('late', 1001, r.ticks, 5000));
    await store.put(row('early', 1002, r.ticks, 100));
    // the new run, later than both, comes last
    expect((await submit(store, { run: r.run, id: ME })).body).toMatchObject({ ok: true, rank: 3 });
    expect((await store.board()).map((e) => e.owner.slice(0, 5))).toEqual([
      'early',
      'late',
      (await ownerOf(ME)).slice(0, 5),
    ]);
  });

  it('answers no-ranking without an id, and stores nothing', async () => {
    const store = new MemoryArcadeStore();
    expect(await submit(store, { run: played(5).run })).toEqual({
      status: 200,
      body: { ok: false, reason: 'no-ranking' },
    });
    expect(await store.board()).toEqual([]);
  });

  it('refuses a bad shape or trigram (400 bad-request)', async () => {
    const store = new MemoryArcadeStore();
    const run = played(5).run;
    for (const body of [
      '{oops',
      null,
      {},
      { run: 7, id: ME },
      { run, id: 'short' },
      { run, id: 7 },
      { run, id: ME, by: 'FDP' },
      { run, id: ME, by: 'abc' },
      { run, id: ME, by: 7 },
    ])
      expect(await submit(store, body)).toEqual({
        status: 400,
        body: { ok: false, reason: 'bad-request' },
      });
    expect(await store.board()).toEqual([]);
  });

  it('refuses a foreign or missing origin (403 origin)', async () => {
    const store = new MemoryArcadeStore();
    const run = played(5).run;
    for (const origin of ['https://evil.example', null])
      expect(await submit(store, { run, id: ME }, origin)).toEqual({
        status: 403,
        body: { ok: false, reason: 'origin' },
      });
    expect(await store.board()).toEqual([]);
  });
});

describe('GET /arcade/board', () => {
  it('shows only by, ticks and at, best first', async () => {
    const store = new MemoryArcadeStore();
    await store.put(row('o1', 1, 100, 10, 'AAA'));
    await store.put(row('o2', 2, 300, 20, 'BBB'));
    await store.put(row('o3', 3, 200, 30, '???'));
    expect(await board(store)).toEqual({
      rows: [
        { by: 'BBB', ticks: 300, at: 20 },
        { by: '???', ticks: 200, at: 30 },
        { by: 'AAA', ticks: 100, at: 10 },
      ],
    });
  });
});

describe('the ranking identity routes and the arcade row', () => {
  const call = (store: MemoryArcadeStore, path: string, body: unknown) =>
    handle(request(path, { method: 'POST', body: JSON.stringify(body) }), env, {
      store: new MemoryStore(),
      arcade: store,
    });

  it('POST /rename signs the arcade row anew', async () => {
    const store = new MemoryArcadeStore();
    await store.put(row(await ownerOf(ME), 1, 100, 10, 'AAA'));
    await store.put(row(await ownerOf(OTHER), 2, 90, 10, 'BBB'));
    expect((await call(store, '/rename', { id: ME, by: 'DEF' })).status).toBe(200);
    expect((await store.board()).map((e) => e.by)).toEqual(['DEF', 'BBB']);
  });

  it('POST /adopt-ranking moves the arcade row to the new id', async () => {
    const store = new MemoryArcadeStore();
    await store.put(row(await ownerOf(OTHER), 1, 100, 10));
    expect((await call(store, '/adopt-ranking', { from: OTHER, to: ME })).status).toBe(200);
    expect((await store.board()).map((e) => e.owner)).toEqual([await ownerOf(ME)]);
  });

  it('POST /forget-ranking deletes the arcade row', async () => {
    const store = new MemoryArcadeStore();
    await store.put(row(await ownerOf(ME), 1, 100, 10));
    await store.put(row(await ownerOf(OTHER), 2, 90, 10));
    expect((await call(store, '/forget-ranking', { id: ME })).status).toBe(200);
    expect((await store.board()).map((e) => e.seed)).toEqual([2]);
  });
});

describe('arcade runs of older rules (a game not updated yet)', () => {
  /** A run of rules 1 played by the bot with the frozen copy, as a game not updated sends it. */
  function playedV1(seed: number): string {
    const run = new v1.ArcadeRun(seed);
    const rng = new v1Rng(seed ^ 0x5bd1e995);
    const dirs = ['right', 'right', 'right', 'up', 'down', 'left'] as const;
    while (run.status === 'playing' && run.tick < v1.MAX_RUN_TICKS) {
      if (run.canMove() && rng.next() < 0.6) run.move(rng.pick([...dirs]));
      run.advance();
    }
    return v1.formatArcadeRun(run);
  }
  const graceEnv = { ...env, ARCADE_GRACE: '1' } as Env;
  const send = async (store: MemoryArcadeStore, run: string, e: Env) => {
    const res = await handle(
      request('/arcade/submit', { method: 'POST', body: JSON.stringify({ run, id: ME }) }),
      e,
      { store: new MemoryStore(), arcade: store },
    );
    return (await res.json()) as Record<string, unknown>;
  };
  afterEach(() => vi.useRealTimers());

  it('replays them with their frozen copy while accepted, with ARCADE_GRACE on', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(Date.parse('2026-12-20T12:00:00Z'));
    const run = playedV1(5);
    expect(run).toMatch(/^arcade\/1 /);
    const store = new MemoryArcadeStore();
    const put = vi.spyOn(store, 'put');
    expect(await send(store, run, graceEnv)).toMatchObject({ ok: true, rank: 1 });
    // kept as its rules wrote it
    expect(put.mock.calls[0]![0].run).toBe(run);
    // a text from before the rules' number is rules 1 too
    const legacy = playedV1(6).replace(/^arcade\/1 /, 'arcade ');
    expect(await send(new MemoryArcadeStore(), legacy, graceEnv)).toMatchObject({ ok: true });
  });

  it('refuses them as outdated with ARCADE_GRACE off, or past their day', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(Date.parse('2026-12-20T12:00:00Z'));
    const run = playedV1(5);
    expect(await send(new MemoryArcadeStore(), run, env)).toEqual({
      ok: false,
      reason: 'outdated',
    });
    vi.setSystemTime(Date.parse('2027-02-01T00:00:00Z'));
    expect(await send(new MemoryArcadeStore(), run, graceEnv)).toEqual({
      ok: false,
      reason: 'outdated',
    });
  });
});
