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
import type { StoredRecord } from './store';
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
  by: 'ABC',
  fp: entry.fp,
  ...over,
});

const stored = (over: Partial<StoredRecord>): StoredRecord => ({
  level: ID,
  moves: 1,
  mode: 'normal',
  by: 'XYZ',
  at: 0,
  solution: 'U',
  fp: entry.fp,
  ...over,
});

beforeEach(() => {
  replaySpy.mockClear(); // (not returned: vitest would call a returned function as a cleanup)
});

describe('the fixture', () => {
  it('is a real level with a saved, not proven, solution as its baseline', () => {
    expect(entry.proven).toBe(false);
    expect(entry.best).toBe(best);
    expect(entry.by).toMatch(/^[A-Z]{3}$/);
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
      input({ fp: 7 }),
    ])
      expect(checkSubmission(bad, beatable, undefined)).toEqual({
        ok: false,
        reason: 'bad-request',
      });
  });

  it('1. MAX_MOVES letters are still a well-formed request', () => {
    expect(checkSubmission(input({ moves: 'U'.repeat(MAX_MOVES) }), entry, undefined)).toEqual({
      ok: false,
      reason: 'not-better',
      record: best,
    });
  });

  it('2. unknown-level: no entry', () => {
    expect(checkSubmission(input({ level: 'pc-999' }), undefined, undefined)).toEqual({
      ok: false,
      reason: 'unknown-level',
    });
  });

  it('3. version: another fingerprint', () => {
    expect(checkSubmission(input({ fp: '00000000' }), beatable, undefined)).toEqual({
      ok: false,
      reason: 'version',
    });
  });

  it('4. proven: the level is proven optimal', () => {
    const proven = entries['pc-01']!;
    expect(proven.proven).toBe(true);
    expect(checkSubmission(input({ level: 'pc-01', fp: proven.fp }), proven, undefined)).toEqual({
      ok: false,
      reason: 'proven',
    });
  });

  it('5. bad-trigram: not three capitals, or blocked', () => {
    for (const by of ['abc', 'AB', 'ABCD', 'FDP'])
      expect(checkSubmission(input({ by }), beatable, undefined)).toEqual({
        ok: false,
        reason: 'bad-trigram',
      });
  });

  it('6. not-better before any replay: as many letters as the record', () => {
    expect(checkSubmission(input(), entry, undefined)).toEqual({
      ok: false,
      reason: 'not-better',
      record: best,
    });
    expect(checkSubmission(input({ moves: 'U'.repeat(best + 40) }), entry, undefined)).toEqual({
      ok: false,
      reason: 'not-better',
      record: best,
    });
    expect(replaySpy).not.toHaveBeenCalled();
  });

  it('6. the stored record counts when it has the level fingerprint', () => {
    const current = stored({ moves: best - 5 });
    expect(checkSubmission(input(), beatable, current)).toEqual({
      ok: false,
      reason: 'not-better',
      record: best - 5,
    });
    expect(replaySpy).not.toHaveBeenCalled();
  });

  it('7. not-won: the replay does not win', () => {
    expect(checkSubmission(input({ moves: 'U' }), beatable, undefined)).toEqual({
      ok: false,
      reason: 'not-won',
    });
    expect(replaySpy).toHaveBeenCalledOnce();
  });

  it('8. not-better after the replay: its move count is not below the record', () => {
    const won = replay(entry.level, parseSolution(solutions[ID]!), 'normal');
    replaySpy.mockClear();
    replaySpy.mockReturnValueOnce({ ...won, moves: best + 10 } as GameState);
    expect(checkSubmission(input(), beatable, undefined)).toEqual({
      ok: false,
      reason: 'not-better',
      record: best + 10,
    });
    expect(replaySpy).toHaveBeenCalledOnce();
  });

  it('accepts a winning run below the baseline, with the record it beats', () => {
    expect(checkSubmission(input(), beatable, undefined)).toEqual({
      ok: true,
      moves: best,
      previous: { moves: best + 10, by: entry.by },
    });
  });

  it('accepts a run below a stored record, which becomes the previous one', () => {
    expect(checkSubmission(input(), beatable, stored({ moves: best + 5, by: 'XYZ' }))).toEqual({
      ok: true,
      moves: best,
      previous: { moves: best + 5, by: 'XYZ' },
    });
  });

  it('ignores a stored record of another fingerprint: the baseline applies', () => {
    const stale = stored({ moves: 1, fp: 'deadbeef' });
    expect(checkSubmission(input(), beatable, stale)).toEqual({
      ok: true,
      moves: best,
      previous: { moves: best + 10, by: entry.by },
    });
    expect(checkSubmission(input(), entry, stale)).toEqual({
      ok: false,
      reason: 'not-better',
      record: best,
    });
  });

  it('accepts the first record of a level without a baseline', () => {
    const { best: _b, by: _by, ...bare } = entry;
    expect(checkSubmission(input(), bare, undefined)).toEqual({
      ok: true,
      moves: best,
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
    };
    const run = { level: 'trap', moves: 'RDRRU', by: 'ABC', fp: trap.fp };
    expect(checkSubmission({ ...run, mode: 'normal' }, trap, undefined)).toEqual({
      ok: true,
      moves: 4,
      previous: { moves: 100, by: 'XYZ' },
    });
    expect(checkSubmission({ ...run, mode: 'master' }, trap, undefined)).toEqual({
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
