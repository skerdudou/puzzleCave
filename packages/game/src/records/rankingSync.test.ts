import { expect, test, vi } from 'vitest';
import { defaultSave, type SaveData } from '../save';
import type { RankingIdentity } from './identity';
import { makeRankingSync, rankingChanges, type SyncOp } from './rankingSync';

const A = 'A'.repeat(22);
const B = 'B'.repeat(22);
const C = 'C'.repeat(22);
function memory() {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
  };
}
const save = (ranking?: RankingIdentity, trigram?: string): SaveData => ({
  ...defaultSave(),
  ...(ranking && { ranking }),
  ...(trigram && { trigram }),
});
const ok = vi.fn(async (_op: SyncOp) => 'ok' as const);

test('the queue is sent in order, then cleared', async () => {
  const send = vi.fn(async (_op: SyncOp) => 'ok' as const);
  const s = makeRankingSync(memory(), 'k', send);
  s.queueAdopt(B, A);
  s.queueRename(A, 'ABC');
  s.queueForget(C);
  await s.flush();
  expect(send.mock.calls.map(([op]) => op)).toEqual([
    { kind: 'adopt', from: B, to: A },
    { kind: 'rename', id: A, by: 'ABC' },
    { kind: 'forget', id: C },
  ]);
  expect(s.take()).toEqual([]);
});

test('one pending rename per id (the latest, last); a forget drops the renames of its id', () => {
  const s = makeRankingSync(memory(), 'k', ok);
  s.queueRename(A, 'ABC');
  s.queueAdopt(B, A);
  s.queueRename(A, '???');
  expect(s.take()).toEqual([
    { kind: 'adopt', from: B, to: A },
    { kind: 'rename', id: A, by: '???' },
  ]);
  s.queueForget(A);
  s.queueForget(A);
  expect(s.take()).toEqual([
    { kind: 'adopt', from: B, to: A },
    { kind: 'forget', id: A },
  ]);
});

test('a network failure stops the flush and keeps everything for later', async () => {
  const s = makeRankingSync(memory(), 'k', async () => 'retry');
  s.queueRename(A, 'ABC');
  s.queueForget(B);
  await s.flush();
  expect(s.take()).toHaveLength(2);
  const send = vi.fn(async (_op: SyncOp) => 'ok' as const);
  const later = makeRankingSync(memory(), 'k', send);
  later.queueRename(A, 'ABC');
  await later.flush();
  expect(later.take()).toEqual([]);
});

test('a refused call is dropped and the rest goes on; a throwing send is a retry', async () => {
  const answers: ('drop' | 'ok')[] = ['drop', 'ok'];
  const s = makeRankingSync(memory(), 'k', async () => answers.shift()!);
  s.queueRename(A, 'KKK');
  s.queueForget(B);
  await s.flush();
  expect(s.take()).toEqual([]);

  const t = makeRankingSync(memory(), 'k', async () => {
    throw new Error('boom');
  });
  t.queueForget(B);
  await t.flush();
  expect(t.take()).toEqual([{ kind: 'forget', id: B }]);
});

test('the queue persists across instances; null storage does not', () => {
  const kv = memory();
  makeRankingSync(kv, 'k', ok).queueForget(A);
  expect(makeRankingSync(kv, 'k', ok).take()).toEqual([{ kind: 'forget', id: A }]);
  kv.setItem('k', JSON.stringify({ ops: [{ kind: 'rename', id: 'short', by: 'ABC' }, null] }));
  expect(makeRankingSync(kv, 'k', ok).take()).toEqual([]);
  makeRankingSync(null, 'k', ok).queueForget(A);
  expect(makeRankingSync(null, 'k', ok).take()).toEqual([]);
});

test('followRankingId: the first look only remembers the id', () => {
  const s = makeRankingSync(memory(), 'k', ok);
  s.follow(save({ choice: 'anonymous', id: A, changed: 1 }));
  s.follow(save({ choice: 'anonymous', id: A, changed: 1 }));
  expect(s.take()).toEqual([]);
});

test('followRankingId: a changed id queues one adopt (and the current signature)', () => {
  const kv = memory();
  makeRankingSync(kv, 'k', ok).follow(save({ choice: 'anonymous', id: A, changed: 1 }));
  // a later launch, the cloud merge having picked the other device's id
  const s = makeRankingSync(kv, 'k', ok);
  const merged = save({ choice: 'initials', id: B, changed: 2 }, 'J.P');
  s.follow(merged);
  s.follow(merged);
  expect(s.take()).toEqual([
    { kind: 'adopt', from: A, to: B },
    { kind: 'rename', id: B, by: 'J.P' },
  ]);
});

test('followRankingId: an id gone (left the ranking) queues its forget; a new one nothing', () => {
  const s = makeRankingSync(memory(), 'k', ok);
  s.follow(save({ choice: 'anonymous', id: A, changed: 1 }));
  s.follow(save({ choice: 'off', id: null, changed: 2 }));
  expect(s.take()).toEqual([{ kind: 'forget', id: A }]);
  s.follow(save({ choice: 'anonymous', id: B, changed: 3 }));
  expect(s.take()).toEqual([{ kind: 'forget', id: A }]);
});

test('followRankingId: the id back (left offline, then a merge brought it back): its forget dropped', () => {
  const s = makeRankingSync(memory(), 'k', ok);
  s.follow(save({ choice: 'anonymous', id: A, changed: 1 }));
  s.queueForget(C);
  // left the ranking offline: the forget waits
  s.follow(save({ choice: 'off', id: null, changed: 2 }));
  expect(s.take()).toEqual([
    { kind: 'forget', id: C },
    { kind: 'forget', id: A },
  ]);
  // another device's newer choice, still taking part with the same id: A's entries kept
  s.follow(save({ choice: 'initials', id: A, changed: 3 }, 'J.P'));
  expect(s.take()).toEqual([{ kind: 'forget', id: C }]);
});

test('followRankingId: a save without the field (an old file) says nothing, the id seen stays', () => {
  const s = makeRankingSync(memory(), 'k', ok);
  s.follow(save({ choice: 'anonymous', id: A, changed: 1 }));
  s.follow(save());
  expect(s.take()).toEqual([]);
  // the id seen is still A: a later id is an adoption of A's entries
  s.follow(save({ choice: 'anonymous', id: B, changed: 2 }));
  expect(s.take()).toEqual([
    { kind: 'adopt', from: A, to: B },
    { kind: 'rename', id: B, by: '???' },
  ]);
});

test('flushes overlapping: each op sent once, what is queued meanwhile sent too', async () => {
  let release = () => {};
  const send = vi.fn(
    (op: SyncOp) =>
      new Promise<'ok'>((res) => {
        if (op.kind === 'forget' && op.id === A) release = () => res('ok');
        else res('ok');
      }),
  );
  const s = makeRankingSync(memory(), 'k', send);
  s.queueForget(A);
  const first = s.flush();
  const second = s.flush();
  s.queueForget(B);
  release();
  await Promise.all([first, second]);
  expect(send.mock.calls.map(([op]) => op)).toEqual([
    { kind: 'forget', id: A },
    { kind: 'forget', id: B },
  ]);
  expect(s.take()).toEqual([]);
});

test('rankingChanges: a first choice draws an id and queues nothing', () => {
  const d = save();
  expect(rankingChanges(d, 'initials', 'ABC', 5)).toEqual([]);
  expect(d.ranking).toMatchObject({ choice: 'initials', changed: 5 });
  expect(d.ranking?.id).toMatch(/^[A-Za-z0-9_-]{22}$/);
  expect(d.trigram).toBe('ABC');
});

test('rankingChanges: new initials, or initials to anonymous and back, rename the entries', () => {
  const d = save({ choice: 'initials', id: A, changed: 1 }, 'ABC');
  expect(rankingChanges(d, 'initials', 'XYZ', 2)).toEqual([{ kind: 'rename', id: A, by: 'XYZ' }]);
  expect(d.trigram).toBe('XYZ');
  expect(rankingChanges(d, 'anonymous', undefined, 3)).toEqual([
    { kind: 'rename', id: A, by: '???' },
  ]);
  expect(d.ranking).toEqual({ choice: 'anonymous', id: A, changed: 3 });
  expect(rankingChanges(d, 'initials', undefined, 4)).toEqual([
    { kind: 'rename', id: A, by: 'XYZ' },
  ]);
  // the same signature again: nothing to send
  expect(rankingChanges(d, 'initials', 'XYZ', 5)).toEqual([]);
});

test('rankingChanges: leaving forgets the old id; leaving again nothing', () => {
  const d = save({ choice: 'anonymous', id: A, changed: 1 });
  expect(rankingChanges(d, 'off', undefined, 2)).toEqual([{ kind: 'forget', id: A }]);
  expect(d.ranking).toEqual({ choice: 'off', id: null, changed: 2 });
  expect(rankingChanges(d, 'off', undefined, 3)).toEqual([]);
  // back in: a new id, nothing of the old one to rename
  expect(rankingChanges(d, 'anonymous', undefined, 4)).toEqual([]);
  expect(d.ranking?.id).toMatch(/^[A-Za-z0-9_-]{22}$/);
  expect(d.ranking?.id).not.toBe(A);
});
