import { expect, test } from 'vitest';
import type { Chapter, LevelRecord, Records } from '@puzzlecave/core';
import {
  ARCADE_4MIN_MS,
  DEEP_THOUGHT_MS,
  atTheEdge,
  KeyHunt,
  arcadeBestEarned,
  arcadeEarned,
  KonamiCode,
  Stillness,
  achievementList,
  grant,
  newlyEarned,
  shownAchievements,
  viewOf,
  type AchievementLevels,
} from './achievements';

const chapter = (id: string, levels: string[], masterMode?: boolean): Chapter => ({
  id,
  name: { en: id, fr: id },
  unlockAfter: 0,
  levels,
  ...(masterMode === undefined ? {} : { masterMode }),
});
const chapters = [
  chapter('easy', ['e1', 'e2'], false),
  chapter('medium', ['m1', 'm2']),
  chapter('custom', ['c1']),
];
const lv: AchievementLevels = {
  chapters,
  hasMaster: (id) => !id.startsWith('e'),
  // m2 has no time medals
  hasTime: (id) => id !== 'm2',
  // grand master limits: 20 on the levels with master mode (none on e*, which have no master mode)
  grandMasterMoves: (id) => (id.startsWith('e') ? undefined : 20),
};
const rec = (medals: LevelRecord['medals'] = {}): LevelRecord => ({ completed: true, medals });
const ids = () => achievementList(lv).map((a) => a.id);

test('the list: per known chapter, then global medals, then the secrets', () => {
  expect(ids()).toEqual([
    'done:easy',
    'gold:easy',
    'timeGold:easy',
    'done:medium',
    'gold:medium',
    'timeGold:medium',
    'grandMaster:medium',
    'gold1',
    'goldAll',
    'master1',
    'grandMaster1',
    'completionist',
    'arcade4min',
    'arcadeBurn',
    'arcadeRock',
    'arcadeWater',
    'arcadeEdge',
    'deepThought',
    'konami',
    'bigBrain',
    'arcadeKeys',
  ]);
  // 10 and 25 golds: only with that many levels
  const many = Array.from({ length: 25 }, (_, i) => `m${i}`);
  const big = achievementList({
    chapters: [chapter('medium', many)],
    hasMaster: () => true,
    hasTime: () => true,
    grandMasterMoves: () => 20,
  });
  expect(big.map((a) => a.id)).toContain('gold25');
  expect(big.find((a) => a.id === 'gold10')?.n).toBe(10);
});

test('the secrets are hidden; all but Big Brain are earned by an action only', () => {
  const secrets = achievementList(lv).filter((a) => a.hidden);
  expect(secrets.map((a) => a.id)).toEqual(['deepThought', 'konami', 'bigBrain', 'arcadeKeys']);
  expect(secrets.filter((a) => a.progress === undefined).map((a) => a.id)).toEqual([
    'deepThought',
    'konami',
    'arcadeKeys',
  ]);
});

test('the arcade ones: earned by a run, none by the records', () => {
  const arcade = achievementList(lv).filter((a) => a.id.startsWith('arcade'));
  expect(arcade.map((a) => a.id)).toEqual([
    'arcade4min',
    'arcadeBurn',
    'arcadeRock',
    'arcadeWater',
    'arcadeEdge',
    'arcadeKeys',
  ]);
  expect(arcade.filter((a) => a.progress)).toEqual([]);
  expect(arcade.filter((a) => a.hidden).map((a) => a.id)).toEqual(['arcadeKeys']);
});

test('what a run earns: its death, 4 minutes, the keys', () => {
  expect(ARCADE_4MIN_MS).toBe(240_000);
  expect(arcadeEarned({ cause: 'red', ms: 1000, allKeys: false, edge: false })).toEqual([
    'arcadeBurn',
  ]);
  const drowned = arcadeEarned({ cause: 'water', ms: 240_000, allKeys: false, edge: false });
  expect(drowned).toContain('arcade4min');
  expect(drowned).toContain('arcadeWater');
  expect(drowned).toHaveLength(2);
  const crushed = arcadeEarned({ cause: 'rock', ms: 239_999, allKeys: true, edge: false });
  expect(crushed).toContain('arcadeRock');
  expect(crushed).toContain('arcadeKeys');
  expect(crushed).not.toContain('arcade4min');
});

test('The Edge of Glory: a run that stood on the last column it may enter', () => {
  expect(arcadeEarned({ cause: 'red', ms: 1000, allKeys: false, edge: true })).toEqual([
    'arcadeBurn',
    'arcadeEdge',
  ]);
  // limitX is the first column the player may not enter
  expect(atTheEdge(56, 57)).toBe(true);
  expect(atTheEdge(55, 57)).toBe(false);
});

test('Highway to Hell from the saved best', () => {
  expect(arcadeBestEarned(undefined)).toEqual([]);
  expect(arcadeBestEarned(239_999)).toEqual([]);
  expect(arcadeBestEarned(240_000)).toEqual(['arcade4min']);
});

// columns 0-9 the start, 10-22 a bomberman13b, 23-30 another piece, 31-43 a second bomberman13b
const pieceAt = (x: number) =>
  x < 10
    ? 'start'
    : x <= 22
      ? 'bomberman13b'
      : x <= 30
        ? 'cellars9'
        : x <= 43
          ? 'bomberman13b'
          : '';

test('I Want It All: the 5 keys of one bomberman13b', () => {
  const hunt = new KeyHunt();
  // its keys stand in its columns 1, 5, 6, 8 and 10 (the piece laid from column 10)
  expect([11, 15, 16, 18].map((x) => hunt.picked(x, pieceAt))).toEqual([
    false,
    false,
    false,
    false,
  ]);
  expect(hunt.picked(20, pieceAt)).toBe(true);
});

test('I Want It All: a bonus key on the entry of the piece does not count', () => {
  const hunt = new KeyHunt();
  // the bonus on its first column, then 4 of its own keys (the pocket's left)
  expect([10, 11, 15, 16, 18].map((x) => hunt.picked(x, pieceAt)).some(Boolean)).toBe(false);
});

test('I Want It All: keys of two pieces laid, or of other pieces, are not added', () => {
  const hunt = new KeyHunt();
  const got = [11, 15, 16, 36, 38, 5, 25].map((x) => hunt.picked(x, pieceAt));
  expect(got.some(Boolean)).toBe(false);
});

test('I Want It All: a new run starts from no key', () => {
  const hunt = new KeyHunt();
  for (const x of [11, 15, 16, 18]) hunt.picked(x, pieceAt);
  hunt.reset();
  expect(hunt.picked(20, pieceAt)).toBe(false);
});

test('Big Brain: a level with master mode finished under its grand master limit', () => {
  const list = achievementList(lv);
  const run = (bestMoves?: number, masterBestMoves?: number): LevelRecord => ({
    ...rec(),
    ...(bestMoves === undefined ? {} : { bestMoves }),
    ...(masterBestMoves === undefined ? {} : { masterBestMoves }),
  });
  const earns = (r: Records) => newlyEarned(list, r, {}).includes('bigBrain');
  expect(earns({ m1: run(20, 20) })).toBe(false); // the limit itself is only grand master
  expect(earns({ m1: run(19) })).toBe(true); // in normal mode
  expect(earns({ m2: run(25, 19) })).toBe(true); // in master mode
  expect(earns({ e1: run(1) })).toBe(false); // no master mode, no limit
  // shown as a secret, without progress, until earned
  const big = list.find((a) => a.id === 'bigBrain')!;
  expect(viewOf(big, { m1: run(19) }, {})).toEqual({ earned: false, secret: true });
  // no level with a limit: it cannot be earned, so it is left out
  const none = achievementList({ ...lv, grandMasterMoves: () => undefined });
  expect(none.map((a) => a.id)).not.toContain('bigBrain');
});

test('earned from the records: chapter done, all gold, grand master, firsts', () => {
  const list = achievementList(lv);
  expect(newlyEarned(list, {}, {})).toEqual([]);
  const r: Records = {
    e1: rec({ moves: 'gold' }),
    e2: rec({ moves: 'silver' }),
    m1: rec({ moves: 'gold', master: 'grandMaster' }),
    m2: rec({ moves: 'gold', master: 'master' }),
  };
  expect(newlyEarned(list, r, {})).toEqual([
    'done:easy',
    'done:medium',
    'gold:medium',
    'gold1',
    'master1',
    'grandMaster1',
  ]);
  // already earned ones are not given again
  expect(newlyEarned(list, r, { 'done:easy': 1, gold1: 1 })).not.toContain('gold1');
});

test('progress: how far the player is', () => {
  const byId = new Map(achievementList(lv).map((a) => [a.id, a]));
  const r: Records = { m1: rec({ moves: 'gold', master: 'grandMaster' }), e1: rec() };
  expect(byId.get('gold:medium')!.progress!(r)).toEqual({ got: 1, goal: 2 });
  expect(byId.get('goldAll')!.progress!(r)).toEqual({ got: 1, goal: 5 });
  // all gold on the 5 levels and grand master on the 3 with master mode
  expect(byId.get('completionist')!.progress!(r)).toEqual({ got: 2, goal: 8 });
});

test('completionist: gold everywhere and grand master wherever master mode exists', () => {
  const list = achievementList(lv);
  const r: Records = {
    e1: rec({ moves: 'gold' }),
    e2: rec({ moves: 'gold' }),
    m1: rec({ moves: 'gold', master: 'grandMaster' }),
    m2: rec({ moves: 'gold', master: 'grandMaster' }),
    c1: rec({ moves: 'gold', master: 'grandMaster' }),
  };
  expect(newlyEarned(list, r, {})).toContain('completionist');
});

test('grant: records when, and returns only the new ones', () => {
  const earned: Record<string, number> = { gold1: 5 };
  expect(grant(earned, ['gold1', 'konami'], 9)).toEqual(['konami']);
  expect(earned).toEqual({ gold1: 5, konami: 9 });
});

test('stillness: a minute of the run clock without doing anything', () => {
  const s = new Stillness();
  expect(s.thinking(10 * DEEP_THOUGHT_MS)).toBe(false); // nothing done yet
  s.act(1000);
  expect(s.thinking(1000 + DEEP_THOUGHT_MS - 1)).toBe(false);
  expect(s.thinking(1000 + DEEP_THOUGHT_MS)).toBe(true);
  s.act(5000);
  expect(s.thinking(1000 + DEEP_THOUGHT_MS)).toBe(false);
  s.reset();
  expect(s.thinking(10 * DEEP_THOUGHT_MS)).toBe(false);
});

const CODE = ['ArrowUp', 'ArrowUp', 'ArrowDown', 'ArrowDown', 'ArrowLeft', 'ArrowRight'];
const TAIL = ['ArrowLeft', 'ArrowRight', 'B', 'a'];

test('the Konami code: the whole sequence, letters in any case', () => {
  const k = new KonamiCode();
  const keys = [...CODE, ...TAIL];
  expect(keys.map((key) => k.key(key))).toEqual([...keys.slice(1).map(() => false), true]);
  // again from scratch: the keys of the first one do not count
  expect(k.key('a')).toBe(false);
});

test('the Konami code: extra keys before it, a mistake restarts it', () => {
  const k = new KonamiCode();
  for (const key of ['ArrowUp', 'ArrowUp', 'ArrowUp', ...CODE, ...TAIL.slice(0, 3)])
    expect(k.key(key)).toBe(false);
  expect(k.key('a')).toBe(true);
  for (const key of [...CODE, 'x', ...TAIL]) expect(k.key(key)).toBe(false);
});

test('the view: earned, secret until earned, progress of the multi-step ones', () => {
  const byId = new Map(achievementList(lv).map((a) => [a.id, a]));
  const r: Records = { m1: rec({ moves: 'gold' }) };
  expect(viewOf(byId.get('gold:medium')!, r, {})).toEqual({
    earned: false,
    secret: false,
    progress: { got: 1, goal: 2 },
  });
  expect(viewOf(byId.get('gold:medium')!, r, { 'gold:medium': 1 })).toEqual({
    earned: true,
    secret: false,
  });
  // one step: no "0 / 1"
  expect(viewOf(byId.get('gold1')!, {}, {})).toEqual({ earned: false, secret: false });
  expect(viewOf(byId.get('konami')!, {}, {})).toEqual({ earned: false, secret: true });
  expect(viewOf(byId.get('konami')!, {}, { konami: 1 })).toEqual({ earned: true, secret: false });
});

test('time gold per chapter: the levels with time medals only', () => {
  const list = achievementList(lv);
  const byId = new Map(list.map((a) => [a.id, a]));
  expect(byId.get('timeGold:medium')!.desc).toBe('achDescTimeGold');
  // m2 has no time medals: m1 alone counts
  expect(byId.get('timeGold:medium')!.progress!({})).toEqual({ got: 0, goal: 1 });
  const r: Records = {
    m1: rec({ time: 'gold' }),
    e1: rec({ time: 'gold' }),
    e2: rec({ time: 'silver' }),
  };
  expect(newlyEarned(list, r, {})).toContain('timeGold:medium');
  expect(newlyEarned(list, r, {})).not.toContain('timeGold:easy');
  // gold in time is not gold in moves
  expect(newlyEarned(list, r, {})).not.toContain('gold:medium');
  // a chapter without any time medals has no time gold achievement
  const untimed = achievementList({ ...lv, hasTime: () => false }).map((a) => a.id);
  expect(untimed.some((id) => id.startsWith('timeGold:'))).toBe(false);
});

test('on a touch screen the Konami code is not listed, unless already earned', () => {
  const list = achievementList(lv);
  const ids = (touch: boolean, earned: Record<string, number> = {}) =>
    shownAchievements(list, earned, touch).map((a) => a.id);
  expect(ids(false)).toContain('konami');
  expect(ids(true)).not.toContain('konami');
  expect(ids(true)).toHaveLength(list.length - 1);
  expect(ids(true, { konami: 1 })).toContain('konami');
});
