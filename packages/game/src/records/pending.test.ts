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
  p.add(sub('UU'));
  const answer = { ok: true as const, moves: 2, rank: 3, record: false, at: 777 };
  await p.flush(async () => answer);
  expect(onAccepted).toHaveBeenCalledWith(sub('UU'), answer);
  expect(onSent).toHaveBeenCalledWith('a', 777);
  onAccepted.mockClear();
  onSent.mockClear();
  p.add(sub('UU'));
  await p.flush(async () => ({ ok: false, reason: 'not-ranked' }));
  expect(onAccepted).not.toHaveBeenCalled();
  expect(onSent).not.toHaveBeenCalled();
});
