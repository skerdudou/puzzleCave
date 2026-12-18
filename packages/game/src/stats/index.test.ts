import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { defaultSave, type KV, type SaveData } from '../save';
import { mergeStats, renewOnErase } from './identity';
import { markGone, mergePlay } from './play';
import { makeStats, type CloudState, type StatsDoc } from './index';
import { STATS_KEYS } from './tracker';

const ID_A = 'AAAAAAAAAAAAAAAAAAAAAA';
const ID_B = 'BBBBBBBBBBBBBBBBBBBBBB';
const OTHER = 'OOOOOOOOOOOOOOOOOOOOOO';
const MIN = 60_000;

function memory(): KV & { map: Map<string, string> } {
  const map = new Map<string, string>();
  return { map, getItem: (k) => map.get(k) ?? null, setItem: (k, v) => void map.set(k, v) };
}

/** A document whose visibility the test drives. */
function fakeDoc(): StatsDoc & { set(hidden: boolean): void; input(): void } {
  const listeners: (() => void)[] = [];
  const inputs: (() => void)[] = [];
  const doc = {
    hidden: false,
    addEventListener: (type: string, fn: () => void) =>
      void (type === 'visibilitychange' ? listeners : inputs).push(fn),
    /** the player does something */
    input: () => inputs.forEach((fn) => fn()),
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

function withId(id: string | null = ID_A): SaveData {
  const d = defaultSave();
  d.stats = { id, since: 0, changed: 0 };
  // something played: a save without it sends nothing
  d.levels = { '0-0': { completed: true, medals: {} } };
  return d;
}

function setup(
  data: SaveData = defaultSave(),
  kv = memory(),
  opts: { platform?: string; form?: 'touch' | 'desktop' } = {},
) {
  let now = 0;
  let cloud: CloudState = 'synced';
  const timers: { at: number; fn: () => void }[] = [];
  const doc = fakeDoc();
  const persist = vi.fn();
  const stats = makeStats({
    kv,
    key: STATS_KEYS.release,
    data: () => data,
    persist,
    now: () => now,
    version: '9.9.9',
    doc,
    cloud: () => cloud,
    lang: () => 'de',
    platform: opts.platform ?? 'web',
    form: () => opts.form,
    later: (fn, ms) => void timers.push({ at: now + ms, fn }),
  });
  // in a level from the start on: its time counts
  const { start } = stats;
  stats.start = () => {
    start();
    stats.game(true);
  };
  return {
    stats,
    doc,
    kv,
    data,
    persist,
    /** the time goes on to `t`, the player doing something every minute */
    at: (t: number) => {
      while (now + MIN < t) {
        now += MIN;
        doc.input();
      }
      now = t;
    },
    sync: (s: boolean) => (cloud = s ? 'synced' : 'waiting'),
    /** the cloud state the sends see */
    cloudAs: (s: CloudState) => (cloud = s),
    /** the timers due by now run, then their sends settle */
    tick: async () => {
      for (const t of timers.splice(0)) t.at <= now ? t.fn() : timers.push(t);
      await settle();
    },
    /** hidden, then visible again (a hide sends when none was sent for a minute) */
    hide: async (t: number) => {
      for (; now + MIN < t; now += MIN) doc.input();
      now = t;
      doc.set(true);
      await settle();
      doc.set(false);
    },
  };
}

const sends = () => calls.filter((c) => c.path === '/stats');

describe('stats', () => {
  test('only the time in a game counts, not the menus', () => {
    const { stats, data, at } = setup(withId());
    stats.start();
    const own = () => data.play!.devices[stats.device]!;
    at(3 * MIN);
    stats.game(false);
    expect(own().gameMs).toBe(3 * MIN);
    at(10 * MIN);
    stats.game(true);
    at(11 * MIN);
    stats.game(false);
    expect(own()).toMatchObject({ gameMs: 4 * MIN, playMs: 0 });
  });

  test('a page opened and left without a game sends nothing', async () => {
    const data = withId();
    data.levels = {};
    const { stats, hide } = setup(data);
    stats.start();
    await hide(20 * MIN);
    expect(calls).toEqual([]);
    stats.attempt('1-1');
    await hide(40 * MIN);
    expect(sends()[0]!.body).toMatchObject({ launches: 1, levels: [{ level: '1-1' }] });
  });

  test('a split id in sync with a Drive save again is whole: every level is sent', async () => {
    const data = withId();
    data.stats = { id: ID_B, since: 1, changed: 1, split: true };
    const { stats } = setup(data);
    stats.start();
    await settle();
    expect(sends()).toHaveLength(0);
    stats.synced();
    await settle();
    expect(data.stats.split).toBeUndefined();
    expect(sends()[0]!.body).toMatchObject({ id: ID_B, levels: [{ level: '0-0' }] });
  });

  test('start creates the id when the save has none, and saves it', async () => {
    const save = withId();
    delete save.stats;
    const { stats, data, persist } = setup(save);
    stats.start();
    expect(data.stats?.id).toMatch(/^[A-Za-z0-9_-]{22}$/);
    // drawn at boot, not by the player: any explicit decision elsewhere wins the cloud merge
    expect(data.stats?.changed).toBe(0);
    expect(persist).toHaveBeenCalled();
    await settle();
    expect(calls[0]).toMatchObject({ path: '/stats', body: { id: data.stats!.id, launches: 1 } });
    // no device id, no batch number: totals
    expect('device' in calls[0]!.body || 'seq' in calls[0]!.body).toBe(false);
  });

  test("a launch is counted in this device's compartment", () => {
    const { stats, data, persist } = setup(withId());
    stats.start();
    const device = stats.device;
    expect(device).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(data.play!.devices[device]).toMatchObject({ launches: 1, playMs: 0, attempts: {} });
    stats.attempt('1-1');
    stats.finished('1-1', false);
    expect(data.play!.devices[device]!.attempts).toEqual({ '1-1': 1 });
    // counting does not save (a first move stays free of it): the next save carries it
    expect(persist).not.toHaveBeenCalled();
  });

  test("a launch records this device's form", () => {
    const { stats, data } = setup(withId(), memory(), { form: 'touch' });
    stats.start();
    expect(data.play!.devices[stats.device]!.form).toBe('touch');
  });

  test('a compartment made after the launch (the save erased) records the form too', () => {
    const { stats, data } = setup(withId(), memory(), { form: 'touch' });
    stats.start();
    delete data.play;
    stats.attempt('1-1');
    expect(data.play!.devices[stats.device]).toMatchObject({
      attempts: { '1-1': 1 },
      form: 'touch',
    });
  });

  test('what was counted is saved on hide, once', () => {
    const { stats, doc, persist } = setup(withId());
    stats.start();
    stats.attempt('1-1');
    // hidden at once: no play time, but the launch and the attempt are not saved yet
    doc.set(true);
    expect(persist).toHaveBeenCalledTimes(1);
    // nothing counted since: no save
    doc.set(false);
    doc.set(true);
    expect(persist).toHaveBeenCalledTimes(1);
  });

  test('the device id is kept in the KV: the next page counts in the same compartment', () => {
    const kv = memory();
    const data = withId();
    const first = setup(data, kv).stats;
    const second = setup(data, kv).stats;
    expect(second.device).toBe(first.device);
    first.start();
    second.start();
    expect(data.play!.devices[first.device]!.launches).toBe(2);
  });

  test('play time is flushed into the compartment on hide', async () => {
    const { stats, data, doc, at, persist } = setup(withId());
    stats.start();
    persist.mockClear();
    at(5 * MIN);
    doc.set(true);
    expect(data.play!.devices[stats.device]).toMatchObject({ gameMs: 5 * MIN, changed: 5 * MIN });
    expect(persist).toHaveBeenCalled();
    // hidden: no time counted until visible again; once back, it goes on
    at(60 * MIN);
    doc.set(false);
    at(90 * MIN);
    doc.set(true);
    expect(data.play!.devices[stats.device]!.gameMs).toBe(35 * MIN);
  });

  test('a first win sets firstWin to the total attempts', () => {
    const data = withId();
    data.play = {
      devices: { [OTHER]: { launches: 1, playMs: 0, attempts: { '1-1': 2 }, changed: 0 } },
      gone: {},
      firstWin: {},
    };
    const { stats } = setup(data);
    stats.start();
    stats.attempt('1-1');
    stats.finished('1-1', false);
    expect(data.play.firstWin).toEqual({ '1-1': 3 });
    // a later win on a completed level sets nothing
    stats.attempt('1-1');
    stats.finished('1-1', true);
    expect(data.play.firstWin).toEqual({ '1-1': 3 });
  });

  test('the send carries the stamp, totals and every level for a new id', async () => {
    const data = withId();
    data.levels = {};
    data.levels['1-1'] = { completed: true, bestMoves: 9, medals: { moves: 'gold' } };
    data.play = {
      devices: {
        [OTHER]: { launches: 4, playMs: 0, gameMs: 50, attempts: { '1-1': 2 }, changed: 7 },
      },
      gone: {},
      firstWin: { '1-1': 2 },
    };
    const { stats, at } = setup(data);
    at(100);
    stats.start();
    await settle();
    expect(sends().map((c) => c.body)).toEqual([
      {
        id: ID_A,
        version: '9.9.9',
        stamp: 100,
        launches: 5,
        gameMs: 50,
        forms: { touch: 0, desktop: 0 },
        levels: [
          {
            level: '1-1',
            completed: true,
            bestMoves: 9,
            medals: { moves: 'gold' },
            attempts: 2,
            firstWin: 2,
          },
        ],
        settings: expect.objectContaining({ lang: 'de', cloud: true, ranking: 'none' }),
        platform: 'web',
      },
    ]);
  });

  test('the send carries the settings and platform; cloud is the Drive connection', async () => {
    const data = withId();
    const { stats, cloudAs } = setup(data, memory(), { platform: 'armor' });
    cloudAs('off');
    stats.start();
    await settle();
    expect(sends()[0]!.body).toMatchObject({
      platform: 'armor',
      settings: { lang: 'de', cloud: false, music: data.settings.sound },
    });
  });

  test('a settings change alone sends at the next send point', async () => {
    const data = withId();
    const { stats, doc, at } = setup(data);
    stats.start();
    await settle();
    // hidden at once: no play time to count from here
    doc.set(true);
    expect(sends()).toHaveLength(1);
    /** shown and hidden at once, long after the send: a send point with no play time */
    const blink = async () => {
      doc.set(false);
      doc.set(true);
      await settle();
    };
    at(16 * MIN);
    await blink();
    // nothing new: nothing sent
    expect(sends()).toHaveLength(1);
    data.settings.dust = !data.settings.dust;
    await blink();
    expect(sends()).toHaveLength(2);
    expect(sends()[1]!.body).toMatchObject({ settings: { dust: data.settings.dust } });
  });

  test('a second send carries only the changed levels and the totals', async () => {
    const data = withId();
    data.levels = {};
    data.levels['1-1'] = { completed: true, bestMoves: 9, medals: {} };
    data.levels['1-2'] = { completed: true, bestMoves: 7, medals: {} };
    const { stats, hide } = setup(data);
    stats.start();
    await settle();
    expect((sends()[0]!.body.levels as unknown[]).length).toBe(2);
    stats.attempt('1-2');
    await hide(20 * MIN);
    expect(sends()).toHaveLength(2);
    expect(sends()[1]).toMatchObject({
      keepalive: true,
      body: {
        id: ID_A,
        stamp: 20 * MIN,
        launches: 1,
        gameMs: 20 * MIN,
        levels: [{ level: '1-2', completed: true, bestMoves: 7, attempts: 1 }],
      },
    });
  });

  test('nothing changed: no send', async () => {
    const data = withId();
    data.levels['1-1'] = { completed: true, bestMoves: 9, medals: {} };
    const { stats, doc, at } = setup(data);
    stats.start();
    await settle();
    // hidden at once: no play time
    doc.set(true);
    await settle();
    // a hide 20 minutes later (no visible stretch meanwhile) may send, but nothing changed
    at(20 * MIN);
    doc.set(true);
    await settle();
    expect(sends()).toHaveLength(1);
  });

  test('opted out: nothing counted, nothing sent', async () => {
    const data = withId(null);
    const { stats, hide, persist } = setup(data);
    stats.start();
    stats.attempt('1-1');
    stats.finished('1-1', false);
    await hide(20 * MIN);
    expect(calls).toEqual([]);
    expect(data.play).toBeUndefined();
    expect(data.stats!.id).toBeNull();
    expect(persist).not.toHaveBeenCalled();
  });

  test('an arcade run is counted and sent with the totals; unchanged, not sent again', async () => {
    const data = withId();
    const { stats, hide, persist } = setup(data);
    stats.start();
    await settle();
    expect(sends()[0]!.body.arcade).toBeUndefined();
    stats.arcadeRun({ ms: 20_000, cause: 'water', phase: 1, piece: 'ford7' });
    // not saved here: the scene saves right after
    expect(persist).not.toHaveBeenCalled();
    await hide(20 * MIN);
    expect(sends()).toHaveLength(2);
    expect(sends()[1]!.body.arcade).toEqual({
      runs: 1,
      bestMs: 20_000,
      byDay: { [new Date(20 * MIN).toISOString().slice(0, 10)]: 1 },
      durations: [0, 1],
      deaths: { 'water:1': 1 },
      pieces: { ford7: 1 },
      deathTimes: { 'water:1': 1 },
    });
    // something else changed: the arcade counts, acknowledged, are not sent again
    stats.attempt('1-1');
    await hide(40 * MIN);
    expect(sends()).toHaveLength(3);
    expect(sends()[2]!.body.arcade).toBeUndefined();
  });

  test('opted out: an arcade run is neither counted nor sent', async () => {
    const data = withId(null);
    const { stats, hide } = setup(data);
    stats.start();
    stats.arcadeRun({ ms: 20_000, cause: 'red', phase: 0, piece: 'open' });
    await hide(20 * MIN);
    expect(calls).toEqual([]);
    expect(data.play).toBeUndefined();
  });

  test('not in sync: nothing sent', async () => {
    const { stats, hide, sync, data } = setup(withId());
    sync(false);
    stats.start();
    await settle();
    // counted all the same, in the save
    expect(data.play!.devices[stats.device]!.launches).toBe(1);
    await hide(20 * MIN);
    expect(calls).toEqual([]);
    // synced: the next hide sends
    sync(true);
    await hide(21 * MIN);
    expect(sends()).toHaveLength(1);
  });

  test('synced: a launch send skipped for the cloud goes once the cloud is in sync', async () => {
    const { stats, sync } = setup(withId());
    sync(false);
    stats.start();
    stats.synced();
    await settle();
    expect(calls).toEqual([]);
    sync(true);
    stats.synced();
    await settle();
    expect(sends()).toHaveLength(1);
    // not again at every sync of the cloud
    stats.synced();
    await settle();
    expect(sends()).toHaveLength(1);
  });

  test('a split identity sends only the levels played in a compartment', async () => {
    const data = withId();
    data.stats!.split = true;
    data.levels['1-1'] = { completed: true, bestMoves: 9, medals: {} };
    data.levels['1-2'] = { completed: true, bestMoves: 7, medals: {} };
    const { stats } = setup(data);
    stats.start();
    stats.attempt('1-2');
    stats.finished('1-2', true);
    await settle();
    // the launch came before the attempt: no level played yet, nothing sent
    expect(sends()).toEqual([]);
    const { stats: again } = setup(data);
    again.start();
    await settle();
    expect(sends()[0]!.body.levels).toEqual([
      { level: '1-2', completed: true, bestMoves: 7, medals: {}, attempts: 1 },
    ]);
  });

  test('old v1.1.2 state keeps its device id', async () => {
    const kv = memory();
    const device = 'DDDDDDDDDDDDDDDDDDDDDD';
    kv.setItem(
      STATS_KEYS.release,
      JSON.stringify({
        device,
        seq: 7,
        sentFor: ID_A,
        outgoing: {
          id: ID_A,
          device,
          seq: 7,
          version: '1.1.2',
          launches: 1,
          playMs: 0,
          levels: [],
        },
        pending: { launches: 2, playMs: 0, levels: {}, touched: [] },
        forget: ID_B,
      }),
    );
    const data = withId();
    const { stats } = setup(data, kv);
    expect(stats.device).toBe(device);
    stats.start();
    await settle();
    expect(data.play!.devices[device]!.launches).toBe(1);
    // its forget slot is kept (asked again), the old batch dropped: the save's totals go
    expect(calls.map((c) => [c.path, c.body.id])).toContainEqual(['/stats/forget', ID_B]);
    expect(sends()).toHaveLength(1);
    expect(sends()[0]!.body).toMatchObject({ id: ID_A, launches: 1 });
    const stored = JSON.parse(kv.getItem(STATS_KEYS.release)!) as Record<string, unknown>;
    expect(Object.keys(stored).sort()).toEqual(['acked', 'device', 'forget']);
  });

  test('a refused send (400) is not retried until something changes', async () => {
    const { stats, doc, at } = setup(withId());
    answer['/stats'] = 400;
    stats.start();
    await settle();
    expect(sends()).toHaveLength(1);
    // hidden 20 minutes later: the play time changed the totals, sent again (refused again)
    at(20 * MIN);
    doc.set(true);
    await settle();
    expect(sends()).toHaveLength(2);
    // a hide 20 minutes after that, no visible stretch meanwhile: the same totals, not sent
    at(40 * MIN);
    doc.set(true);
    await settle();
    expect(sends()).toHaveLength(2);
  });

  test('an opt-out brought by the cloud merge forgets the id sent for; opting in starts clean', async () => {
    const data = withId();
    const { stats, doc, at } = setup(data);
    stats.start();
    await settle();
    // another device opted out: the merge sets the id to null
    data.stats = { id: null, since: 0, changed: 50 };
    at(20 * MIN);
    doc.set(true);
    await settle();
    expect(calls.slice(1).map((c) => [c.path, c.body])).toEqual([['/stats/forget', { id: ID_A }]]);
    // opted in again on this device: the new id gets a full send
    doc.set(false);
    stats.setEnabled(true);
    const fresh = data.stats.id!;
    expect(fresh).not.toBe(ID_A);
    at(40 * MIN);
    doc.set(true);
    await settle();
    expect(calls.slice(2).map((c) => c.path)).toEqual(['/stats']);
    expect(calls[2]!.body).toMatchObject({ id: fresh, gameMs: 20 * MIN });
  });

  test('a forget waits for the send in flight (which would write the rows again)', async () => {
    const { stats } = setup(withId());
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

  test('a change goes at once when nothing was sent for 5 minutes, the next ones together after 5', async () => {
    const { stats, at, tick } = setup(withId());
    stats.start();
    await settle();
    expect(sends()).toHaveLength(1);
    at(6 * MIN);
    stats.attempt('1-1');
    // not on the first move's path
    expect(sends()).toHaveLength(1);
    await tick();
    expect(sends()).toHaveLength(2);
    stats.finished('1-1', false);
    at(8 * MIN);
    stats.attempt('1-2');
    await tick();
    expect(sends()).toHaveLength(2);
    at(11 * MIN);
    await tick();
    expect(sends()).toHaveLength(3);
    expect(sends()[2]!.body).toMatchObject({ levels: [{ level: '1-2', attempts: 1 }] });
    // nothing counted since: no timer left, nothing more
    at(60 * MIN);
    await tick();
    expect(sends()).toHaveLength(3);
  });

  test('a level left sends its time', async () => {
    const { stats, at, tick } = setup(withId());
    stats.start();
    await settle();
    at(6 * MIN);
    stats.game(false);
    await tick();
    expect(sends()[1]!.body).toMatchObject({ gameMs: 6 * MIN });
    // no game was on: nothing
    at(20 * MIN);
    stats.game(false);
    await tick();
    expect(sends()).toHaveLength(2);
  });

  test('hidden, what is left goes without the 5 minutes, at most once a minute', async () => {
    const { stats, doc, at, tick } = setup(withId());
    stats.start();
    await settle();
    // hidden 30 seconds after the send: too soon, left to the timer
    stats.attempt('1-1');
    at(0.5 * MIN);
    doc.set(true);
    await tick();
    expect(sends()).toHaveLength(1);
    doc.set(false);
    at(2 * MIN);
    doc.set(true);
    await settle();
    expect(sends()).toHaveLength(2);
    expect(sends()[1]).toMatchObject({
      keepalive: true,
      body: { launches: 1, gameMs: 2 * MIN, levels: [{ level: '1-1', attempts: 1 }] },
    });
    // the timer set before finds nothing new
    at(10 * MIN);
    await tick();
    await tick();
    expect(sends()).toHaveLength(2);
  });

  test('hidden too soon after a send, the page living on: the timer sends', async () => {
    const { stats, doc, at, tick } = setup(withId());
    stats.start();
    await settle();
    at(0.5 * MIN);
    doc.set(true);
    at(5 * MIN);
    await tick();
    expect(sends()).toHaveLength(2);
    expect(sends()[1]!.body).toMatchObject({ gameMs: 0.5 * MIN });
  });

  test('a send due while the cloud syncs goes once it is in sync', async () => {
    const { stats, sync, at, tick } = setup(withId());
    stats.start();
    await settle();
    at(10 * MIN);
    stats.attempt('1-1');
    sync(false);
    await tick();
    expect(sends()).toHaveLength(1);
    sync(true);
    stats.synced();
    await settle();
    expect(sends()).toHaveLength(2);
    // once
    stats.attempt('1-1');
    stats.synced();
    await settle();
    expect(sends()).toHaveLength(2);
  });

  test('a failed send goes again: hidden sends it a minute after the attempt', async () => {
    const { stats, doc, at } = setup(withId());
    answer['/stats'] = 'network';
    stats.start();
    await settle();
    /** hidden at `t`, then visible again */
    const hideAt = async (t: number) => {
      at(t);
      doc.set(true);
      await settle();
      doc.set(false);
    };
    // the Worker is down: a hide soon after the failed attempt does not ask it again
    await hideAt(0.5 * MIN);
    expect(sends()).toHaveLength(1);
    // nor every hide while it stays down: one attempt a minute
    await hideAt(MIN);
    await hideAt(1.5 * MIN);
    expect(sends()).toHaveLength(2);
    answer['/stats'] = 200;
    await hideAt(2 * MIN);
    expect(sends()).toHaveLength(3);
    // what failed went with it: the launch, never acknowledged before
    expect(sends()[2]!.body).toMatchObject({ launches: 1 });
  });

  test('an id change forgets the held id', async () => {
    const data = withId();
    data.levels = {};
    data.levels['1-1'] = { completed: true, bestMoves: 9, medals: {} };
    const { stats, at, doc } = setup(data);
    stats.start();
    await settle();
    expect(calls.map((c) => [c.path, c.body.id])).toEqual([['/stats', ID_A]]);
    stats.attempt('1-2');
    // the merge picks the other device's id; this device's compartment is in the merged save
    data.stats = { id: ID_B, since: 0, changed: 0 };
    at(20 * MIN);
    doc.set(true);
    await settle();
    const after = calls.slice(1);
    expect(after.filter((c) => c.path === '/stats/forget').map((c) => c.body)).toEqual([
      { id: ID_A },
    ]);
    const s = after.filter((c) => c.path === '/stats');
    expect(s).toHaveLength(1);
    // every level of the save, with what this device counted
    expect(s[0]!.body).toMatchObject({
      id: ID_B,
      launches: 1,
      levels: [
        { level: '1-1', completed: true, bestMoves: 9, attempts: 0 },
        { level: '1-2', attempts: 1 },
      ],
    });
    // and no forget again afterwards
    doc.set(false);
    at(40 * MIN);
    doc.set(true);
    await settle();
    expect(calls.slice(3).map((c) => [c.path, c.body.id])).toEqual([['/stats', ID_B]]);
  });

  test('an erase forgets the old id: the new one gets a full send', async () => {
    const data = withId();
    const { stats, doc, at } = setup(data);
    stats.start();
    await settle();
    data.levels = {};
    delete data.play;
    renewOnErase(data, MIN);
    stats.attempt('1-1');
    const fresh = data.stats!.id!;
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

  test('a save without the stats field (an old file imported) draws an id: never an opt-out', async () => {
    const data = withId();
    const { stats, doc, at, persist } = setup(data);
    stats.start();
    await settle();
    persist.mockClear();
    delete data.stats;
    stats.attempt('1-1');
    expect(data.stats).toMatchObject({ id: expect.stringMatching(/^[A-Za-z0-9_-]{22}$/) });
    expect(persist).toHaveBeenCalled();
    const drawn = data.stats!.id!;
    at(20 * MIN);
    doc.set(true);
    await settle();
    expect(data.stats!.id).toBe(drawn);
    expect(sends().find((c) => c.body.id === drawn)).toBeDefined();
  });

  test('setStatsEnabled(false) posts forget, retried at next start until it succeeds', async () => {
    const data = withId();
    const kv = memory();
    const first = setup(data, kv);
    first.stats.start();
    await settle();
    answer['/stats/forget'] = 'network';
    first.at(MIN);
    first.stats.setEnabled(false);
    expect(data.stats!.id).toBeNull();
    expect(data.stats!.changed).toBe(MIN);
    await settle();
    expect(calls.slice(1)).toEqual([
      { path: '/stats/forget', body: { id: ID_A }, keepalive: undefined },
    ]);
    // the next page load: the forget again, which succeeds this time; nothing sent
    answer['/stats/forget'] = 200;
    setup(data, kv).stats.start();
    await settle();
    expect(calls.slice(2).map((c) => [c.path, c.body])).toEqual([['/stats/forget', { id: ID_A }]]);
    // and not after it succeeded
    setup(data, kv).stats.start();
    await settle();
    expect(calls).toHaveLength(3);
  });

  test('setStatsEnabled(true) draws a new id and counts again', async () => {
    const data = withId(null);
    data.levels = {};
    const { stats, doc, at, persist } = setup(data);
    stats.start();
    at(MIN);
    stats.setEnabled(true);
    expect(data.stats!.id).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(persist).toHaveBeenCalled();
    stats.attempt('1-1');
    at(20 * MIN);
    doc.set(true);
    await settle();
    expect(calls).toHaveLength(1);
    expect(calls[0]!.body).toMatchObject({
      id: data.stats!.id,
      launches: 0,
      gameMs: 19 * MIN,
      levels: [{ level: '1-1', attempts: 1 }],
    });
  });

  /** A save shared with another device (OTHER), whose id ID_A the Worker acknowledged. */
  async function sharedThenSplit() {
    const data = withId();
    data.play = {
      devices: { [OTHER]: { launches: 4, playMs: 0, attempts: { '1-1': 2 }, changed: 0 } },
      gone: {},
      firstWin: { '1-1': 2 },
    };
    const s = setup(data);
    s.stats.start();
    await settle();
    expect(calls.map((c) => [c.path, c.body.id])).toEqual([['/stats', ID_A]]);
    // a level played on this device: its own id has something to send
    s.stats.attempt('1-1');
    const device = s.stats.device;
    // the leaving write: the Drive's save gets this device's gone mark
    const drive = { ...data.play, devices: { ...data.play.devices } };
    const goneAt = 5 * MIN;
    const driveAfter = markGone(drive, device, goneAt);
    s.at(goneAt);
    s.stats.split(goneAt);
    return { ...s, device, goneAt, driveAfter, shared: { id: ID_A, since: 0, changed: 0 } };
  }

  test('a split does not forget the shared id on the server', async () => {
    const { data, device, persist, doc, at, kv } = await sharedThenSplit();
    const temp = data.stats!.id!;
    expect(temp).not.toBe(ID_A);
    expect(data.stats).toMatchObject({ changed: -1, split: true });
    expect(Object.keys(data.play!.devices)).toEqual([device]);
    expect(data.play!.gone).toEqual({});
    expect(data.play!.firstWin).toEqual({});
    expect(persist).toHaveBeenCalled();
    at(30 * MIN);
    doc.set(true);
    await settle();
    expect(calls.slice(1).map((c) => [c.path, c.body.id])).toEqual([['/stats', temp]]);
    // nor at the next page
    const again = setup(data, kv);
    again.stats.start();
    await settle();
    expect(calls.filter((c) => c.path === '/stats/forget')).toEqual([]);
  });

  test("a reconnect right after a split keeps this device's compartment", async () => {
    const { data, device, goneAt, driveAfter } = await sharedThenSplit();
    // nothing counted since the split: the compartment is still newer than its gone mark
    expect(data.play!.devices[device]!.changed).toBeGreaterThan(goneAt);
    const merged = mergePlay(driveAfter, data.play)!;
    expect(merged.devices[device]).toMatchObject({ launches: 1 });
    expect(merged.devices[OTHER]).toBeDefined();
    expect(merged.gone).toEqual({});
  });

  test('the deleting device forgets the old id', async () => {
    const data = withId();
    data.play = {
      devices: { [OTHER]: { launches: 4, playMs: 0, attempts: { '1-1': 2 }, changed: 0 } },
      gone: {},
      firstWin: { '1-1': 2 },
    };
    const s = setup(data);
    s.stats.start();
    await settle();
    expect(calls.map((c) => [c.path, c.body.id])).toEqual([['/stats', ID_A]]);
    // a level played on this device: its own id has something to send
    s.stats.attempt('1-1');
    s.at(5 * MIN);
    s.stats.leaveAll(true);
    expect(data.stats).toMatchObject({ since: 5 * MIN, changed: 5 * MIN, split: true });
    const own = data.stats!.id!;
    expect(own).not.toBe(ID_A);
    expect(Object.keys(data.play!.devices)).toEqual([s.stats.device]);
    expect(data.play!.firstWin).toEqual({});
    expect(s.persist).toHaveBeenCalled();
    await settle();
    expect(calls.slice(1).map((c) => [c.path, c.body.id])).toEqual([['/stats/forget', ID_A]]);
    s.at(30 * MIN);
    s.doc.set(true);
    await settle();
    expect(calls.slice(2).map((c) => [c.path, c.body.id])).toEqual([['/stats', own]]);
  });

  test('leaveStatsAll while opted out stays opted out', async () => {
    const data = withId(null);
    const s = setup(data);
    s.stats.start();
    s.stats.leaveAll(true);
    await settle();
    expect(data.stats!.id).toBeNull();
    expect(calls).toEqual([]);
  });

  /** A save shared with another device (OTHER), its id ID_A acknowledged; then every device left. */
  async function sharedThenLeftAll(forget: boolean) {
    const data = withId();
    data.play = {
      devices: { [OTHER]: { launches: 4, playMs: 0, attempts: { '1-1': 2 }, changed: 0 } },
      gone: {},
      firstWin: { '1-1': 2 },
    };
    const s = setup(data);
    s.stats.start();
    await settle();
    expect(calls.map((c) => [c.path, c.body.id])).toEqual([['/stats', ID_A]]);
    // a level played on this device: its own id has something to send
    s.stats.attempt('1-1');
    s.at(5 * MIN);
    s.stats.leaveAll(forget);
    await settle();
    return s;
  }

  test('a device that left after a deletion elsewhere does not forget the shared id', async () => {
    const { data, doc, at } = await sharedThenLeftAll(false);
    const own = data.stats!.id!;
    expect(own).not.toBe(ID_A);
    expect(calls.slice(1)).toEqual([]);
    // the next send goes under the new id, without forgetting the shared one
    at(30 * MIN);
    doc.set(true);
    await settle();
    expect(calls.slice(1).map((c) => [c.path, c.body.id])).toEqual([['/stats', own]]);
  });

  test('a deletion seen from another device does not forget it again', async () => {
    const { data, kv } = await sharedThenLeftAll(false);
    // nor at the next page
    const again = setup(data, kv);
    again.stats.start();
    await settle();
    expect(calls.filter((c) => c.path === '/stats/forget')).toEqual([]);
    expect(calls.slice(1).map((c) => [c.path, c.body.id])).toEqual([['/stats', data.stats!.id]]);
  });

  test('a device that shared its save leaves all as split', async () => {
    const { data } = await sharedThenLeftAll(false);
    expect(data.stats).toMatchObject({ since: 5 * MIN, changed: 5 * MIN, split: true });
  });

  test('a lone device leaving all keeps sending its whole progress', async () => {
    const data = withId();
    data.levels = {};
    data.levels['1-1'] = { completed: true, bestMoves: 9, medals: {} };
    const s = setup(data);
    s.stats.start();
    await settle();
    s.at(5 * MIN);
    s.stats.leaveAll(true);
    expect(data.stats!.split).toBeUndefined();
    expect(data.stats).toMatchObject({ since: 5 * MIN, changed: 5 * MIN });
    await settle();
    s.at(30 * MIN);
    s.doc.set(true);
    await settle();
    const last = sends().at(-1)!;
    expect(last.body.id).toBe(data.stats!.id);
    expect(last.body.levels).toEqual([
      { level: '1-1', completed: true, bestMoves: 9, medals: {}, attempts: 0 },
    ]);
  });

  test('a kept leave on a shared save stops sending until reconnected', async () => {
    const data = withId();
    data.play = {
      devices: { [OTHER]: { launches: 4, playMs: 0, attempts: {}, changed: 0 } },
      gone: {},
      firstWin: {},
    };
    const s = setup(data);
    // disconnected, the shared id kept: the other device still shares the save
    s.cloudAs('off');
    s.stats.start();
    await settle();
    await s.hide(20 * MIN);
    expect(calls).toEqual([]);
    // counted all the same, in this device's compartment
    expect(data.play.devices[s.stats.device]!.launches).toBe(1);
    // reconnected and in sync: what was held back goes
    s.cloudAs('synced');
    s.stats.synced();
    await settle();
    expect(sends()).toHaveLength(1);
    expect(sends()[0]!.body).toMatchObject({ id: ID_A, launches: 5 });
  });

  test('a lone disconnected device keeps sending', async () => {
    // alone, or the other device an orphan (unchanged for more than 60 days)
    for (const otherAt of [null, 0]) {
      calls = [];
      const data = withId();
      if (otherAt !== null)
        data.play = {
          devices: { [OTHER]: { launches: 4, playMs: 0, attempts: {}, changed: otherAt } },
          gone: {},
          firstWin: {},
        };
      const s = setup(data);
      s.at(61 * 24 * 60 * MIN);
      s.cloudAs('off');
      s.stats.start();
      await settle();
      expect(sends()).toHaveLength(1);
    }
  });

  test('a reconnect forgets the temporary id', async () => {
    const { data, doc, at, shared, driveAfter } = await sharedThenSplit();
    const temp = data.stats!.id!;
    at(30 * MIN);
    doc.set(true);
    await settle();
    doc.set(false);
    expect(calls.slice(1).map((c) => [c.path, c.body.id])).toEqual([['/stats', temp]]);
    // the first-connection merge: the shared id wins, the compartments come together
    data.stats = mergeStats(data.stats, shared);
    data.play = mergePlay(data.play, driveAfter);
    expect(data.stats!.id).toBe(ID_A);
    at(60 * MIN);
    doc.set(true);
    await settle();
    expect(
      calls
        .slice(2)
        .map((c) => [c.path, c.body.id])
        .sort(),
    ).toEqual([
      ['/stats', ID_A],
      ['/stats/forget', temp],
    ]);
  });
});
