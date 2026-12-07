import { expect, test, vi } from 'vitest';
// the default instances read the Vite-only virtual:levels (no plugin in the root vitest config)
vi.mock('virtual:levels', () => ({ best: {}, bestBy: {} }));
vi.mock('../levels', () => ({ levelById: () => ({}), isRanked: () => true }));

import { makePending } from './pending';
import type { Submission } from './api';

const sub = (moves: string, level = 'a', fp = 'fp-a'): Submission => ({
  level,
  mode: 'normal',
  moves,
  by: 'ABC',
  fp,
});
const fpOf = (id: string) => `fp-${id}`;
function memory() {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
  };
}

test('two adds for one level keep the shorter', () => {
  const p = makePending(memory(), 'k', fpOf);
  p.add(sub('UUUU'));
  p.add(sub('UU'));
  p.add(sub('UUU'));
  expect(p.take().map((s) => s.moves)).toEqual(['UU']);
});

test('malformed stored entries are dropped at load', () => {
  const kv = memory();
  const good = sub('UDLR');
  kv.setItem(
    'k',
    JSON.stringify([
      good,
      null,
      'x',
      { ...good, level: 5 },
      { ...good, mode: 'fast' },
      { ...good, moves: 'UDX' },
      { ...good, moves: '' },
      { ...good, by: null },
      { ...good, fp: undefined },
    ]),
  );
  expect(makePending(kv, 'k', fpOf).take()).toEqual([good]);
  kv.setItem('k', JSON.stringify({ not: 'a list' }));
  expect(makePending(kv, 'k', fpOf).take()).toEqual([]);
});

test.each([
  ['version', 1],
  ['network', 1],
  ['unknown-level', 1],
  ['server', 1],
  ['not-ranked', 0],
  ['no-ranking', 0],
])('flush with %s keeps %i entries', async (answer, kept) => {
  const p = makePending(memory(), 'k', fpOf);
  p.add(sub('UU'));
  const send = vi
    .fn()
    .mockResolvedValue(answer === 'network' ? 'network' : { ok: false, reason: answer });
  await p.flush(send);
  expect(send).toHaveBeenCalledTimes(1);
  expect(p.take()).toHaveLength(kept);
});

test('flush with ok removes the entry', async () => {
  const p = makePending(memory(), 'k', fpOf);
  p.add(sub('UU'));
  await p.flush(async () => ({ ok: true, moves: 2, rank: 1, record: true, at: 111 }));
  expect(p.take()).toEqual([]);
});

test('an entry whose fp no longer matches is dropped without send', async () => {
  const p = makePending(memory(), 'k', fpOf);
  p.add(sub('UU', 'a', 'old'));
  const send = vi.fn();
  await p.flush(send);
  expect(send).not.toHaveBeenCalled();
  expect(p.take()).toEqual([]);
});

test('flush survives a send that throws, keeping the entry', async () => {
  const p = makePending(memory(), 'k', fpOf);
  p.add(sub('UU'));
  await p.flush(async () => {
    throw new Error('boom');
  });
  expect(p.take()).toHaveLength(1);
});

test('storage persists across instances; null storage does not', () => {
  const st = memory();
  makePending(st, 'k', fpOf).add(sub('UU'));
  expect(makePending(st, 'k', fpOf).take()).toHaveLength(1);
  makePending(null, 'k', fpOf).add(sub('UU'));
  expect(makePending(null, 'k', fpOf).take()).toEqual([]);
});

test('an accepted entry is handed to onAccepted and marked as sent; a refusal is not', async () => {
  const onAccepted = vi.fn();
  const onSent = vi.fn();
  const p = makePending(memory(), 'k', fpOf, onAccepted, onSent);
  p.add(signed('UU'));
  const answer = { ok: true as const, moves: 2, rank: 3, record: false, at: 777 };
  await p.flush(async () => answer);
  expect(onAccepted).toHaveBeenCalledWith(signed('UU'), answer);
  expect(onSent).toHaveBeenCalledWith('a', 777);
  onAccepted.mockClear();
  onSent.mockClear();
  p.add(sub('UU'));
  await p.flush(async () => ({ ok: false, reason: 'not-ranked' }));
  expect(onAccepted).not.toHaveBeenCalled();
  expect(onSent).not.toHaveBeenCalled();
});

const ID = 'A'.repeat(22);
const OTHER = 'B'.repeat(22);
const signed = (moves: string, id = ID): Submission => ({ ...sub(moves), id });
const unsigned = (moves: string, level = 'a'): Submission => ({
  level,
  mode: 'normal',
  moves,
  fp: `fp-${level}`,
});

test('stored entries may carry an id (with a signature) or neither', () => {
  const kv = memory();
  kv.setItem(
    'k',
    JSON.stringify([
      signed('UU'),
      unsigned('UD', 'b'),
      { ...signed('UL'), level: 'c', id: 'short' },
      { ...signed('UR'), level: 'd', by: undefined },
    ]),
  );
  expect(makePending(kv, 'k', fpOf).take()).toEqual([signed('UU'), unsigned('UD', 'b')]);
});

test("an entry of another ranking id than the save's (or of none) is dropped unsent", async () => {
  let current: string | null = OTHER;
  const p = makePending(memory(), 'k', fpOf, undefined, undefined, () => current);
  p.add(signed('UU'));
  p.add(unsigned('UD', 'b'));
  const send = vi.fn().mockResolvedValue('network');
  await p.flush(send);
  // the id-less record is still worth sending; the other id's entry is gone
  expect(send).toHaveBeenCalledTimes(1);
  expect(send.mock.calls[0]![0]).toMatchObject({ level: 'b' });
  expect(p.take().map((s) => s.level)).toEqual(['b']);

  p.add(signed('UU'));
  current = null;
  await p.flush(send);
  expect(p.take().map((s) => s.level)).toEqual(['b']);

  p.add(signed('UU'));
  current = ID;
  send.mockClear();
  await p.flush(send);
  expect(send).toHaveBeenCalledTimes(2);
});

test.each([
  ['origin', 1],
  ['not-better', 0],
])('flush with %s keeps %i entries', async (reason, kept) => {
  const p = makePending(memory(), 'k', fpOf);
  p.add(signed('UU'));
  await p.flush(async () => ({ ok: false, reason }) as never);
  expect(p.take()).toHaveLength(kept);
});

test('an accepted record sent without an id is neither the live record nor an own entry', async () => {
  const onAccepted = vi.fn();
  const onSent = vi.fn();
  const p = makePending(memory(), 'k', fpOf, onAccepted, onSent);
  p.add(unsigned('UU'));
  await p.flush(async () => ({ ok: true, moves: 2, rank: null, record: true, at: 5 }));
  expect(p.take()).toEqual([]);
  expect(onAccepted).not.toHaveBeenCalled();
  expect(onSent).not.toHaveBeenCalled();
});

test("an entry of the save's id is sent with the save's signature now, not the one it was made with", async () => {
  let by = 'NEW';
  const p = makePending(
    memory(),
    'k',
    fpOf,
    undefined,
    undefined,
    () => ID,
    () => by,
  );
  p.add(signed('UU'));
  const send = vi.fn().mockResolvedValue('network');
  await p.flush(send);
  expect(send.mock.calls[0]![0]).toEqual({ ...signed('UU'), by: 'NEW' });
  by = '???';
  await p.flush(send);
  expect(send.mock.calls[1]![0]).toEqual({ ...signed('UU'), by: '???' });
});

test('an id-less entry (one of v1.1.1 too, signed) is sent without a signature', async () => {
  const p = makePending(memory(), 'k', fpOf, undefined, undefined, () => null);
  p.add(sub('UU'));
  const send = vi.fn().mockResolvedValue('network');
  await p.flush(send);
  expect(send.mock.calls[0]![0]).toEqual(unsigned('UU'));
  expect(send.mock.calls[0]![0]).not.toHaveProperty('by');
});

test('an id-less entry no longer strictly below the best known is dropped unsent', async () => {
  const records: Record<string, { moves: number }> = { a: { moves: 2 }, b: { moves: 3 } };
  const p = makePending(
    memory(),
    'k',
    fpOf,
    undefined,
    undefined,
    () => null,
    () => null,
    (level) => records[level],
  );
  p.add(unsigned('UU', 'a')); // equal: dropped
  p.add(unsigned('UU', 'b')); // below: sent
  p.add(unsigned('UUUU', 'c')); // no record known: sent
  const send = vi.fn().mockResolvedValue('network');
  await p.flush(send);
  expect(send.mock.calls.map(([s]) => (s as Submission).level)).toEqual(['b', 'c']);
  expect(p.take().map((s) => s.level)).toEqual(['b', 'c']);
});
