import { afterEach, expect, test, vi } from 'vitest';
// the default instances read the Vite-only virtual:levels (no plugin in the root vitest config)
vi.mock('virtual:levels', () => ({ best: {}, bestBy: {} }));
vi.mock('../levels', () => ({ levelById: () => ({}), isRanked: () => true }));

import { makeEffectiveRecord, makeEntersRanking, makeLiveRecords } from './liveRecords';
import { makeSent } from './sent';
import { defaultSave, parseSave, SENT_MAX, type SaveData } from '../save';

const fpOf = (id: string) => `fp-${id}`;
const live = (
  moves: number,
  by: string | null,
  fp = 'fp-a',
  cutoff: number | null = null,
  count = 3,
) => ({ top: { moves, by }, cutoff, count, fp });

afterEach(() => vi.unstubAllGlobals());

test('a null author is shown as no author', () => {
  const eff = makeEffectiveRecord({ a: 20 }, { a: 'ABC' }, fpOf, () => ({ a: live(18, null) }));
  expect(eff('a')).toEqual({ moves: 18, by: undefined });
});

const enters = (
  table: Record<string, ReturnType<typeof live>>,
  builtIn: Record<string, number> = { a: 20 },
) =>
  makeEntersRanking(
    builtIn,
    fpOf,
    () => table,
    (id) => id !== 'plain',
  );

test('entersRanking: a level without ranking is undefined', () => {
  expect(enters({}, { plain: 20 })('plain', 5)).toBeUndefined();
});

test('entersRanking: without live data, only a run below the built-in record', () => {
  const e = enters({});
  expect(e('a', 19)).toEqual({ record: true });
  expect(e('a', 20)).toBeUndefined();
  expect(e('a', 99)).toBeUndefined();
  expect(enters({}, {})('a', 5)).toBeUndefined();
});

test('entersRanking: a live entry with another fp is as no live data', () => {
  const e = enters({ a: live(10, 'X', 'old', 12) });
  expect(e('a', 25)).toBeUndefined();
  expect(e('a', 19)).toEqual({ record: true });
});

test('entersRanking: below the cutoff enters, at or above does not; record is below top', () => {
  const e = enters({ a: live(10, 'X', 'fp-a', 14) });
  expect(e('a', 13)).toEqual({ record: false });
  expect(e('a', 14)).toBeUndefined();
  expect(e('a', 30)).toBeUndefined();
  expect(e('a', 9)).toEqual({ record: true });
  expect(e('a', 10)).toEqual({ record: false });
});

test('entersRanking: a ranking not full (no cutoff) takes any run', () => {
  expect(enters({ a: live(10, 'X') })('a', 50)).toEqual({ record: false });
});

test('applyAccepted: a record becomes the top, count + 1, no cached entry: one entry', () => {
  const lr = makeLiveRecords(null, 'k');
  lr.applyAccepted('a', 'fp-a', 'ABC', 7, true);
  expect(lr.table().a).toEqual(live(7, 'ABC', 'fp-a', null, 1));
  lr.applyAccepted('a', 'fp-a', '???', 6, true);
  expect(lr.table().a).toEqual(live(6, '???', 'fp-a', null, 2));
});

test('applyAccepted: keeps the cutoff, caps the count, ignores a non-record', async () => {
  const lr = makeLiveRecords(null, 'k');
  await lr.refresh(async () => ({ a: live(10, 'X', 'fp-a', 14, 9) }));
  lr.applyAccepted('a', 'fp-a', 'ABC', 12, false);
  expect(lr.table().a).toEqual(live(10, 'X', 'fp-a', 14, 9));
  lr.applyAccepted('a', 'fp-a', 'ABC', 9, true);
  expect(lr.table().a).toEqual(live(9, 'ABC', 'fp-a', 14, 10));
  lr.applyAccepted('a', 'fp-a', 'ABC', 8, true);
  expect(lr.table().a).toEqual(live(8, 'ABC', 'fp-a', 14, 10));
});

test('applyAccepted: another layout is replaced by a one-entry ranking', async () => {
  const lr = makeLiveRecords(null, 'k');
  await lr.refresh(async () => ({ a: live(10, 'X', 'old', 14, 9) }));
  lr.applyAccepted('a', 'fp-a', 'ABC', 8, true);
  expect(lr.table().a).toEqual(live(8, 'ABC', 'fp-a', null, 1));
});

test('fetchBoard: valid rows kept, bad ones dropped, failures give null', async () => {
  const { fetchBoard } = await import('./api');
  const rows = [
    { rank: 1, moves: 5, by: 'ABC', at: 10, mode: 'normal' },
    { rank: 2, moves: 6, by: null, at: null, mode: 'master' },
    { rank: 3, moves: '7', by: 'X', at: 1, mode: 'normal' },
    { rank: 4, moves: 8, by: 'X', at: 1, mode: 'weird' },
    null,
  ];
  const f = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ entries: rows }) });
  vi.stubGlobal('fetch', f);
  expect(await fetchBoard('pc-01', 50)).toEqual([rows[0], rows[1]]);
  expect(f.mock.calls[0]![0]).toContain('/board?level=pc-01');
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false }));
  expect(await fetchBoard('pc-01', 50)).toBeNull();
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({}) }));
  expect(await fetchBoard('pc-01', 50)).toBeNull();
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('x')));
  expect(await fetchBoard('pc-01', 50)).toBeNull();
});

test('submitRecord: an accepted answer without its date is unusable (network)', async () => {
  const { submitRecord } = await import('./api');
  const s = { level: 'a', mode: 'normal' as const, moves: 'U', by: 'ABC', fp: 'x' };
  const reply = (body: unknown) =>
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ json: async () => body }));
  reply({ ok: true, moves: 1, rank: 1, record: false });
  expect(await submitRecord(s, 50)).toBe('network');
  const good = { ok: true, moves: 1, rank: 1, record: false, at: 5 };
  reply(good);
  expect(await submitRecord(s, 50)).toEqual(good);
});

test('markSent / sentByMe use the save and persist through the callback', () => {
  const d: SaveData = defaultSave();
  const persist = vi.fn();
  const s = makeSent(() => d, persist);
  expect(s.sentByMe('a', 5)).toBe(false);
  s.markSent('a', 5);
  expect(persist).toHaveBeenCalledTimes(1);
  expect(s.sentByMe('a', 5)).toBe(true);
  expect(s.sentByMe('a', 6)).toBe(false);
  expect(s.sentByMe('b', 5)).toBe(false);
});

test('markSent keeps the newest 200', () => {
  const d: SaveData = defaultSave();
  const s = makeSent(
    () => d,
    () => {},
  );
  for (let i = 0; i < SENT_MAX + 5; i++) s.markSent(`l${i}`, i + 1);
  expect(d.sent).toHaveLength(SENT_MAX);
  expect(s.sentByMe('l0', 1)).toBe(false);
  expect(s.sentByMe('l4', 5)).toBe(false);
  expect(s.sentByMe('l5', 6)).toBe(true);
  expect(s.sentByMe(`l${SENT_MAX + 4}`, SENT_MAX + 5)).toBe(true);
});

test('markSent keeps one entry per level: the new one replaces the earlier', () => {
  const d: SaveData = defaultSave();
  const s = makeSent(
    () => d,
    () => {},
  );
  s.markSent('a', 1);
  s.markSent('b', 2);
  s.markSent('a', 3);
  expect(d.sent).toEqual([
    { level: 'b', at: 2 },
    { level: 'a', at: 3 },
  ]);
  expect(s.sentByMe('a', 1)).toBe(false);
  expect(s.sentByMe('a', 3)).toBe(true);
});

test('save: sent is sanitised (malformed dropped, capped, absent when empty)', () => {
  const load = (sent: unknown) => parseSave(JSON.stringify({ ...defaultSave(), sent }));
  expect(load([{ level: 'a', at: 1 }, { level: 2, at: 1 }, null, { level: 'b' }]).sent).toEqual([
    { level: 'a', at: 1 },
  ]);
  expect(load('x').sent).toBeUndefined();
  expect(load([]).sent).toBeUndefined();
  const many = Array.from({ length: 300 }, (_, i) => ({ level: 'a', at: i + 1 }));
  const kept = load(many).sent!;
  expect(kept).toHaveLength(SENT_MAX);
  expect(kept[0]!.at).toBe(101);
  expect('sent' in parseSave(JSON.stringify(defaultSave()))).toBe(false);
});
