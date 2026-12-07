import { expect, test } from 'vitest';
import { defaultSave, type SaveData } from '../save';
import { ID_SHAPE } from '../stats/identity';
import {
  keepRankingOnImport,
  mergeRanking,
  rankingBy,
  sanitiseRanking,
  setRankingChoice,
  type RankingIdentity,
} from './identity';

const save = (patch: Partial<SaveData> = {}): SaveData => ({ ...defaultSave(), ...patch });
const A = 'A'.repeat(22);
const B = 'B'.repeat(22);

test('choosing initials or anonymous draws an id once; off drops it', () => {
  const d = save();
  expect(setRankingChoice(d, 'anonymous', 10)).toEqual({ oldId: null });
  const id = d.ranking!.id!;
  expect(id).toMatch(ID_SHAPE);
  expect(d.ranking).toEqual({ choice: 'anonymous', id, changed: 10 });

  // initials: the same id
  expect(setRankingChoice(d, 'initials', 20)).toEqual({ oldId: id });
  expect(d.ranking).toEqual({ choice: 'initials', id, changed: 20 });

  // off: no id left, the old one returned (to have the Worker forget it)
  expect(setRankingChoice(d, 'off', 30)).toEqual({ oldId: id });
  expect(d.ranking).toEqual({ choice: 'off', id: null, changed: 30 });

  // back in: a new id
  setRankingChoice(d, 'anonymous', 40);
  expect(d.ranking!.id).toMatch(ID_SHAPE);
  expect(d.ranking!.id).not.toBe(id);
});

test('the same choice again changes nothing', () => {
  const d = save({ ranking: { choice: 'initials', id: A, changed: 5 } });
  expect(setRankingChoice(d, 'initials', 50)).toEqual({ oldId: A });
  expect(d.ranking).toEqual({ choice: 'initials', id: A, changed: 5 });
});

test('rankingBy: the initials, ??? or null', () => {
  expect(rankingBy(save())).toBeNull();
  expect(rankingBy(save({ ranking: { choice: 'off', id: null, changed: 1 } }))).toBeNull();
  expect(rankingBy(save({ ranking: { choice: 'anonymous', id: A, changed: 1 } }))).toBe('???');
  const initials = save({ ranking: { choice: 'initials', id: A, changed: 1 }, trigram: 'J.P' });
  expect(rankingBy(initials)).toBe('J.P');
  // initials chosen but none saved: anonymous
  expect(rankingBy(save({ ranking: { choice: 'initials', id: A, changed: 1 } }))).toBe('???');
  // anonymous with initials saved: still anonymous
  expect(
    rankingBy(save({ ranking: { choice: 'anonymous', id: A, changed: 1 }, trigram: 'ABC' })),
  ).toBe('???');
});

test('mergeRanking: the newer change wins, whatever the order', () => {
  const a: RankingIdentity = { choice: 'anonymous', id: A, changed: 5 };
  const b: RankingIdentity = { choice: 'initials', id: B, changed: 9 };
  expect(mergeRanking(a, b)).toEqual(b);
  expect(mergeRanking(b, a)).toEqual(b);
  expect(mergeRanking(undefined, a)).toEqual(a);
  expect(mergeRanking(a, undefined)).toEqual(a);
  expect(mergeRanking(undefined, undefined)).toBeUndefined();
});

test('mergeRanking on a tie: off wins, else the smaller id (both orders)', () => {
  const a: RankingIdentity = { choice: 'anonymous', id: A, changed: 5 };
  const b: RankingIdentity = { choice: 'initials', id: B, changed: 5 };
  const off: RankingIdentity = { choice: 'off', id: null, changed: 5 };
  expect(mergeRanking(a, b)).toEqual(a);
  expect(mergeRanking(b, a)).toEqual(a);
  expect(mergeRanking(a, off)).toEqual(off);
  expect(mergeRanking(off, b)).toEqual(off);
});

test('an imported save without ranking or welcomed keeps the current ones; its own win', () => {
  const current = save({ ranking: { choice: 'initials', id: A, changed: 3 }, welcomed: 7 });
  const old = save();
  keepRankingOnImport(old, current);
  expect([old.ranking, old.welcomed]).toEqual([{ choice: 'initials', id: A, changed: 3 }, 7]);
  const own = save({ ranking: { choice: 'off', id: null, changed: 9 }, welcomed: 2 });
  keepRankingOnImport(own, current);
  expect([own.ranking, own.welcomed]).toEqual([{ choice: 'off', id: null, changed: 9 }, 2]);
  const none = save();
  keepRankingOnImport(none, save());
  expect('ranking' in none || 'welcomed' in none).toBe(false);
});

test('sanitiseRanking keeps a consistent field and drops the rest', () => {
  const ok = [
    { choice: 'initials', id: A, changed: 1 },
    { choice: 'anonymous', id: A, changed: 0 },
    { choice: 'off', id: null, changed: 3 },
  ];
  for (const r of ok) expect(sanitiseRanking(r)).toEqual(r);
  const bad = [
    { choice: 'off', id: A, changed: 1 },
    { choice: 'anonymous', id: null, changed: 1 },
    { choice: 'loud', id: A, changed: 1 },
    { choice: 'initials', id: 'short', changed: 1 },
    { choice: 'initials', id: A, changed: 'x' },
    { choice: 'initials', id: A },
    null,
    'x',
    7,
  ];
  for (const r of bad) expect(sanitiseRanking(r)).toBeUndefined();
});
