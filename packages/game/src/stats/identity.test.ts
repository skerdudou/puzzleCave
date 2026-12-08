import { expect, test } from 'vitest';
import { defaultSave } from '../save';
import {
  ensureStats,
  mergeStats,
  newStatsId,
  optIn,
  optOut,
  renewOnErase,
  sanitiseStats,
  splitStats,
} from './identity';

test('newStatsId gives 22 base64url chars', () => {
  const id = newStatsId();
  expect(id).toMatch(/^[A-Za-z0-9_-]{22}$/);
  expect(newStatsId()).not.toBe(id);
  expect(newStatsId(() => new Uint8Array(16))).toBe('AAAAAAAAAAAAAAAAAAAAAA');
});

test('ensureStats creates once and keeps it', () => {
  const d = defaultSave();
  const a = ensureStats(d, 100);
  expect(a.id).toHaveLength(22);
  expect(a.since).toBe(100);
  // not a decision of the player: any explicit one (an opt-out, an opt-in, an erase) on another
  // device wins the cloud merge over it
  expect(a.changed).toBe(0);
  expect(d.stats).toBe(a);
  expect(ensureStats(d, 200)).toBe(a);
  expect(a.changed).toBe(0);
});

test('optOut nulls the id and returns the old one', () => {
  const d = defaultSave();
  const old = ensureStats(d, 100).id;
  expect(optOut(d, 300)).toBe(old);
  expect(d.stats).toMatchObject({ id: null, since: 100, changed: 300 });
  expect(optOut(d, 400)).toBeNull();
});

test('an id created at boot loses the merge to an earlier opt-out elsewhere', () => {
  const here = defaultSave();
  ensureStats(here, 500);
  const there = defaultSave();
  ensureStats(there, 50);
  optOut(there, 100);
  expect(mergeStats(here.stats, there.stats)?.id).toBeNull();
  expect(mergeStats(there.stats, here.stats)?.id).toBeNull();
});

test('optIn draws a new id', () => {
  const d = defaultSave();
  const old = ensureStats(d, 100).id;
  optOut(d, 200);
  optIn(d, 500);
  expect(d.stats?.id).toHaveLength(22);
  expect(d.stats?.id).not.toBe(old);
  expect(d.stats).toMatchObject({ since: 500, changed: 500 });
});

test('renewOnErase keeps an opt-out', () => {
  const d = defaultSave();
  const old = ensureStats(d, 100).id;
  renewOnErase(d, 200);
  expect(d.stats?.id).toHaveLength(22);
  expect(d.stats?.id).not.toBe(old);
  expect(d.stats).toMatchObject({ since: 200, changed: 200 });
  optOut(d, 300);
  renewOnErase(d, 400);
  expect(d.stats).toMatchObject({ id: null, changed: 300 });
});

test('mergeStats: the newer changed wins, an opt-out included', () => {
  const a = { id: 'A'.repeat(22), since: 1, changed: 10 };
  const b = { id: null, since: 1, changed: 20 };
  expect(mergeStats(a, b)).toBe(b);
  expect(mergeStats(b, a)).toBe(b);
  expect(mergeStats(undefined, b)).toBe(b);
  expect(mergeStats(a, undefined)).toBe(a);
  expect(mergeStats(undefined, undefined)).toBeUndefined();
});

test('mergeStats: an equal changed is settled the same on every device (either order)', () => {
  // two ids drawn at boot (changed 0): the smaller id wins
  const a = { id: 'A'.repeat(22), since: 5, changed: 0 };
  const c = { id: 'C'.repeat(22), since: 1, changed: 0 };
  expect(mergeStats(a, c)).toBe(a);
  expect(mergeStats(c, a)).toBe(a);
  // an opt-out wins a tie
  const out = { id: null, since: 1, changed: 0 };
  expect(mergeStats(a, out)).toBe(out);
  expect(mergeStats(out, a)).toBe(out);
  // the same id: either side (equal values)
  expect(mergeStats(a, { ...a })).toEqual(a);
});

test('sanitiseStats keeps a split mark, drops anything else in its place', () => {
  const id = 'A'.repeat(22);
  expect(sanitiseStats({ id, since: 1, changed: -1, split: true })).toEqual({
    id,
    since: 1,
    changed: -1,
    split: true,
  });
  expect(sanitiseStats({ id, since: 1, changed: 2, split: 'yes' })).toEqual({
    id,
    since: 1,
    changed: 2,
  });
});

test('the merge carries the whole winning identity, its split mark included', () => {
  const split = { id: 'A'.repeat(22), since: 1, changed: 5, split: true as const };
  const shared = { id: 'B'.repeat(22), since: 1, changed: 3 };
  expect(mergeStats(split, shared)).toBe(split);
  expect(mergeStats(shared, split)).toBe(split);
});

test('splitStats draws a temporary split id that loses the merge', () => {
  const d = defaultSave();
  const shared = { id: 'B'.repeat(22), since: 1, changed: 0 };
  d.stats = { ...shared };
  splitStats(d, 500);
  expect(d.stats.id).toMatch(/^[A-Za-z0-9_-]{22}$/);
  expect(d.stats.id).not.toBe(shared.id);
  expect(d.stats).toMatchObject({ since: 500, changed: -1, split: true });
  // a reconnect: the shared id wins, either side
  expect(mergeStats(d.stats, shared)).toBe(shared);
  expect(mergeStats(shared, d.stats)).toBe(shared);
});

test('split keeps an opt-out', () => {
  const d = defaultSave();
  d.stats = { id: null, since: 1, changed: 7 };
  splitStats(d, 500);
  expect(d.stats).toEqual({ id: null, since: 1, changed: 7 });
});
