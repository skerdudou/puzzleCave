// Achievements (pure, no Phaser): what they are, how far the player is, when they are earned.
import { ARCADE_CHUNKS, type Chapter, type Records, type arcade } from '@puzzlecave/core';
import type { MessageKey } from './i18n';

/** What the achievements need to know about the game's levels. */
export interface AchievementLevels {
  chapters: readonly Chapter[];
  /** master mode (and its medals) exists on this level */
  hasMaster(levelId: string): boolean;
  /** this level has time medals (a goldTime) */
  hasTime(levelId: string): boolean;
  /** the grand master move limit (platinumMoves, else goldMoves) of a level; none: undefined */
  grandMasterMoves(levelId: string): number | undefined;
}

export interface Progress {
  got: number;
  goal: number;
}

export interface Achievement {
  id: string;
  name: MessageKey;
  desc: MessageKey;
  /** the description's {chapter}: this chapter's name */
  chapter?: Chapter;
  /** the description's {n} */
  n?: number;
  /** a secret: name and description shown as "???" until earned */
  hidden?: boolean;
  /**
   * How far the level records go toward it; it is earned once `got` reaches `goal`. Absent: it
   * is earned by something the player does (Deep Thought, the Konami code).
   */
  progress?: (records: Records) => Progress;
}

/** The ids of the achievements earned by an action, not by the level records. */
export const DEEP_THOUGHT = 'deepThought';
export const KONAMI = 'konami';
/** The secret earned by the records: a level finished in fewer moves than its grand master limit. */
export const BIG_BRAIN = 'bigBrain';
/** The arcade's, earned by a run that dies (an abandoned run earns nothing). */
export const ARCADE_4MIN = 'arcade4min';
export const ARCADE_BURN = 'arcadeBurn';
export const ARCADE_ROCK = 'arcadeRock';
export const ARCADE_WATER = 'arcadeWater';
/** The Edge of Glory: the right edge reached, the last column the player may enter. */
export const ARCADE_EDGE = 'arcadeEdge';
/** The secret: every key of one bomberman13b laid, picked in a run. */
export const ARCADE_KEYS = 'arcadeKeys';
/** Highway to Hell: 4 minutes survived, when the fire reaches its top speed. */
export const ARCADE_4MIN_MS = 240_000;

/** The chapters that have achievements, by their id, and the names of these. */
const CHAPTER_NAMES: Readonly<
  Record<
    string,
    { done: MessageKey; gold: MessageKey; timeGold: MessageKey; grandMaster?: MessageKey }
  >
> = {
  easy: { done: 'achDoneEasy', gold: 'achGoldEasy', timeGold: 'achTimeEasy' },
  medium: {
    done: 'achDoneMedium',
    gold: 'achGoldMedium',
    timeGold: 'achTimeMedium',
    grandMaster: 'achGmMedium',
  },
  hard: {
    done: 'achDoneHard',
    gold: 'achGoldHard',
    timeGold: 'achTimeHard',
    grandMaster: 'achGmHard',
  },
  expert: {
    done: 'achDoneExpert',
    gold: 'achGoldExpert',
    timeGold: 'achTimeExpert',
    grandMaster: 'achGmExpert',
  },
};

const count = (
  ids: readonly string[],
  records: Records,
  ok: (id: string) => boolean,
): Progress => ({
  got: ids.filter(ok).length,
  goal: ids.length,
});
const isGold = (records: Records) => (id: string) => records[id]?.medals.moves === 'gold';
const isTimeGold = (records: Records) => (id: string) => records[id]?.medals.time === 'gold';
const isGrandMaster = (records: Records) => (id: string) =>
  records[id]?.medals.master === 'grandMaster';

/**
 * Every achievement, in the order of the achievements screen: for each chapter, finish it, gold
 * in moves on all its levels, gold in time on all those with time medals, grand master on all of
 * them (when it has master mode); then the medals over the whole game; then the secrets.
 */
export function achievementList(lv: AchievementLevels): Achievement[] {
  const list: Achievement[] = [];
  const all = lv.chapters.flatMap((c) => c.levels);
  const withMaster = all.filter((id) => lv.hasMaster(id));
  // the levels with master mode and a grand master limit, with that limit
  const limits = withMaster.flatMap((id) => {
    const limit = lv.grandMasterMoves(id);
    return limit === undefined ? [] : [{ id, limit }];
  });
  for (const chapter of lv.chapters) {
    const names = CHAPTER_NAMES[chapter.id];
    if (!names) continue;
    const ids = chapter.levels;
    const timed = ids.filter((id) => lv.hasTime(id));
    list.push(
      {
        id: `done:${chapter.id}`,
        name: names.done,
        desc: 'achDescDone',
        chapter,
        progress: (r) => count(ids, r, (id) => r[id]?.completed === true),
      },
      {
        id: `gold:${chapter.id}`,
        name: names.gold,
        desc: 'achDescGold',
        chapter,
        progress: (r) => count(ids, r, isGold(r)),
      },
      {
        id: `timeGold:${chapter.id}`,
        name: names.timeGold,
        desc: 'achDescTimeGold',
        chapter,
        // a level without time medals has no time gold to earn: it is left out
        progress: (r) => count(timed, r, isTimeGold(r)),
      },
    );
    if (names.grandMaster && ids.length > 0 && ids.every((id) => lv.hasMaster(id)))
      list.push({
        id: `grandMaster:${chapter.id}`,
        name: names.grandMaster,
        desc: 'achDescGrandMaster',
        chapter,
        progress: (r) => count(ids, r, isGrandMaster(r)),
      });
  }
  const golds = (n: number) => (r: Records) => ({ got: count(all, r, isGold(r)).got, goal: n });
  list.push(
    { id: 'gold1', name: 'achGold1', desc: 'achDescGold1', progress: golds(1) },
    { id: 'gold10', name: 'achGold10', desc: 'achDescGoldN', n: 10, progress: golds(10) },
    { id: 'gold25', name: 'achGold25', desc: 'achDescGoldN', n: 25, progress: golds(25) },
    {
      id: 'goldAll',
      name: 'achGoldAll',
      desc: 'achDescGoldAll',
      progress: golds(all.length),
    },
    {
      id: 'master1',
      name: 'achMaster1',
      desc: 'achDescMaster1',
      progress: (r) => ({
        got: Math.min(1, count(withMaster, r, (id) => r[id]?.medals.master !== undefined).got),
        goal: 1,
      }),
    },
    {
      id: 'grandMaster1',
      name: 'achGrandMaster1',
      desc: 'achDescGrandMaster1',
      progress: (r) => ({ got: Math.min(1, count(withMaster, r, isGrandMaster(r)).got), goal: 1 }),
    },
    {
      id: 'completionist',
      name: 'achCompletionist',
      desc: 'achDescCompletionist',
      progress: (r) => ({
        got: count(all, r, isGold(r)).got + count(withMaster, r, isGrandMaster(r)).got,
        goal: all.length + withMaster.length,
      }),
    },
    { id: ARCADE_4MIN, name: 'achArcade4min', desc: 'achDescArcade4min' },
    { id: ARCADE_BURN, name: 'achArcadeBurn', desc: 'achDescArcadeBurn' },
    { id: ARCADE_ROCK, name: 'achArcadeRock', desc: 'achDescArcadeRock' },
    { id: ARCADE_WATER, name: 'achArcadeWater', desc: 'achDescArcadeWater' },
    { id: ARCADE_EDGE, name: 'achArcadeEdge', desc: 'achDescArcadeEdge' },
    { id: DEEP_THOUGHT, name: 'achDeepThought', desc: 'achDescDeepThought', hidden: true },
    { id: KONAMI, name: 'achKonami', desc: 'achDescKonami', hidden: true },
    {
      id: BIG_BRAIN,
      name: 'achBigBrain',
      desc: 'achDescBigBrain',
      hidden: true,
      // the best run of either mode, strictly under the limit (the limit itself is grand master)
      progress: (r) => ({
        got: limits.some(
          ({ id, limit }) =>
            Math.min(r[id]?.bestMoves ?? Infinity, r[id]?.masterBestMoves ?? Infinity) < limit,
        )
          ? 1
          : 0,
        goal: limits.length > 0 ? 1 : 0,
      }),
    },
    { id: ARCADE_KEYS, name: 'achArcadeKeys', desc: 'achDescArcadeKeys', hidden: true },
  );
  // none that cannot be earned: a chapter with no levels, more golds than there are levels
  return list.filter((a) => !a.progress || (a.progress({}).goal > 0 && (a.n ?? 0) <= all.length));
}

/** The achievements the level records earn that are not in `earned` yet, in the list's order. */
export function newlyEarned(
  list: readonly Achievement[],
  records: Records,
  earned: Readonly<Record<string, number>>,
): string[] {
  return list
    .filter((a) => earned[a.id] === undefined && a.progress)
    .filter((a) => {
      const p = a.progress!(records);
      return p.got >= p.goal;
    })
    .map((a) => a.id);
}

/** Adds `ids` to `earned` (at `now`, ms since 1970); returns those not earned before. */
export function grant(
  earned: Record<string, number>,
  ids: readonly string[],
  now: number,
): string[] {
  const fresh = ids.filter((id) => earned[id] === undefined);
  for (const id of fresh) earned[id] = now;
  return fresh;
}

const DEATHS: Readonly<Record<arcade.DeathCause, string>> = {
  red: ARCADE_BURN,
  rock: ARCADE_ROCK,
  water: ARCADE_WATER,
};

/** The arcade achievements a run that ended earns: 4 minutes, its death, the edge, the keys. */
export function arcadeEarned(end: {
  cause: arcade.DeathCause | null;
  ms: number;
  allKeys: boolean;
  /** the player stood on the right edge (atTheEdge) at some point of the run */
  edge: boolean;
}): string[] {
  const ids: string[] = [];
  if (end.ms >= ARCADE_4MIN_MS) ids.push(ARCADE_4MIN);
  if (end.cause) ids.push(DEATHS[end.cause]);
  if (end.edge) ids.push(ARCADE_EDGE);
  if (end.allKeys) ids.push(ARCADE_KEYS);
  return ids;
}

/** The player at column `x` stands on the right edge: `limitX` is the first column barred. */
export function atTheEdge(x: number, limitX: number): boolean {
  return x >= limitX - 1;
}

/** What the saved arcade best earns (a best from before these achievements). */
export function arcadeBestEarned(best: number | undefined): string[] {
  return (best ?? 0) >= ARCADE_4MIN_MS ? [ARCADE_4MIN] : [];
}

/** The piece whose keys earn I Want It All. */
const HUNTED = 'bomberman13b';
const HUNTED_ROWS = ARCADE_CHUNKS.find((c) => c.id === HUNTED)?.rows ?? [];
/** How many keys it has (as drawn), and the columns they stand in (the same upside down). */
const HUNTED_KEYS = HUNTED_ROWS.join('').split('k').length - 1;
const KEY_COLUMNS = new Set(
  HUNTED_ROWS.flatMap((r) => [...r].flatMap((c, x) => (c === 'k' ? [x] : []))),
);

/**
 * Counts the keys picked in each bomberman13b laid (the world never lays two of one family in a
 * row: one piece is the columns of that id side by side), for I Want It All: only the piece's own
 * keys, by their columns, not a bonus key laid on its entry (its first column, which holds none).
 */
export class KeyHunt {
  /** keys picked, by the first column of the piece laid */
  private picks = new Map<number, number>();

  /** A new run: no key picked. */
  reset(): void {
    this.picks.clear();
  }

  /** A key picked at column `x`; true when it is the last of its bomberman13b. */
  picked(x: number, pieceAt: (x: number) => string): boolean {
    if (HUNTED_KEYS === 0 || pieceAt(x) !== HUNTED) return false;
    let first = x;
    while (pieceAt(first - 1) === HUNTED) first--;
    if (!KEY_COLUMNS.has(x - first)) return false;
    const n = (this.picks.get(first) ?? 0) + 1;
    this.picks.set(first, n);
    return n === HUNTED_KEYS;
  }
}

/** Deep Thought: this long without a move, in the middle of a level. */
export const DEEP_THOUGHT_MS = 60_000;

/**
 * The time since the player last did something in a level (a move, a bump, an undo, a restart),
 * in the run clock's time: the time the game was hidden does not count.
 */
export class Stillness {
  private since: number | null = null;

  /** The player did something, at `elapsedMs` of the run clock. */
  act(elapsedMs: number): void {
    this.since = elapsedMs;
  }

  /** A new game: nothing done yet (the watch waits for the first move). */
  reset(): void {
    this.since = null;
  }

  /** The player has kept still for DEEP_THOUGHT_MS, at `elapsedMs` of the run clock. */
  thinking(elapsedMs: number): boolean {
    return this.since !== null && elapsedMs - this.since >= DEEP_THOUGHT_MS;
  }
}

/** ↑ ↑ ↓ ↓ ← → ← → B A, as KeyboardEvent.key values (letters in lower case). */
export const KONAMI_KEYS = [
  'arrowup',
  'arrowup',
  'arrowdown',
  'arrowdown',
  'arrowleft',
  'arrowright',
  'arrowleft',
  'arrowright',
  'b',
  'a',
] as const;

/** Watches the keys for the Konami code. */
export class KonamiCode {
  private last: string[] = [];

  /** A key pressed (KeyboardEvent.key); true when it ends the code. */
  key(key: string): boolean {
    this.last.push(key.toLowerCase());
    if (this.last.length > KONAMI_KEYS.length) this.last.shift();
    const done =
      this.last.length === KONAMI_KEYS.length && this.last.every((k, i) => k === KONAMI_KEYS[i]);
    if (done) this.last = [];
    return done;
  }
}

/** How an achievement shows on the achievements screen. */
export interface AchievementView {
  earned: boolean;
  /** a secret not earned yet: "???" */
  secret: boolean;
  /** not earned yet, with a count worth showing ("7 / 10"): more than one step */
  progress?: Progress;
}

export function viewOf(
  a: Achievement,
  records: Records,
  earned: Readonly<Record<string, number>>,
): AchievementView {
  const done = earned[a.id] !== undefined;
  const view: AchievementView = { earned: done, secret: Boolean(a.hidden) && !done };
  if (!done && a.progress) {
    const p = a.progress(records);
    if (p.goal > 1) view.progress = { got: Math.min(p.got, p.goal), goal: p.goal };
  }
  return view;
}

/**
 * The achievements the achievements screen lists: on a touch screen, without the Konami code
 * (no keyboard to enter it) unless it is already earned (a save brought from a computer).
 */
export function shownAchievements(
  list: readonly Achievement[],
  earned: Readonly<Record<string, number>>,
  touch: boolean,
): Achievement[] {
  return list.filter((a) => !(touch && a.id === KONAMI && earned[a.id] === undefined));
}
