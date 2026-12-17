import { expect, test } from 'vitest';
import {
  completedCount,
  hasMasterMode,
  isChapterUnlocked,
  isLevelUnlocked,
  isMasterUnlocked,
  recordRun,
  startLevel,
  validateChapters,
  type Chapter,
  type Records,
} from './progress';

const chapters: Chapter[] = [
  { id: 'c1', name: { fr: 'Un', en: 'One' }, unlockAfter: 0, levels: ['a', 'b', 'c'] },
  { id: 'c2', name: { fr: 'Deux', en: 'Two' }, unlockAfter: 2, levels: ['d', 'e'] },
];
const done = (...ids: string[]): Records =>
  Object.fromEntries(ids.map((id) => [id, { completed: true, medals: {} }]));

test('the first two levels of a chapter are open', () => {
  expect(isLevelUnlocked(chapters, 0, 0, {})).toBe(true);
  expect(isLevelUnlocked(chapters, 0, 1, {})).toBe(true);
  expect(isLevelUnlocked(chapters, 0, 2, {})).toBe(false);
});

test('a level opens when the previous one or the one before it is completed', () => {
  expect(isLevelUnlocked(chapters, 0, 2, done('b'))).toBe(true);
  expect(isLevelUnlocked(chapters, 0, 2, done('a'))).toBe(true);
  const long: Chapter[] = [{ ...chapters[0]!, levels: ['a', 'b', 'c', 'd', 'e'] }];
  expect(isLevelUnlocked(long, 0, 3, done('b'))).toBe(true);
  expect(isLevelUnlocked(long, 0, 3, done('c'))).toBe(true);
  // two unfinished levels in a row stop the way
  expect(isLevelUnlocked(long, 0, 3, done('a'))).toBe(false);
  expect(isLevelUnlocked(long, 0, 4, done('a', 'b'))).toBe(false);
  expect(isLevelUnlocked(long, 0, 4, done('a', 'b', 'd'))).toBe(true);
});

test('a completed level stays open when a new level is inserted before it', () => {
  // 'n' replaced a level the save had completed: 'b' was completed before 'n' existed
  const replaced: Chapter[] = [{ ...chapters[0]!, levels: ['a', 'n', 'b', 'c'] }];
  const records = { ...done('a', 'b', 'gone') };
  expect(isLevelUnlocked(replaced, 0, 1, records)).toBe(true);
  expect(isLevelUnlocked(replaced, 0, 2, records)).toBe(true);
  expect(isLevelUnlocked(replaced, 0, 3, records)).toBe(true);
  // but not in a locked chapter
  expect(isLevelUnlocked(chapters, 1, 1, done('e'))).toBe(false);
  expect(isLevelUnlocked(chapters, 1, 0, {})).toBe(false);
  expect(isLevelUnlocked(chapters, 1, 1, {})).toBe(false);
});

test('a chapter opens after unlockAfter levels of the previous one', () => {
  expect(completedCount(chapters[0]!, done('a', 'c'))).toBe(2);
  expect(isChapterUnlocked(chapters, 1, done('a'))).toBe(false);
  expect(isChapterUnlocked(chapters, 1, done('a', 'b'))).toBe(true);
  expect(isLevelUnlocked(chapters, 1, 0, done('a', 'b'))).toBe(true);
  expect(isLevelUnlocked(chapters, 1, 0, done('a'))).toBe(false);
});

test('recordRun keeps the best results', () => {
  const r1 = recordRun(undefined, { moves: 30, timeMs: 9000, mode: 'normal' }, { moves: 'silver' });
  expect(r1).toEqual({
    completed: true,
    bestMoves: 30,
    bestTimeMs: 9000,
    medals: { moves: 'silver' },
  });
  const r2 = recordRun(
    r1,
    { moves: 40, timeMs: 5000, mode: 'master' },
    { moves: 'bronze', time: 'gold', master: 'grandMaster' },
  );
  expect(r2).toEqual({
    completed: true,
    bestMoves: 30,
    bestTimeMs: 5000,
    masterBestMoves: 40,
    masterBestTimeMs: 5000,
    medals: { moves: 'silver', time: 'gold', master: 'grandMaster' },
  });
});

test('recordRun keeps the best master moves and time apart, from master runs only', () => {
  const normal = recordRun(
    undefined,
    { moves: 30, timeMs: 9000, mode: 'normal' },
    { moves: 'gold' },
  );
  expect(normal.masterBestMoves).toBeUndefined();
  expect(normal.masterBestTimeMs).toBeUndefined();
  const m1 = recordRun(normal, { moves: 34, timeMs: 12_000, mode: 'master' }, { moves: 'silver' });
  expect(m1).toMatchObject({ bestMoves: 30, masterBestMoves: 34, masterBestTimeMs: 12_000 });
  const m2 = recordRun(
    m1,
    { moves: 31, timeMs: 15_000, mode: 'master' },
    { moves: 'gold', master: 'grandMaster' },
  );
  expect(m2).toMatchObject({ masterBestMoves: 31, masterBestTimeMs: 12_000 });
  // a later normal run keeps them
  const n2 = recordRun(m2, { moves: 50, timeMs: 1000, mode: 'normal' }, {});
  expect(n2).toMatchObject({ masterBestMoves: 31, masterBestTimeMs: 12_000, bestTimeMs: 1000 });
});

test('recordRun keeps the best master medal: grand master is never lost to a master finish', () => {
  const run = { moves: 40, timeMs: 5000, mode: 'master' as const };
  const m = recordRun(undefined, run, { moves: 'gold', master: 'master' });
  expect(m.medals).toEqual({ moves: 'gold', master: 'master' });
  const gm = recordRun(m, run, { moves: 'gold', master: 'grandMaster' });
  expect(gm.medals.master).toBe('grandMaster');
  expect(recordRun(gm, run, { moves: 'gold', master: 'master' }).medals.master).toBe('grandMaster');
  expect(recordRun(gm, { ...run, mode: 'normal' }, {}).medals.master).toBe('grandMaster');
});

test('validateChapters : correct', () => {
  expect(validateChapters(chapters, new Set(['a', 'b', 'c', 'd', 'e']))).toEqual([]);
});

test.each<[string, unknown, string[], RegExp]>([
  ['not an array', {}, [], /array/],
  ['unknown level', chapters, ['a', 'b', 'c', 'd'], /unknown level "e"/],
  ['level missing from the chapters', chapters, ['a', 'b', 'c', 'd', 'e', 'f'], /"f" missing/],
  ['duplicate level', [{ ...chapters[0]!, levels: ['a', 'a'] }], ['a'], /"a" used twice/],
  [
    'unlockAfter too large',
    [chapters[0], { ...chapters[1]!, unlockAfter: 4 }],
    ['a', 'b', 'c', 'd', 'e'],
    /unlockAfter/,
  ],
  ['missing name', [{ id: 'x', unlockAfter: 0, levels: ['a'] }], ['a'], /name/],
  [
    'masterMode not a boolean',
    [{ ...chapters[0]!, masterMode: 'no' }, chapters[1]],
    ['a', 'b', 'c', 'd', 'e'],
    /masterMode must be true or false/,
  ],
  [
    'ranking not a boolean',
    [{ ...chapters[0]!, ranking: 1 }, chapters[1]],
    ['a', 'b', 'c', 'd', 'e'],
    /ranking must be true or false/,
  ],
])('validateChapters : %s', (_n, value, ids, re) => {
  expect(validateChapters(value, new Set(ids))).toContainEqual(expect.stringMatching(re));
});

test('masterMode: allowed as a boolean, on by default', () => {
  const easy = { ...chapters[0]!, masterMode: false };
  expect(validateChapters([easy, chapters[1]], new Set(['a', 'b', 'c', 'd', 'e']))).toEqual([]);
  expect(hasMasterMode(easy)).toBe(false);
  expect(hasMasterMode(chapters[1])).toBe(true);
  expect(hasMasterMode({ ...chapters[1]!, masterMode: true })).toBe(true);
});

test('ranking: allowed as a boolean', () => {
  const ranked = { ...chapters[1]!, ranking: true };
  expect(validateChapters([chapters[0], ranked], new Set(['a', 'b', 'c', 'd', 'e']))).toEqual([]);
});

test('master mode opens with gold on the level (or a master medal earned without it)', () => {
  expect(isMasterUnlocked(undefined)).toBe(false);
  expect(isMasterUnlocked({ completed: true, medals: { moves: 'silver', time: 'gold' } })).toBe(
    false,
  );
  expect(isMasterUnlocked({ completed: true, medals: { moves: 'gold' } })).toBe(true);
  expect(isMasterUnlocked({ completed: true, medals: { master: 'master' } })).toBe(true);
  // a gold earned in master mode counts too: recordRun keeps it
  const r = recordRun(undefined, { moves: 9, timeMs: 1, mode: 'master' }, { moves: 'gold' });
  expect(isMasterUnlocked(r)).toBe(true);
});

test('all chapters open (the Konami code): every chapter opens with its first two levels', () => {
  expect(isChapterUnlocked(chapters, 1, {}, true)).toBe(true);
  expect(isLevelUnlocked(chapters, 1, 0, {}, true)).toBe(true);
  expect(isLevelUnlocked(chapters, 1, 1, {}, true)).toBe(true);
  // the levels further in still open one completion at a time
  expect(isLevelUnlocked(chapters, 0, 2, {}, true)).toBe(false);
  expect(isChapterUnlocked(chapters, 5, {}, true)).toBe(false);
});

test('startLevel: the first open level not completed, chapters in order', () => {
  expect(startLevel(chapters, {})).toEqual({ ci: 0, li: 0 });
  expect(startLevel(chapters, done('a'))).toEqual({ ci: 0, li: 1 });
  expect(startLevel(chapters, done('a', 'c'))).toEqual({ ci: 0, li: 1 });
  // the next chapter is open, but this one is not finished
  expect(startLevel(chapters, done('a', 'b'))).toEqual({ ci: 0, li: 2 });
  expect(startLevel(chapters, done('a', 'b', 'c'))).toEqual({ ci: 1, li: 0 });
  expect(startLevel(chapters, done('a', 'b', 'c', 'd'))).toEqual({ ci: 1, li: 1 });
  // everything finished: the last chapter's first level
  expect(startLevel(chapters, done('a', 'b', 'c', 'd', 'e'))).toEqual({ ci: 1, li: 0 });
});

test('recordRun notes the device of the best time, kept until a faster run', () => {
  const run = (timeMs: number) => ({ moves: 30, timeMs, mode: 'normal' as const });
  const first = recordRun(undefined, run(9000), {}, 'touch');
  expect(first.bestTimeForm).toBe('touch');
  expect(recordRun(first, run(9500), {}, 'desktop').bestTimeForm).toBe('touch');
  expect(recordRun(first, run(9000), {}, 'desktop').bestTimeForm).toBe('touch');
  expect(recordRun(first, run(8000), {}, 'desktop').bestTimeForm).toBe('desktop');
  expect(recordRun(first, run(8000), {}).bestTimeForm).toBeUndefined();
});
