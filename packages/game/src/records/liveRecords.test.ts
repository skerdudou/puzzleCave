import { afterEach, expect, test, vi } from 'vitest';
// the default instances read the Vite-only virtual:levels (no plugin in the root vitest config)
vi.mock('virtual:levels', () => ({ best: {}, bestBy: {} }));
vi.mock('../levels', () => ({ levelById: () => ({}), isRanked: () => true }));

import { makeLiveRecords, makeEffectiveRecord, makeEntersRanking } from './liveRecords';

const fpOf = (id: string) => `fp-${id}`;
const live = (
  moves: number,
  by: string | null,
  fp = 'fp-a',
  cutoff: number | null = null,
  count = 3,
) => ({
  top: { moves, by },
  cutoff,
  count,
  fp,
});

test('built-in record only: no author', () => {
  const eff = makeEffectiveRecord({ a: 20 }, {}, fpOf, () => ({}));
  expect(eff('a')).toEqual({ moves: 20, by: undefined });
  expect(eff('zz')).toBeUndefined();
});

test('bestBy gives the built-in author', () => {
  const eff = makeEffectiveRecord({ a: 20 }, { a: 'ABC' }, fpOf, () => ({}));
  expect(eff('a')).toEqual({ moves: 20, by: 'ABC' });
});

test('a lower live entry wins; a higher one does not', () => {
  const low = makeEffectiveRecord({ a: 20 }, {}, fpOf, () => ({ a: live(18, 'XYZ') }));
  expect(low('a')).toEqual({ moves: 18, by: 'XYZ' });
  const high = makeEffectiveRecord({ a: 20 }, {}, fpOf, () => ({ a: live(25, 'XYZ') }));
  expect(high('a')).toEqual({ moves: 20, by: undefined });
});

test('a live entry with a wrong fp is ignored', () => {
  const eff = makeEffectiveRecord({ a: 20 }, {}, fpOf, () => ({ a: live(10, 'XYZ', 'old') }));
  expect(eff('a')).toEqual({ moves: 20, by: undefined });
});

test('an equal live entry gives the live author', () => {
  const eff = makeEffectiveRecord({ a: 20 }, { a: 'ABC' }, fpOf, () => ({ a: live(20, 'XYZ') }));
  expect(eff('a')).toEqual({ moves: 20, by: 'XYZ' });
});

test('a live entry alone (no built-in record) counts', () => {
  const eff = makeEffectiveRecord({}, {}, fpOf, () => ({ a: live(9, 'XYZ') }));
  expect(eff('a')).toEqual({ moves: 9, by: 'XYZ' });
});

function memory() {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
  };
}

afterEach(() => vi.unstubAllGlobals());

test('refresh: fetch rejecting resolves and leaves the cache unchanged', async () => {
  const lr = makeLiveRecords(memory(), 'k');
  await lr.refresh(async () => ({ a: live(5, 'ABC') }));
  const fetchBest = vi.fn().mockRejectedValue(new Error('offline'));
  await expect(lr.refresh(fetchBest)).resolves.toBeUndefined();
  expect(lr.table()).toEqual({ a: live(5, 'ABC') });
});

test('refresh: a null answer (timeout) leaves the cache unchanged', async () => {
  const lr = makeLiveRecords(memory(), 'k');
  await lr.refresh(async () => ({ a: live(5, 'ABC') }));
  await lr.refresh(async () => null);
  expect(lr.table()).toEqual({ a: live(5, 'ABC') });
});

test('refresh: success replaces the cache and persists it', async () => {
  const st = memory();
  const lr = makeLiveRecords(st, 'k');
  await lr.refresh(async () => ({ a: live(5, 'ABC') }));
  await lr.refresh(async () => ({ b: live(7, 'XYZ') }));
  expect(lr.table()).toEqual({ b: live(7, 'XYZ') });
  expect(makeLiveRecords(st, 'k').table()).toEqual({ b: live(7, 'XYZ') });
});

test('no storage: memory only, nothing shared across instances', async () => {
  const lr = makeLiveRecords(null, 'k');
  await lr.refresh(async () => ({ a: live(5, 'ABC') }));
  expect(lr.table()).toEqual({ a: live(5, 'ABC') });
  expect(makeLiveRecords(null, 'k').table()).toEqual({});
});

test('fetchBest swallows a rejecting fetch and a hang past the timeout', async () => {
  const { fetchBest } = await import('./api');
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('x')));
  expect(await fetchBest(50)).toBeNull();
  vi.stubGlobal(
    'fetch',
    vi.fn(
      (_u: string, init: { signal: AbortSignal }) =>
        new Promise((_r, rej) => {
          init.signal.addEventListener('abort', () => rej(new Error('aborted')));
        }),
    ),
  );
  expect(await fetchBest(20)).toBeNull();
});

test('malformed live entries are dropped: from a cached table and from fetchBest', async () => {
  const bad = {
    a: { top: { moves: '5', by: 'ABC' }, cutoff: null, count: 1, fp: 'fp-a' },
    b: { top: { moves: 0, by: 'ABC' }, cutoff: null, count: 1, fp: 'fp-b' },
    c: { top: { moves: 5, by: 7 }, cutoff: null, count: 1, fp: 'fp-c' },
    d: { top: { moves: 5, by: 'ABC' }, cutoff: null, count: 1 },
    e: null,
    g: { top: { moves: 5, by: 'ABC' }, cutoff: 'x', count: 1, fp: 'fp-g' },
    h: { moves: 5, by: 'ABC', at: 1, fp: 'fp-h' },
    i: { top: { moves: 5, by: 'ABC' }, cutoff: null, count: -1, fp: 'fp-i' },
    f: { top: { moves: 5, by: null }, cutoff: 8, count: 10, fp: 'fp-f' },
    // an uncredited saved solution: the record, no listed row
    z: { top: { moves: 5, by: null }, cutoff: null, count: 0, fp: 'fp-z' },
  };
  const st = memory();
  st.setItem('k', JSON.stringify(bad));
  const lr = makeLiveRecords(st, 'k');
  expect(Object.keys(lr.table())).toEqual(['f', 'z']);
  const eff = makeEffectiveRecord({ a: 20 }, {}, fpOf, lr.table);
  expect(eff('a')).toEqual({ moves: 20, by: undefined });
  const { fetchBest } = await import('./api');
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => bad }));
  expect(Object.keys((await fetchBest(50))!)).toEqual(['f', 'z']);
});
