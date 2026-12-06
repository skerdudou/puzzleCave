import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { defaultSave, type KV, type SaveData } from '../save';
import { renewOnErase } from './identity';
import { makeStats, type StatsDoc } from './index';
import { STATS_KEYS } from './tracker';

const ID_A = 'AAAAAAAAAAAAAAAAAAAAAA';
const ID_B = 'BBBBBBBBBBBBBBBBBBBBBB';
const MIN = 60_000;

function memory(): KV {
  const map = new Map<string, string>();
  return { getItem: (k) => map.get(k) ?? null, setItem: (k, v) => void map.set(k, v) };
}

/** A document whose visibility the test drives. */
function fakeDoc(): StatsDoc & { set(hidden: boolean): void } {
  const listeners: (() => void)[] = [];
  const doc = {
    hidden: false,
    addEventListener: (_: 'visibilitychange', fn: () => void) => void listeners.push(fn),
    set(hidden: boolean) {
      doc.hidden = hidden;
      for (const fn of listeners) fn();
    },
  };
  return doc;
}

interface Call {
  path: string;
  body: Record<string, unknown>;
  keepalive?: boolean;
}

let calls: Call[];
/** What the stubbed Worker answers next, per path (status, or a network failure). */
let answer: Record<string, number | 'network'>;
/** Per path: the answer waits for this promise. */
let gate: Record<string, Promise<void>>;
/** The requests' starts and ends, in order. */
let events: string[];

beforeEach(() => {
  calls = [];
  answer = {};
  gate = {};
  events = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit) => {
      const path = new URL(url).pathname;
      calls.push({ path, body: JSON.parse(init.body as string), keepalive: init.keepalive });
      events.push(`start ${path}`);
      await gate[path];
      events.push(`end ${path}`);
      const a = answer[path] ?? 200;
      if (a === 'network') throw new TypeError('offline');
      const body =
        a === 200 ? { ok: true } : { ok: false, reason: a === 503 ? 'busy' : 'bad-request' };
      return new Response(JSON.stringify(body), { status: a });
    }),
  );
});
afterEach(() => vi.unstubAllGlobals());

/** Lets the pending fetches and their follow-ups settle. */
const settle = () => new Promise((r) => setTimeout(r, 0));

function setup(data: SaveData = defaultSave()) {
  let now = 0;
  const doc = fakeDoc();
  const kv = memory();
  const persist = vi.fn();
  const stats = makeStats({
    kv,
    key: STATS_KEYS.release,
    data: () => data,
    persist,
    now: () => now,
    version: '9.9.9',
    doc,
  });
  return { stats, doc, kv, data, persist, at: (t: number) => (now = t) };
}

describe('stats', () => {
  test('start creates the id when the save has none, and saves it', async () => {
    const { stats, data, persist } = setup();
    stats.start();
    expect(data.stats?.id).toMatch(/^[A-Za-z0-9_-]{22}$/);
    // drawn at boot, not by the player: any explicit decision elsewhere wins the cloud merge
    expect(data.stats?.changed).toBe(0);
    expect(persist).toHaveBeenCalled();
    await settle();
    expect(calls[0]).toMatchObject({ path: '/stats', body: { id: data.stats!.id, launches: 1 } });
    expect(calls[0]!.body.device).toMatch(/^[A-Za-z0-9_-]{22}$/);
  });

  test('an opt-out brought by the cloud merge forgets the id sent for; opting in starts clean', async () => {
    const data = defaultSave();
    data.stats = { id: ID_A, since: 0, changed: 0 };
    const { stats, doc, at } = setup(data);
    // the start's batch is kept (offline), with an attempt counted after it
    answer['/stats'] = 'network';
    stats.start();
    await settle();
    stats.attempt('1-1');
    stats.left();
    // another device opted out: the merge sets the id to null
    data.stats = { id: null, since: 0, changed: 50 };
    answer['/stats'] = 200;
    at(20 * MIN);
    doc.set(true);
    await settle();
    expect(calls.slice(1).map((c) => [c.path, c.body])).toEqual([['/stats/forget', { id: ID_A }]]);
    // opted in again on this device: only the new id, and nothing counted under the old one
    doc.set(false);
    stats.setEnabled(true);
    const fresh = data.stats.id!;
    expect(fresh).not.toBe(ID_A);
    at(40 * MIN);
    doc.set(true);
    await settle();
    expect(calls.slice(2).map((c) => c.path)).toEqual(['/stats']);
    expect(calls[2]!.body).toMatchObject({ id: fresh, launches: 0, levels: [] });
  });

  test('a forget waits for the send in flight (which would write the rows again)', async () => {
    const data = defaultSave();
    data.stats = { id: ID_A, since: 0, changed: 0 };
    const { stats } = setup(data);
    let release!: () => void;
    gate['/stats'] = new Promise((r) => (release = r));
    stats.start();
    await settle();
    stats.setEnabled(false);
    await settle();
    expect(events).toEqual(['start /stats']);
    release();
    await settle();
    expect(events).toEqual([
      'start /stats',
      'end /stats',
      'start /stats/forget',
      'end /stats/forget',
    ]);
  });

  test('sends at start and on hidden, at most once per 15 minutes', async () => {
    const data = defaultSave();
    data.stats = { id: ID_A, since: 0, changed: 0 };
    const { stats, doc, at } = setup(data);
    stats.start();
    await settle();
    expect(calls.map((c) => [c.body.seq, c.body.launches])).toEqual([[1, 1]]);
    // hidden 5 minutes later: acknowledged too recently, kept for later
    stats.attempt('1-1');
    stats.left();
    at(5 * MIN);
    doc.set(true);
    await settle();
    expect(calls).toHaveLength(1);
    // visible again, then hidden 16 minutes after the acknowledgement: sent, with keepalive
    at(6 * MIN);
    doc.set(false);
    at(16 * MIN);
    doc.set(true);
    await settle();
    expect(calls).toHaveLength(2);
    expect(calls[1]).toMatchObject({
      keepalive: true,
      body: { seq: 2, launches: 0, playMs: 15 * MIN, levels: [{ level: '1-1', attempts: 1 }] },
    });
  });

  test('a failed send keeps the batch: hidden sends it again 15 minutes after the attempt', async () => {
    const data = defaultSave();
    data.stats = { id: ID_A, since: 0, changed: 0 };
    const { stats, doc, at } = setup(data);
    answer['/stats'] = 'network';
    stats.start();
    await settle();
    // the Worker is down: a hide soon after the failed attempt does not ask it again
    at(MIN);
    doc.set(true);
    await settle();
    expect(calls.map((c) => c.body.seq)).toEqual([1]);
    // nor every hide while it stays down: one attempt per 15 minutes
    doc.set(false);
    at(16 * MIN);
    doc.set(true);
    await settle();
    doc.set(false);
    at(20 * MIN);
    doc.set(true);
    await settle();
    expect(calls.map((c) => c.body.seq)).toEqual([1, 1]);
    answer['/stats'] = 200;
    doc.set(false);
    at(31 * MIN);
    doc.set(true);
    await settle();
    expect(calls.map((c) => c.body.seq)).toEqual([1, 1, 1]);
  });

  test('the cloud merge taking the other device id: the old id is forgotten, the new one gets a full send', async () => {
    const data = defaultSave();
    data.stats = { id: ID_A, since: 0, changed: 0 };
    data.levels['1-1'] = { completed: true, bestMoves: 9, medals: {} };
    const { stats, doc, at } = setup(data);
    stats.start();
    await settle();
    expect(calls.map((c) => [c.path, c.body.id])).toEqual([['/stats', ID_A]]);
    stats.attempt('1-2');
    stats.left();
    // the merge picks the other device's id
    data.stats = { id: ID_B, since: 0, changed: 0 };
    at(20 * MIN);
    doc.set(true);
    await settle();
    const after = calls.slice(1);
    expect(after.filter((c) => c.path === '/stats/forget').map((c) => c.body)).toEqual([
      { id: ID_A },
    ]);
    const sends = after.filter((c) => c.path === '/stats');
    expect(sends).toHaveLength(1);
    // every level of the save, nothing counted under the old id
    expect(sends[0]!.body).toMatchObject({
      id: ID_B,
      seq: 2,
      levels: [{ level: '1-1', completed: true, bestMoves: 9, attempts: 0 }],
    });
    // and no forget again afterwards
    doc.set(false);
    at(40 * MIN);
    doc.set(true);
    await settle();
    expect(calls.slice(3).map((c) => [c.path, c.body.id])).toEqual([['/stats', ID_B]]);
  });

  test('an erase forgets the old id: the new one starts from scratch', async () => {
    const data = defaultSave();
    data.stats = { id: ID_A, since: 0, changed: 0 };
    const { stats, doc, at } = setup(data);
    stats.start();
    await settle();
    data.levels = {};
    renewOnErase(data, MIN);
    const fresh = data.stats.id!;
    expect(fresh).not.toBe(ID_A);
    at(20 * MIN);
    doc.set(true);
    await settle();
    expect(
      calls
        .slice(1)
        .map((c) => [c.path, c.body.id])
        .sort(),
    ).toEqual([
      ['/stats', fresh],
      ['/stats/forget', ID_A],
    ]);
  });

  test('a change found at start is followed before the launch is counted', async () => {
    const data = defaultSave();
    data.stats = { id: ID_A, since: 0, changed: 0 };
    const kv = memory();
    const make = () =>
      makeStats({
        kv,
        key: STATS_KEYS.release,
        data: () => data,
        persist: () => {},
        now: () => 0,
        version: 'v',
        doc: fakeDoc(),
      });
    make().start();
    await settle();
    // the next page load finds another id (a merge or an erase saved meanwhile)
    data.stats = { id: ID_B, since: 0, changed: 5 };
    make().start();
    await settle();
    const after = calls.slice(1);
    expect(after.find((c) => c.path === '/stats/forget')?.body).toEqual({ id: ID_A });
    expect(after.find((c) => c.path === '/stats')?.body).toMatchObject({ id: ID_B, launches: 1 });
  });

  test('a save without the stats field (an old file imported) draws an id: never an opt-out', async () => {
    const data = defaultSave();
    data.stats = { id: ID_A, since: 0, changed: 0 };
    const { stats, doc, at, persist } = setup(data);
    stats.start();
    await settle();
    persist.mockClear();
    delete data.stats;
    stats.attempt('1-1');
    stats.left();
    expect(data.stats).toMatchObject({ id: expect.stringMatching(/^[A-Za-z0-9_-]{22}$/) });
    expect(persist).toHaveBeenCalled();
    const drawn = data.stats!.id!;
    at(20 * MIN);
    doc.set(true);
    await settle();
    // the new id is followed like any id change; the player is still opted in
    expect(data.stats!.id).toBe(drawn);
    expect(calls.slice(1).find((c) => c.path === '/stats')?.body).toMatchObject({ id: drawn });
  });

  test('sends nothing when opted out', async () => {
    const data = defaultSave();
    data.stats = { id: null, since: 0, changed: 0 };
    const { stats, doc, at } = setup(data);
    stats.start();
    stats.attempt('1-1');
    stats.finished('1-1', false, true);
    at(20 * MIN);
    doc.set(true);
    await settle();
    expect(calls).toEqual([]);
    expect(data.stats.id).toBeNull();
  });

  test('setStatsEnabled(false) posts forget, retried at next start until it succeeds', async () => {
    const data = defaultSave();
    data.stats = { id: ID_A, since: 0, changed: 0 };
    const kv = memory();
    let now = 0;
    const make = () =>
      makeStats({
        kv,
        key: STATS_KEYS.release,
        data: () => data,
        persist: () => {},
        now: () => now,
        version: 'v',
        doc: fakeDoc(),
      });
    const first = make();
    first.start();
    await settle();
    first.attempt('1-1');
    answer['/stats/forget'] = 'network';
    now = MIN;
    first.setEnabled(false);
    expect(data.stats.id).toBeNull();
    expect(data.stats.changed).toBe(MIN);
    await settle();
    expect(calls.slice(1)).toEqual([
      { path: '/stats/forget', body: { id: ID_A }, keepalive: undefined },
    ]);
    // the next page load: the forget again, which succeeds this time; no batch
    answer['/stats/forget'] = 200;
    make().start();
    await settle();
    expect(calls.slice(2).map((c) => [c.path, c.body])).toEqual([['/stats/forget', { id: ID_A }]]);
    // and not after it succeeded
    make().start();
    await settle();
    expect(calls).toHaveLength(3);
  });

  test('setStatsEnabled(true) draws a new id and counts again', async () => {
    const data = defaultSave();
    data.stats = { id: null, since: 0, changed: 0 };
    const { stats, doc, at, persist } = setup(data);
    stats.start();
    at(MIN);
    stats.setEnabled(true);
    expect(data.stats!.id).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(persist).toHaveBeenCalled();
    stats.attempt('1-1');
    stats.left();
    at(20 * MIN);
    doc.set(true);
    await settle();
    expect(calls).toHaveLength(1);
    expect(calls[0]!.body).toMatchObject({
      id: data.stats!.id,
      seq: 1,
      launches: 0,
      levels: [{ level: '1-1', attempts: 1 }],
    });
  });
});
