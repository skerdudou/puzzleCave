import { expect, test, vi } from 'vitest';
// the default instances read the Vite-only virtual:levels (no plugin in the root vitest config)
vi.mock('virtual:levels', () => ({ best: {}, bestBy: {} }));
vi.mock('../levels', () => ({ levelById: () => ({}) }));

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

test.each([
  ['version', 1],
  ['network', 1],
  ['unknown-level', 1],
  ['server', 1],
  ['not-better', 0],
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
  await p.flush(async () => ({ ok: true, moves: 2 }));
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

test('an accepted entry is recorded as live at once, with its author and fp', async () => {
  const onAccepted = vi.fn();
  const p = makePending(memory(), 'k', fpOf, onAccepted);
  p.add(sub('UU'));
  await p.flush(async () => ({ ok: true, moves: 2 }));
  expect(onAccepted).toHaveBeenCalledWith('a', {
    moves: 2,
    by: 'ABC',
    at: expect.any(Number),
    fp: 'fp-a',
  });
  onAccepted.mockClear();
  p.add(sub('UU'));
  await p.flush(async () => ({ ok: false, reason: 'not-better' }));
  expect(onAccepted).not.toHaveBeenCalled();
});
