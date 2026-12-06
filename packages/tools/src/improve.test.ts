import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import {
  fromAscii,
  parseMoves,
  replay,
  solve,
  type ExactEngine,
  type ImproveResult,
  type LevelData,
  solutionToLetters,
} from '@puzzlecave/core';
import { TILE_ORDER, writeTmx } from '@puzzlecave/tiled';
import { validateCommand } from './commands';
import { improveCommand, improveParallel, reportImprove, solutionHeader } from './improve';
import { goldTimeFor, solutionFeatures } from './times';

const TSX = `<tileset name="pc" tilewidth="16" tileheight="16">${TILE_ORDER.map((k, i) => `<tile id="${i}"><properties><property name="kind" value="${k}"/></properties></tile>`).join('')}</tileset>`;

// optimum 4 (RRRR): key, block into the water, exit
const ROWS = ['@kB~E', '.D###', '.k...'];
const LONG = 'DDUURLRRRR\n';

function fixture(levels: LevelData[], solutions: Record<string, string> = {}): string {
  const dir = mkdtempSync(join(tmpdir(), 'pc-improve-'));
  writeFileSync(join(dir, 'tileset.tsx'), TSX);
  for (const l of levels) writeFileSync(join(dir, `${l.id}.tmx`), writeTmx(l));
  writeFileSync(
    join(dir, 'chapters.json'),
    JSON.stringify([
      { id: 'c', name: { fr: 'C', en: 'C' }, unlockAfter: 0, levels: levels.map((l) => l.id) },
    ]),
  );
  if (Object.keys(solutions).length > 0) mkdirSync(join(dir, 'solutions'));
  for (const [id, text] of Object.entries(solutions))
    writeFileSync(join(dir, 'solutions', `${id}.sol`), text);
  return dir;
}
const level = (id: string, goldMoves?: number) =>
  fromAscii(ROWS, { id, ...(goldMoves !== undefined ? { thresholds: { goldMoves } } : {}) });
const tmx = (dir: string, id = 'k') => readFileSync(join(dir, `${id}.tmx`), 'utf8');
const gold = (dir: string, id = 'k') =>
  /name="goldMoves" type="int" value="(\d+)"/.exec(tmx(dir, id))?.[1];
const platinum = (dir: string, id = 'k') =>
  /name="platinumMoves" type="int" value="(\d+)"/.exec(tmx(dir, id))?.[1];
const solution = (dir: string, id = 'k') =>
  solutionToLetters(readFileSync(join(dir, 'solutions', `${id}.sol`), 'utf8'));
const opts = { timeoutMs: 20_000, maxStates: 100_000, apply: false, force: false };
const stuck = (lowerBound: number) => () => ({
  status: 'timeout' as const,
  explored: 0,
  lowerBound,
});

test('solution status header', () => {
  expect(solutionHeader(true, 4)).toBe('# optimal (proven)');
  expect(solutionHeader(false, 62)).toBe(
    '# best known — not proven optimal (proven lower bound ≥ 62)',
  );
});

test('improve: the designer solution is the starting point; without --apply nothing is written', () => {
  const dir = fixture([level('k', 10)], { k: LONG });
  const r = improveCommand(dir, ['k'], opts);
  expect(r.ok).toBe(true);
  expect(r.lines[0]).toMatch(
    /^k: solution saved \(10\) → 4 moves — optimal \(proven\) \(\d+\.\d s\)$/,
  );
  expect(r.lines.some((l) => /^ {2}proof: /.test(l))).toBe(true);
  expect(solution(dir)).toBe(LONG);
  expect(gold(dir)).toBe('10');
});

test('improve --apply: solution with its comment, platinumMoves lowered, goldMoves kept', () => {
  const dir = fixture([level('k', 10)], { k: LONG });
  expect(improveCommand(dir, ['k'], { ...opts, apply: true }).ok).toBe(true);
  expect(solution(dir)).toBe('# optimal (proven)\nRRRR\n');
  // goldMoves is the designer's "good honest" solution: the best length goes to platinumMoves
  expect(gold(dir)).toBe('10');
  expect(platinum(dir)).toBe('4');
  expect(validateCommand(dir).ok).toBe(true);
});

test('improve --apply: a shorter solution is credited "# by ABC optimized <today>", the same moves keep the line', () => {
  const longer = fixture([level('k', 10)], { k: `# 10 moves\n# by ABC 2026-01-02\n${LONG}` });
  const today = new Date(Date.UTC(2026, 11, 6, 23, 59));
  improveCommand(longer, ['k'], { ...opts, apply: true, today });
  expect(solution(longer)).toBe('# optimal (proven)\n# by ABC optimized 2026-12-06\nRRRR\n');
  const unsigned = fixture([level('k', 10)], { k: `# 10 moves\n${LONG}` });
  improveCommand(unsigned, ['k'], { ...opts, apply: true });
  expect(solution(unsigned)).toBe('# optimal (proven)\nRRRR\n');
  const same = fixture([level('k', 10)], { k: '# 4 moves\n# by ABC\nRRRR\n' });
  improveCommand(same, ['k'], { ...opts, apply: true });
  expect(solution(same)).toBe('# optimal (proven)\n# by ABC\nRRRR\n');
});

test('improve --apply: a level without goldMoves gets goldMoves (no platinumMoves)', () => {
  const dir = fixture([level('k')], { k: LONG });
  expect(improveCommand(dir, ['k'], { ...opts, apply: true }).ok).toBe(true);
  expect(gold(dir)).toBe('4');
  expect(platinum(dir)).toBeUndefined();
});

const goldTime = (dir: string, id = 'k') =>
  /name="goldTime" type="\w+" value="([\d.]+)"/.exec(tmx(dir, id))?.[1];
const timeOf = (moves: string) =>
  String(goldTimeFor(solutionFeatures(level('k'), parseMoves(moves))));

test('improve --apply on a new level: goldMoves and goldTime from the improved solution', () => {
  const dir = fixture([level('k')], { k: `# designer solution (not optimized)\n${LONG}` });
  const r = improveCommand(dir, ['k'], { ...opts, apply: true });
  expect(r.lines).toContain(
    `k: goldTime = ${timeOf('RRRR')} s written (from the 4-move gold solution)`,
  );
  expect(gold(dir)).toBe('4');
  expect(goldTime(dir)).toBe(timeOf('RRRR'));
});

test('improve --apply: existing goldMoves without goldTime, from the saved gold-length solution', () => {
  const dir = fixture([level('k', 10)], { k: LONG });
  const r = improveCommand(dir, ['k'], { ...opts, apply: true });
  expect(r.lines).toContain(
    `k: goldTime = ${timeOf(LONG)} s written (from the 10-move gold solution)`,
  );
  expect(platinum(dir)).toBe('4');
  expect(goldTime(dir)).toBe(timeOf(LONG));
  // a goldTime already there: kept, even when a gold-length solution is at hand
  const kept = fixture(
    [fromAscii(ROWS, { id: 'k', thresholds: { goldMoves: 10, goldTime: 99 } })],
    {
      k: LONG,
    },
  );
  const rk = improveCommand(kept, ['k'], { ...opts, apply: true });
  expect(rk.lines.join('\n')).not.toMatch(/goldTime/);
  expect(goldTime(kept)).toBe('99');
});

test('improve --apply: thresholds only lowered by a shorter solution', () => {
  // equal goldMoves (and a goldTime): unchanged, the .tmx is not rewritten
  const same = fixture([fromAscii(ROWS, { id: 'k', thresholds: { goldMoves: 4, goldTime: 9 } })], {
    k: 'RRRR\n',
  });
  const before = tmx(same);
  improveCommand(same, ['k'], { ...opts, apply: true });
  expect(tmx(same)).toBe(before);
  expect(solution(same)).toBe('# optimal (proven)\nRRRR\n');
  // goldMoves below the proven optimum: flagged, kept without --force, replaced with it
  const low = fixture([level('k', 3)], { k: LONG });
  const r = improveCommand(low, ['k'], { ...opts, apply: true });
  expect(r.ok).toBe(false);
  expect(r.lines).toContain('k: goldMoves (3) < proven optimum (4) — impossible threshold');
  expect(gold(low)).toBe('3');
  improveCommand(low, ['k'], { ...opts, apply: true, force: true });
  expect(gold(low)).toBe('4');
  expect(platinum(low)).toBe('4');
  // a platinumMoves below the proven optimum is the one flagged
  const plat = fixture(
    [fromAscii(ROWS, { id: 'k', thresholds: { goldMoves: 9, platinumMoves: 3 } })],
    {
      k: LONG,
    },
  );
  const rp = improveCommand(plat, ['k'], { ...opts, apply: true });
  expect(rp.lines).toContain('k: platinumMoves (3) < proven optimum (4) — impossible threshold');
  expect(platinum(plat)).toBe('3');
});

test('improve --apply: a platinumMoves with a margin is kept, the shorter solution saved', () => {
  const dir = fixture(
    [fromAscii(ROWS, { id: 'k', thresholds: { goldMoves: 10, platinumMoves: 8, goldTime: 9 } })],
    { k: LONG },
  );
  expect(improveCommand(dir, ['k'], { ...opts, apply: true }).ok).toBe(true);
  expect(solution(dir)).toBe('# optimal (proven)\nRRRR\n');
  expect(platinum(dir)).toBe('8');
  expect(validateCommand(dir).lines.filter((l) => l.startsWith('k:'))).toEqual([]);
  // --force lowers it
  improveCommand(dir, ['k'], { ...opts, apply: true, force: true });
  expect(platinum(dir)).toBe('4');
});

test('improve --apply: best known but unproven, comment with the lower bound', () => {
  const dir = fixture([level('k')], { k: 'RRRR\n' });
  const r = improveCommand(dir, ['k'], { ...opts, apply: true, exact: stuck(2) });
  expect(r.ok).toBe(true);
  expect(r.lines[0]).toMatch(
    /^k: solution saved \(4\) → 4 moves — best known, proven lower bound ≥ 2 /,
  );
  expect(solution(dir)).toBe('# best known — not proven optimal (proven lower bound ≥ 2)\nRRRR\n');
  expect(gold(dir)).toBe('4');
});

test('improve: without a designer solution, one is searched for', () => {
  const dir = fixture([level('k')]);
  const r = improveCommand(dir, ['k'], { ...opts, apply: true });
  expect(r.lines[0]).toMatch(/^k: solution found \(\d+\) → 4 moves — optimal \(proven\)/);
  expect(solution(dir)).toBe('# optimal (proven)\nRRRR\n');
  expect(gold(dir)).toBe('4');
});

test('improve --from-scratch: saved solution ignored, only replaced by a strictly shorter one', () => {
  // saved RRRR (optimal): the search from scratch finds 4 moves too, nothing is written
  const dir = fixture([level('k', 4)], { k: '# optimal (proven)\nRRRR\n' });
  const r = improveCommand(dir, ['k'], { ...opts, apply: true, find: { fromScratch: true } });
  expect(r.lines[0]).toMatch(/^k: solution found \(\d+\) → 4 moves/);
  expect(r.lines).toContain(
    'k: from scratch, not shorter than the saved solution (4): nothing written',
  );
  expect(solution(dir)).toBe('# optimal (proven)\nRRRR\n');
  // a longer saved solution is replaced
  const long = fixture([level('k', 10)], { k: LONG });
  improveCommand(long, ['k'], { ...opts, apply: true, find: { fromScratch: true } });
  expect(solution(long)).toBe('# optimal (proven)\nRRRR\n');
});

test('improve: solution search options reach findSolution (time, memory, key closure)', () => {
  const dir = fixture([level('k')]);
  const r = improveCommand(dir, ['k'], {
    ...opts,
    find: { timeoutMs: 5000, memoryMb: 64, keyClosure: true },
  });
  expect(r.lines[0]).toMatch(/^k: solution found \(\d+\) → 4 moves/);
});

const found = (dir: string, id = 'k') =>
  solutionToLetters(readFileSync(join(dir, 'solutions', `${id}.found.sol`), 'utf8'));

test.each([
  ['that does not win', 'D\n', 'the saved solution does not win (status playing), ignored'],
  ['unreadable', 'DX\n', 'unreadable solution (invalid solution character: "X"), ignored'],
])(
  'improve --apply: a saved solution %s is kept, the found one written next to it',
  (_, text, warning) => {
    const dir = fixture([level('k', 9)], { k: text });
    const before = tmx(dir);
    const r = improveCommand(dir, ['k'], { ...opts, apply: true });
    expect(r.ok).toBe(false);
    expect(r.lines).toContain(`k: warning — ${warning}`);
    expect(r.lines.some((l) => /^k: solution found/.test(l))).toBe(true);
    expect(r.lines).toContain(
      'k: saved solution kept (invalid) — found solution written to solutions/k.found.sol, thresholds unchanged; --force to replace',
    );
    expect(solution(dir)).toBe(text);
    expect(tmx(dir)).toBe(before);
    expect(found(dir)).toBe('# optimal (proven)\nRRRR\n');
    // with --force, the found solution replaces the invalid one; the stale .found.sol disappears
    improveCommand(dir, ['k'], { ...opts, apply: true, force: true });
    expect(solution(dir)).toBe('# optimal (proven)\nRRRR\n');
    expect(replay(level('k'), parseMoves(solution(dir))).status).toBe('won');
    expect(gold(dir)).toBe('9');
    expect(platinum(dir)).toBe('4');
    expect(existsSync(join(dir, 'solutions', 'k.found.sol'))).toBe(false);
  },
);

test('improve --apply: the stale .found.sol disappears when the saved solution becomes valid again', () => {
  const dir = fixture([level('k', 9)], { k: 'D\n' });
  improveCommand(dir, ['k'], { ...opts, apply: true });
  expect(found(dir)).toBe('# optimal (proven)\nRRRR\n');
  // the designer fixes their solution
  writeFileSync(join(dir, 'solutions', 'k.sol'), LONG);
  const r = improveCommand(dir, ['k'], { ...opts, apply: true });
  expect(r.ok).toBe(true);
  expect(existsSync(join(dir, 'solutions', 'k.found.sol'))).toBe(false);
  expect(solution(dir)).toBe('# optimal (proven)\nRRRR\n');
  // without --apply, nothing is touched
  const dir2 = fixture([level('k', 9)], { k: 'D\n' });
  improveCommand(dir2, ['k'], { ...opts, apply: true });
  writeFileSync(join(dir2, 'solutions', 'k.sol'), LONG);
  improveCommand(dir2, ['k'], opts);
  expect(found(dir2)).toBe('# optimal (proven)\nRRRR\n');
});

test('improve --apply: a solution that does not win is never written (replayed first)', () => {
  const dir = fixture([level('k', 9)]);
  const before = tmx(dir);
  const bad: ImproveResult = {
    start: 'found',
    initialLength: 1,
    moves: ['down'],
    proven: false,
    lowerBound: 1,
    stages: [],
  };
  const r = reportImprove(dir, level('k', 9), bad, 0, { apply: true, force: true });
  expect(r.ok).toBe(false);
  expect(r.lines).toContain(
    'k: solution rejected — it does not win (status playing), nothing is written',
  );
  expect(existsSync(join(dir, 'solutions', 'k.sol'))).toBe(false);
  expect(tmx(dir)).toBe(before);
});

test('improve: unsolvable or unknown level', () => {
  const dir = fixture([fromAscii(['@#E'], { id: 'z' })]);
  const r = improveCommand(dir, ['z', 'nope'], { ...opts, apply: true });
  expect(r.ok).toBe(false);
  expect(r.lines.some((l) => /^z: no solution — unsolvable/.test(l))).toBe(true);
  expect(r.lines).toContain('nope: unknown level');
  expect(existsSync(join(dir, 'solutions', 'z.sol'))).toBe(false);
});

test('parallel improve: same level lines, writes by the parent', async () => {
  const levels = [level('k', 10), fromAscii(['@#E'], { id: 'z' })];
  const seq = improveCommand(fixture(levels, { k: LONG }), ['k', 'z'], opts);
  const dir = fixture(levels, { k: LONG });
  const par = await improveParallel(dir, 'all', { ...opts, apply: true, jobs: 2 });
  expect(par.ok).toBe(false);
  const levelLine = (lines: string[], id: string) =>
    lines.find((l) => l.startsWith(`${id}: `))!.replace(/\(\d+\.\d s\)/, '');
  expect(levelLine(par.lines, 'k')).toBe(levelLine(seq.lines, 'k'));
  expect(levelLine(par.lines, 'z')).toBe(levelLine(seq.lines, 'z'));
  expect(par.lines.join('\n')).toMatch(/proven \(1\):\n {2}k: 4 moves/);
  expect(par.lines.at(-1)).toMatch(/total time/);
  expect(solution(dir)).toBe('# optimal (proven)\nRRRR\n');
  expect(gold(dir)).toBe('10');
  expect(platinum(dir)).toBe('4');
}, 60_000);

test('improve: compact engine memory cap — --max-memory, otherwise the budget under 70%', () => {
  const seen: (number | undefined)[] = [];
  const exact: ExactEngine = (l, eo) => {
    seen.push(eo.maxMemoryMb);
    return solve(l, eo);
  };
  improveCommand(fixture([level('k')], { k: LONG }), ['k'], { ...opts, maxMemoryMb: 300, exact });
  expect(seen.length).toBeGreaterThan(0);
  expect(seen.every((m) => m === 300)).toBe(true);
  seen.length = 0;
  improveCommand(fixture([level('k')], { k: LONG }), ['k'], { ...opts, exact });
  expect(seen.every((m) => m !== undefined && m >= 256)).toBe(true);
});

test('parallel improve: solve memory plan (solver cap per process)', async () => {
  const dir = fixture([level('k'), level('j')], { k: LONG, j: LONG });
  const r = await improveParallel(dir, 'all', { ...opts, maxMemoryMb: 300, jobs: 2 });
  expect(r.lines[0]).toBe('2 level(s), 2 process(es), solver ≤ 300 MB each');
  expect(r.lines.join('\n')).toMatch(/proven \(2\):\n {2}j: 4 moves[^\n]*\n {2}k: 4 moves/);
}, 60_000);

test('validate: warns about a goldMoves longer than the saved solution', () => {
  const dir = fixture([level('k', 6)], { k: '# optimal (proven)\nRRRR\n' });
  const r = validateCommand(dir);
  expect(r.ok).toBe(true);
  expect(r.lines).toContain(
    'k: warning — goldMoves (6) is longer than the saved solution (4 moves)',
  );
});

const withThresholds = (goldMoves: number, platinumMoves?: number) =>
  fromAscii(ROWS, {
    id: 'k',
    thresholds: {
      goldMoves,
      goldTime: 9,
      ...(platinumMoves !== undefined ? { platinumMoves } : {}),
    },
  });

test('validate: the platinum limit against the saved solution and its header', () => {
  // platinumMoves equal to the solution: nothing to say
  const equal = validateCommand(fixture([withThresholds(10, 4)], { k: 'RRRR\n' }));
  expect(equal.ok).toBe(true);
  expect(equal.lines.filter((l) => l.startsWith('k:'))).toEqual([]);
  // platinumMoves above the solution: a deliberate margin, nothing to say either
  const margin = validateCommand(fixture([withThresholds(10, 6)], { k: 'RRRR\n' }));
  expect(margin.ok).toBe(true);
  expect(margin.lines.filter((l) => l.startsWith('k:'))).toEqual([]);
  // a solution longer than the limit, nothing proven: warning only
  const longer = validateCommand(fixture([withThresholds(12, 9)], { k: LONG }));
  expect(longer.ok).toBe(true);
  expect(longer.lines).toContain(
    'k: warning — the saved solution (10 moves) is longer than platinumMoves (9)',
  );
  // a limit under the proven optimum, or under the proven lower bound: error
  const optimum = validateCommand(
    fixture([withThresholds(10, 3)], { k: '# optimal (proven)\nRRRR\n' }),
  );
  expect(optimum.ok).toBe(false);
  expect(optimum.lines).toContain(
    'k: platinumMoves (3) < proven optimum (4) — impossible threshold',
  );
  const bound = validateCommand(
    fixture([withThresholds(3)], {
      k: '# best known — not proven optimal (proven lower bound ≥ 4)\nRRRR\n',
    }),
  );
  expect(bound.ok).toBe(false);
  expect(bound.lines).toContain('k: goldMoves (3) < proven lower bound (4) — impossible threshold');
});

test('validate: platinumMoves above goldMoves is an error', () => {
  const r = validateCommand(fixture([withThresholds(4, 5)], { k: 'RRRR\n' }));
  expect(r.ok).toBe(false);
  expect(r.lines.join('\n')).toMatch(/platinumMoves \(5\) > goldMoves \(4\)/);
});
