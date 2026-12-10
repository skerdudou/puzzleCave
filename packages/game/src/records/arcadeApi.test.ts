import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import {
  ARCADE_MINE_KEY,
  fetchArcadeBoard,
  lastArcadeRanked,
  submitArcade,
  type ArcadeSubmission,
} from './arcadeApi';

const sub: ArcadeSubmission = { run: 'r', id: 'A'.repeat(22), by: 'ABC' };

function memory() {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
  };
}
const answering = (body: unknown, ok = true) =>
  vi.fn(async (_url: string, _init?: RequestInit) => ({ ok, json: async () => body }) as Response);

let store: ReturnType<typeof memory>;
beforeEach(() => {
  store = memory();
  vi.stubGlobal('localStorage', store);
});
afterEach(() => {
  vi.unstubAllGlobals();
});

test('the board: its rows, best first', async () => {
  const rows = [
    { by: 'ABC', ticks: 900, at: 5 },
    { by: '???', ticks: 800, at: 6 },
  ];
  const f = answering({ rows });
  vi.stubGlobal('fetch', f);
  expect(await fetchArcadeBoard()).toEqual(rows);
  expect(String(f.mock.calls[0]?.[0])).toMatch(/\/arcade\/board$/);
});

test("the board is revalidated, never the browser's copy (a run just ranked shows at once)", async () => {
  const f = answering({ rows: [] });
  vi.stubGlobal('fetch', f);
  await fetchArcadeBoard();
  expect(f.mock.calls[0]?.[1]?.cache).toBe('no-cache');
});

test('the board: null on a malformed body, a refusal or a failure', async () => {
  vi.stubGlobal('fetch', answering({ nope: 1 }));
  expect(await fetchArcadeBoard()).toBeNull();
  vi.stubGlobal('fetch', answering({ rows: [{ by: 'A', ticks: 'x', at: 1 }] }));
  expect(await fetchArcadeBoard()).toBeNull();
  vi.stubGlobal('fetch', answering({ rows: [] }, false));
  expect(await fetchArcadeBoard()).toBeNull();
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Promise.reject(new Error('offline'))),
  );
  expect(await fetchArcadeBoard()).toBeNull();
});

test('a submission is posted as JSON; an accepted answer is remembered', async () => {
  const f = answering({ ok: true, rank: 3, ticks: 700, at: 42 });
  vi.stubGlobal('fetch', f);
  expect(await submitArcade(sub)).toEqual({ ok: true, rank: 3, ticks: 700, at: 42 });
  const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
  expect(url).toMatch(/\/arcade\/submit$/);
  expect(init.method).toBe('POST');
  expect(JSON.parse(init.body as string)).toEqual(sub);
  expect(lastArcadeRanked(store)).toEqual({ ticks: 700, at: 42 });
});

test('a refusal is returned and remembers nothing', async () => {
  vi.stubGlobal('fetch', answering({ ok: false, reason: 'not-ranked' }, false));
  expect(await submitArcade(sub)).toEqual({ ok: false, reason: 'not-ranked' });
  expect(lastArcadeRanked(store)).toBeNull();
});

test("'network' where no usable answer came", async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Promise.reject(new Error('offline'))),
  );
  expect(await submitArcade(sub)).toBe('network');
  vi.stubGlobal('fetch', answering('junk'));
  expect(await submitArcade(sub)).toBe('network');
  vi.stubGlobal('fetch', answering({ ok: true, rank: 1 }));
  expect(await submitArcade(sub)).toBe('network');
  expect(lastArcadeRanked(store)).toBeNull();
});

test('a malformed stored last run is null', () => {
  store.setItem(ARCADE_MINE_KEY, '{"ticks":"x","at":1}');
  expect(lastArcadeRanked(store)).toBeNull();
  store.setItem(ARCADE_MINE_KEY, 'not json');
  expect(lastArcadeRanked(store)).toBeNull();
  expect(lastArcadeRanked(null)).toBeNull();
});
