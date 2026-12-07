import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  fromAscii,
  levelFingerprint,
  parseSolution,
  replay,
  type Dir,
  type GameState,
} from '@puzzlecave/core';
import type { LevelEntry } from './levels';
import type { StoredEntry } from './store';
import { checkSubmission, MAX_MOVES } from './submit';
import { packEntries } from './testing';

// replay, wrapped so a test can see whether it ran (and fake its result once)
vi.mock('@puzzlecave/core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@puzzlecave/core')>();
  return { ...actual, replay: vi.fn(actual.replay) };
});
const replaySpy = vi.mocked(replay);

const letters = (dirs: readonly Dir[]) => dirs.map((d) => d[0]!.toUpperCase()).join('');

const { entries, solutions } = packEntries();
// a level whose saved solution is not proven optimal
const ID = 'pc-04';
const entry = entries[ID]!;
const saved = letters(parseSolution(solutions[ID]!));
const best = saved.length;
// the same level with a weaker baseline, so the saved solution beats it
const beatable: LevelEntry = { ...entry, best: best + 10 };

const input = (over: Record<string, unknown> = {}) => ({
  level: ID,
  mode: 'normal',
  moves: saved,
  id: 'AAAAAAAAAAAAAAAAAAAAAA',
  by: 'ABC',
  fp: entry.fp,
  ...over,
});

let nextId = 1;
const stored = (over: Partial<StoredEntry>): StoredEntry => ({
  id: nextId++,
  level: ID,
  moves: 1,
  mode: 'normal',
  by: 'XYZ',
  at: 0,
  solution: 'U',
  fp: entry.fp,
  owner: `owner-${nextId}`,
  ...over,
});
/** `n` stored entries of from, from + 1, ... moves (on the level's layout unless `over` says). */
const range = (from: number, n: number, over: Partial<StoredEntry> = {}) =>
  Array.from({ length: n }, (_, i) => stored({ moves: from + i, at: i + 1, ...over }));

beforeEach(() => {
  replaySpy.mockClear(); // (not returned: vitest would call a returned function as a cleanup)
});

describe('the fixture', () => {
  it('is a real level with a saved, not proven, solution as its baseline', () => {
    expect(entry.proven).toBe(false);
    expect(entry.best).toBe(best);
    expect(entry.by).toBe('PFO');
    expect(entry.lowerBound).toBe(82);
  });
});

describe('checkSubmission', () => {
  it('1. bad-request: wrong body shape, mode or moves', () => {
    for (const bad of [
      null,
      'text',
      42,
      input({ level: 3 }),
      input({ mode: 'easy' }),
      input({ moves: '' }),
      input({ moves: 'UDX' }),
      input({ moves: 'udlr' }),
      input({ moves: 'U'.repeat(MAX_MOVES + 1) }),
      input({ by: undefined }),
      input({ by: 7 }),
      input({ fp: 7 }),
      input({ id: 'short' }),
      input({ id: `${'A'.repeat(21)}=` }),
      input({ id: 7 }),
    ])
      expect(checkSubmission(bad, beatable, [])).toEqual({ ok: false, reason: 'bad-request' });
  });

  it('1. MAX_MOVES letters are still a well-formed request', () => {
    // (a level without baseline: no tighter bound)
    const { best: _b, by: _by, ...bare } = entry;
    expect(checkSubmission(input({ moves: 'U'.repeat(MAX_MOVES) }), bare, [])).toEqual({
      ok: false,
      reason: 'not-won',
    });
  });

  it('2. unknown-level: no entry', () => {
    expect(checkSubmission(input({ level: 'pc-999' }), undefined, [])).toEqual({
      ok: false,
      reason: 'unknown-level',
    });
  });

  it('3. version: another fingerprint', () => {
    expect(checkSubmission(input({ fp: '00000000' }), beatable, [])).toEqual({
      ok: false,
      reason: 'version',
    });
  });

  it('4. no-ranking: the level is in a chapter without ranking', () => {
    const unranked = entries['pc-01']!;
    expect(unranked.ranked).toBe(false);
    expect(checkSubmission(input({ level: 'pc-01', fp: unranked.fp }), unranked, [])).toEqual({
      ok: false,
      reason: 'no-ranking',
    });
  });

  it('4b. a proven ranked level takes a run equal to the optimum, no record', () => {
    const [id, proven] = Object.entries(entries).find(([, e]) => e.proven && e.ranked)!;
    const text = solutions[id]!;
    const run = input({ level: id, moves: letters(parseSolution(text)), fp: proven.fp });
    expect(checkSubmission(run, proven, [])).toEqual({
      ok: true,
      moves: proven.best,
      record: false,
      previous: { moves: proven.best, by: proven.by ?? null },
    });
  });

  it('5. bad-trigram: not initials, or blocked; ??? is the anonymous signature', () => {
    for (const by of ['abc', 'AB', 'ABCD', 'FDP', 'A1C', '??', '????', '?A?', '.JP', 'J..', 'S.S'])
      expect(checkSubmission(input({ by }), beatable, [])).toEqual({
        ok: false,
        reason: 'bad-trigram',
      });
    expect(checkSubmission(input({ by: '???' }), beatable, [])).toMatchObject({ ok: true });
    for (const by of ['J.P', 'JP-'])
      expect(checkSubmission(input({ by }), beatable, [])).toMatchObject({ ok: true });
  });

  it('6. not-ranked before any replay: the ranking is full and the run not below the 10th', () => {
    // nine entries below the baseline: the baseline is the 10th
    const full = range(best - 9, 9);
    expect(checkSubmission(input(), entry, full)).toEqual({
      ok: false,
      reason: 'not-ranked',
      cutoff: best,
    });
    expect(checkSubmission(input({ moves: 'U'.repeat(best + 40) }), entry, full)).toEqual({
      ok: false,
      reason: 'not-ranked',
      cutoff: best,
    });
    expect(replaySpy).not.toHaveBeenCalled();
  });

  it('6. no length check while the ranking has room', () => {
    // a tie with the baseline enters, second
    expect(checkSubmission(input(), entry, range(best + 1, 8))).toEqual({
      ok: true,
      moves: best,
      record: false,
      previous: { moves: best, by: 'PFO' },
    });
    expect(replaySpy).toHaveBeenCalledOnce();
  });

  it('6. with room, more letters than 3 × the baseline is not-ranked before any replay', () => {
    const long = 'UD'.repeat(Math.ceil((3 * best + 1) / 2)).slice(0, 3 * best + 1);
    expect(checkSubmission(input({ moves: long }), entry, [])).toEqual({
      ok: false,
      reason: 'not-ranked',
    });
    expect(replaySpy).not.toHaveBeenCalled();
    // 3 × the baseline letters are replayed (and lose here)
    expect(checkSubmission(input({ moves: long.slice(1) }), entry, [])).toEqual({
      ok: false,
      reason: 'not-won',
    });
    expect(replaySpy).toHaveBeenCalledOnce();
    // without a baseline, MAX_MOVES alone bounds it
    const { best: _b, by: _by, ...bare } = entry;
    expect(checkSubmission(input({ moves: long }), bare, [])).toEqual({
      ok: false,
      reason: 'not-won',
    });
  });

  it('6. entries of another layout do not fill the ranking', () => {
    const stale = range(1, 9, { fp: 'deadbeef' });
    expect(checkSubmission(input(), beatable, stale)).toEqual({
      ok: true,
      moves: best,
      record: true,
      previous: { moves: best + 10, by: 'PFO' },
    });
  });

  it('7. not-won: the replay does not win', () => {
    expect(checkSubmission(input({ moves: 'U' }), beatable, [])).toEqual({
      ok: false,
      reason: 'not-won',
    });
    expect(replaySpy).toHaveBeenCalledOnce();
  });

  it('8. not-ranked after the replay: its move count is not below the cutoff', () => {
    const won = replay(entry.level, parseSolution(solutions[ID]!), 'normal');
    replaySpy.mockClear();
    replaySpy.mockReturnValueOnce({ ...won, moves: best + 10 } as GameState);
    // the baseline (best + 10) is the 10th
    expect(checkSubmission(input(), beatable, range(best - 9, 9))).toEqual({
      ok: false,
      reason: 'not-ranked',
      cutoff: best + 10,
    });
    expect(replaySpy).toHaveBeenCalledOnce();
  });

  it('a run strictly below the first is a record, with the first it beats', () => {
    expect(checkSubmission(input(), beatable, [])).toEqual({
      ok: true,
      moves: best,
      record: true,
      previous: { moves: best + 10, by: 'PFO' },
    });
    expect(checkSubmission(input(), beatable, [stored({ moves: best + 5, by: 'XYZ' })])).toEqual({
      ok: true,
      moves: best,
      record: true,
      previous: { moves: best + 5, by: 'XYZ' },
    });
  });

  it('a run entering at rank 4 is no record', () => {
    expect(checkSubmission(input(), beatable, range(best - 3, 3))).toEqual({
      ok: true,
      moves: best,
      record: false,
      previous: { moves: best - 3, by: 'XYZ' },
    });
  });

  it('equalling the first is no record', () => {
    expect(checkSubmission(input(), entry, [])).toMatchObject({ ok: true, record: false });
  });

  it('a baseline without an author is a previous first without one', () => {
    const { by: _by, ...anonymous } = beatable;
    expect(checkSubmission(input(), anonymous, [])).toEqual({
      ok: true,
      moves: best,
      record: true,
      previous: { moves: best + 10, by: null },
    });
  });

  it('an unlisted (uncredited) baseline stays the record reference', () => {
    const { by: _by, ...anonymous } = beatable;
    // the only listed row is above the baseline: a run between them enters, no record
    const above = [stored({ moves: best + 20, by: 'XYZ' })];
    const won = replay(entry.level, parseSolution(solutions[ID]!), 'normal');
    replaySpy.mockReturnValueOnce({ ...won, moves: best + 15 } as GameState);
    expect(checkSubmission(input(), anonymous, above)).toEqual({
      ok: true,
      moves: best + 15,
      record: false,
      previous: { moves: best + 10, by: null },
    });
    // strictly below it: a record
    expect(checkSubmission(input(), anonymous, above)).toEqual({
      ok: true,
      moves: best,
      record: true,
      previous: { moves: best + 10, by: null },
    });
    // it takes no place: nine listed rows leave room
    expect(checkSubmission(input(), anonymous, range(best - 9, 9))).toMatchObject({
      ok: true,
      record: false,
    });
  });

  it('accepts the first record of a level without a baseline', () => {
    const { best: _b, by: _by, ...bare } = entry;
    expect(checkSubmission(input(), bare, [])).toEqual({
      ok: true,
      moves: best,
      record: true,
      previous: undefined,
    });
  });

  it('master trap: a refused water step in normal mode drowns in master mode', () => {
    const level = fromAscii(['#####', '#@~E#', '#...#', '#####'], { id: 'trap' });
    const trap: LevelEntry = {
      level,
      fp: levelFingerprint(level),
      best: 100,
      by: 'XYZ',
      proven: false,
      ranked: true,
    };
    const run = { level: 'trap', moves: 'RDRRU', id: 'A'.repeat(22), by: 'ABC', fp: trap.fp };
    expect(checkSubmission({ ...run, mode: 'normal' }, trap, [])).toEqual({
      ok: true,
      moves: 4,
      record: true,
      previous: { moves: 100, by: 'XYZ' },
    });
    expect(checkSubmission({ ...run, mode: 'master' }, trap, [])).toEqual({
      ok: false,
      reason: 'not-won',
    });
  });
});

describe('one place per player', () => {
  it("not-better: the player's entry on this layout is equal or better, after the replay", () => {
    for (const moves of [best, best - 1]) {
      const own = stored({ moves, owner: 'me' });
      expect(checkSubmission(input(), beatable, [own], own)).toEqual({
        ok: false,
        reason: 'not-better',
      });
    }
  });

  it("a better run than the player's entry passes, a record when below the first", () => {
    const own = stored({ moves: best + 5, owner: 'me' });
    expect(checkSubmission(input(), beatable, [own], own)).toEqual({
      ok: true,
      moves: best,
      record: true,
      previous: { moves: best + 5, by: 'XYZ' },
    });
  });

  it("the player's entry of an older layout does not count", () => {
    const own = stored({ moves: 1, owner: 'me', fp: 'deadbeef' });
    expect(checkSubmission(input(), beatable, [own], own)).toMatchObject({ ok: true });
  });
});

describe('without an id (a non-participant, or a game still on v1.1.1): records only', () => {
  const { id: _id, by: _by, ...bare } = input();

  it('a run strictly below the record is accepted as a record', () => {
    expect(checkSubmission(bare, beatable, [])).toEqual({
      ok: true,
      moves: best,
      record: true,
      previous: { moves: best + 10, by: 'PFO' },
    });
  });

  it('a run equal to the record, or merely entering the top 10, is not-ranked', () => {
    expect(checkSubmission(bare, entry, [])).toEqual({ ok: false, reason: 'not-ranked' });
    expect(replaySpy).not.toHaveBeenCalled(); // its letters are not below the record
    // it would enter at rank 4
    expect(checkSubmission(bare, beatable, range(best - 3, 3))).toEqual({
      ok: false,
      reason: 'not-ranked',
    });
  });

  it('not-ranked after the replay: its moves are not below the record', () => {
    const won = replay(entry.level, parseSolution(solutions[ID]!), 'normal');
    replaySpy.mockClear();
    replaySpy.mockReturnValueOnce({ ...won, moves: best + 10 } as GameState);
    expect(checkSubmission(bare, beatable, [])).toEqual({ ok: false, reason: 'not-ranked' });
    expect(replaySpy).toHaveBeenCalledOnce();
  });

  it("v1.1.1's shape (by, no id): the signature is ignored, even a malformed one", () => {
    for (const by of ['ABC', '???', 'A1C'])
      expect(checkSubmission({ ...bare, by }, beatable, [])).toMatchObject({
        ok: true,
        record: true,
      });
  });

  it('still checks the layout and the replay', () => {
    expect(checkSubmission({ ...bare, fp: '00000000' }, beatable, [])).toEqual({
      ok: false,
      reason: 'version',
    });
    expect(checkSubmission({ ...bare, moves: 'U' }, beatable, [])).toEqual({
      ok: false,
      reason: 'not-won',
    });
  });
});

describe('replay cost', () => {
  it("replays the pack's longest saved solution well within a Worker's CPU budget", () => {
    let longest = { id: '', dirs: [] as Dir[] };
    for (const [id, text] of Object.entries(solutions)) {
      const dirs = parseSolution(text);
      if (dirs.length > longest.dirs.length) longest = { id, dirs };
    }
    const level = entries[longest.id]!.level;
    expect(replay(level, longest.dirs, 'normal').status).toBe('won'); // warm-up
    const t0 = performance.now();
    const s = replay(level, longest.dirs, 'normal');
    const ms = performance.now() - t0;
    console.log(`replay of ${longest.id} (${longest.dirs.length} moves): ${ms.toFixed(2)} ms`);
    expect(s.status).toBe('won');
    expect(ms).toBeLessThan(50);
  });
});
