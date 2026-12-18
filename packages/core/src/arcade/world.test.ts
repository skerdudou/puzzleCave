import { describe, expect, it } from 'vitest';
import type { Dir } from '../types';
import { CHUNKS, familyOf, flipped } from './chunks';
import { Rng } from './rng';
import {
  ArcadeRun,
  MOVE_TICKS,
  REACH,
  REACH_MAX,
  reachAt,
  rockWave,
  redSpeed,
  redReachesMs,
  ROCKS_FROM_S,
  ROCK_TICKS,
  ROWS,
  bandAt,
  formatArcadeRun,
  parseArcadeRun,
  phaseOfColumn,
  TICK_MS,
  replayArcade,
  replayParsed,
  BONUS_EVERY,
  CLOCK_TICKS,
  bonusOf,
  MAX_RUN_TICKS,
  RULES,
} from './world';

const strip = (run: ArcadeRun, cols: number): string =>
  Array.from({ length: ROWS }, (_, y) =>
    Array.from({ length: cols }, (_, x) => {
      const c = run.cell(x, y);
      return run.block(x, y) ? 'B' : c === 'wall' ? '#' : c === 'water' ? '~' : '.';
    }).join(''),
  ).join('\n');

/** A run played by random moves (a few each second) for `ticks` ticks. */
function randomRun(seed: number, ticks: number): ArcadeRun {
  const run = new ArcadeRun(seed);
  const rng = new Rng(seed + 1);
  const dirs: Dir[] = ['right', 'right', 'up', 'down', 'left'];
  while (run.status === 'playing' && run.tick < ticks) {
    if (run.canMove() && rng.next() < 0.3) run.move(rng.pick(dirs));
    run.advance();
  }
  return run;
}

describe('arcade run', () => {
  it('makes the same strip from the same seed, another from another', () => {
    expect(strip(new ArcadeRun(7), 30)).toBe(strip(new ArcadeRun(7), 30));
    expect(strip(new ArcadeRun(7), 40)).not.toBe(strip(new ArcadeRun(8), 40));
  });

  it('lays the pieces wall against wall, always with a way through (water and barrels aside)', () => {
    for (const seed of [1, 2, 3, 42, 1234]) {
      const run = new ArcadeRun(seed);
      run.makeUpTo(300);
      // a path through cells that are not walls, from the start to column 280
      const seen = new Set<string>();
      const todo = [{ x: 0, y: 7 }];
      let far = 0;
      while (todo.length) {
        const c = todo.pop()!;
        far = Math.max(far, c.x);
        for (const [dx, dy] of [
          [1, 0],
          [-1, 0],
          [0, 1],
          [0, -1],
        ] as const) {
          const n = { x: c.x + dx, y: c.y + dy };
          if (n.x < 0 || n.x > 280 || seen.has(`${n.x},${n.y}`)) continue;
          if (run.cell(n.x, n.y) === 'wall') continue;
          seen.add(`${n.x},${n.y}`);
          todo.push(n);
        }
      }
      expect(far, `seed ${seed}`).toBe(280);
    }
  });

  it('opens the cave wider as the run goes: nothing open outside the band, most of it used', () => {
    for (const seed of [1, 2, 3]) {
      const run = new ArcadeRun(seed);
      run.makeUpTo(320);
      const used = new Map<number, Set<number>>();
      for (let x = 0; x < 300; x++) {
        const { rows, top } = bandAt(x);
        for (let y = 0; y < ROWS; y++) {
          const open = run.cell(x, y) !== 'wall';
          // a piece started in a band goes on into the next columns: it may stand in a smaller one
          if (open && (y < bandAt(x + 13).top || y >= bandAt(x + 13).top + bandAt(x + 13).rows))
            expect.fail(`seed ${seed}: (${x}, ${y}) open outside the band`);
          if (open) (used.get(rows) ?? used.set(rows, new Set()).get(rows)!).add(y - top);
        }
      }
      // the pieces wall their top and bottom rows in often: most of the band is used, more as it grows
      expect(used.get(7)!.size, `seed ${seed}`).toBeGreaterThanOrEqual(5);
      expect(used.get(13)!.size, `seed ${seed}`).toBeGreaterThanOrEqual(11);
      expect(used.get(13)!.size).toBeGreaterThan(used.get(9)!.size);
    }
  });

  it('brings the water in after the first stretch', () => {
    const run = new ArcadeRun(5);
    run.makeUpTo(220);
    run.move('up');
    const water = (from: number, to: number) => {
      let n = 0;
      for (let x = from; x < to; x++)
        for (let y = 0; y < ROWS; y++) n += +(run.cell(x, y) === 'water');
      return n;
    };
    expect(water(0, 30)).toBe(0);
    expect(water(36, 200)).toBeGreaterThan(0);
  });

  it('ends a run that stands still in the red zone', () => {
    const run = new ArcadeRun(3);
    while (run.status === 'playing') run.advance();
    expect(run.cause).toBe('red');
    expect(run.elapsedMs).toBeGreaterThanOrEqual(3000);
    expect(run.elapsedMs).toBeLessThan(15000);
  });

  it('walks at most one cell every MOVE_TICKS', () => {
    const run = new ArcadeRun(3);
    expect(run.move('right')).not.toHaveLength(0);
    expect(run.move('right')).toHaveLength(0);
    for (let i = 0; i < MOVE_TICKS; i++) run.advance();
    expect(run.move('right')).not.toHaveLength(0);
  });

  it('bars the way reachAt columns ahead of the red front', () => {
    // the player on a floor cell with floor on its right, the fire put where the reach ends
    // just there: the step right is barred; the fire a column further on, it is not
    const run = new ArcadeRun(4);
    run.makeUpTo(120);
    let at = { x: 0, y: 0 };
    for (let x = 60; x < 110 && !at.x; x++)
      for (let y = 1; y < ROWS - 1; y++)
        if (
          run.cell(x, y) === 'floor' &&
          run.cell(x + 1, y) === 'floor' &&
          !run.thing(x, y) &&
          !run.thing(x + 1, y)
        ) {
          at = { x, y };
          break;
        }
    expect(at.x).toBeGreaterThan(0);
    run.player = at;
    const reachUpTo = (limit: number) => {
      run.redX = limit - REACH;
      while (run.limitX > limit) run.redX -= 0.01;
      while (run.limitX < limit) run.redX += 0.01;
    };
    reachUpTo(at.x + 1);
    expect(run.move('right')).toHaveLength(0);
    reachUpTo(at.x + 2);
    expect(run.move('right').map((e) => e.type)).toEqual(['moved']);
    // the reach: REACH at first, REACH_MAX once the cave is at its widest (60 all along for now)
    expect(reachAt(-3)).toBe(REACH);
    expect(reachAt(80)).toBeGreaterThanOrEqual(REACH);
    expect(reachAt(80)).toBeLessThanOrEqual(REACH_MAX);
    expect(reachAt(1000)).toBe(REACH_MAX);
    expect(REACH).toBe(60);
  });

  it('replays a run exactly from its seed and its moves', () => {
    for (const seed of [11, 12, 13]) {
      const run = randomRun(seed, 3000);
      const again = replayArcade(seed, run.moves, run.tick)!;
      expect(again).not.toBeNull();
      expect(again.status).toBe(run.status);
      expect(again.tick).toBe(run.tick);
      expect(again.player).toEqual(run.player);
      expect(again.redX).toBe(run.redX);
    }
  });

  it('refuses a replay whose move could not be made', () => {
    expect(
      replayArcade(
        1,
        [
          { tick: 0, dir: 'right' },
          { tick: 1, dir: 'right' },
        ],
        10,
      ),
    ).toBeNull();
  });

  it('drops rocks from ROCKS_FROM_S on: a shadow, the fall, then the rock breaks', () => {
    const run = new ArcadeRun(9);
    const kinds: string[] = [];
    // the red zone held back: the player waits for the rocks
    while (run.status === 'playing' && run.seconds < ROCKS_FROM_S + 40) {
      run.redX = -10;
      for (const e of run.advance()) {
        kinds.push(e.type);
        // rocks come in waves only, each after its quake
        if (e.type === 'rockWarned') expect(rockWave(run.tick)).not.toBeNull();
        if (e.type === 'quake') expect(rockWave(run.tick)).toBe(0);
      }
      // out of the way of a rock aimed at the player
      if (run.rocks.some((r) => r.x === run.player.x && r.y === run.player.y) && run.canMove())
        run.move(run.cell(run.player.x, run.player.y - 1) === 'floor' ? 'up' : 'down');
    }
    expect(kinds.indexOf('rockWarned')).toBeGreaterThan(kinds.indexOf('quake'));
    // three waves in 40 s (one every ROCK_CYCLE_S)
    expect(kinds.filter((k) => k === 'quake')).toHaveLength(3);
    expect(kinds).toContain('rockFell');
    expect(kinds).toContain('rockBroke');
    expect(run.seconds).toBeGreaterThanOrEqual(ROCKS_FROM_S);
    expect(ROCK_TICKS * TICK_MS).toBe(1000);
  });

  it('crushes the player under a falling rock', () => {
    const run = new ArcadeRun(9);
    run.rocks.push({ ...run.player, warned: 0, impact: 2 });
    run.advance();
    run.advance();
    expect(run.status).toBe('dead');
    expect(run.cause).toBe('rock');
  });
});

/**
 * A run (of the first seed that has one) and a cell of its strip matching `pred`, the fire held
 * far behind it: the tests step the player in from a neighbour (put there, wherever it is).
 */
function findCell(pred: (run: ArcadeRun, x: number, y: number) => boolean) {
  for (let seed = 1; seed < 200; seed++) {
    const run = new ArcadeRun(seed);
    run.makeUpTo(400);
    for (let x = 1; x < 390; x++)
      for (let y = 1; y < ROWS - 1; y++)
        if (pred(run, x, y)) {
          run.redX = x - 5;
          return { run, x, y };
        }
  }
  throw new Error('no such cell in 200 seeds');
}

describe('arcade strip', () => {
  it('never lays two pieces of one family in a row, and lays the variants too', () => {
    const family = new Map(CHUNKS.map((d) => [d.id, familyOf(d)]));
    const seen = new Set<string>();
    for (let seed = 1; seed <= 60; seed++) {
      const run = new ArcadeRun(seed);
      run.makeUpTo(400);
      let last: string | null = null;
      for (let x = 0; x < 400; x++) {
        const id = run.pieceAt(x);
        if (id === last || !family.has(id)) continue;
        seen.add(id);
        if (last && family.has(last))
          expect(family.get(id), `seed ${seed} at ${x}: ${last} then ${id}`).not.toBe(
            family.get(last),
          );
        last = id;
      }
    }
    for (const def of CHUNKS.filter((d) => d.family)) expect(seen, def.id).toContain(def.id);
  });

  it('almost always finds a piece meeting the strip’s end (few doors, but enough)', () => {
    let laid = 0;
    let fallbacks = 0;
    for (let seed = 1; seed <= 100; seed++) {
      const run = new ArcadeRun(seed);
      run.makeUpTo(400);
      laid += run.chunksLaid;
      fallbacks += run.fallbacks;
    }
    // an open column now and then is tolerable; a strip made of them is not
    expect(fallbacks / laid).toBeLessThan(0.02);
  });
});

describe('arcade keys, doors and gravel', () => {
  it('picks a key up and carries it', () => {
    const { run, x, y } = findCell((r, x, y) => r.thing(x, y) === 'key');
    run.player = { x: x - 1, y };
    const events = run.move('right');
    expect(events.map((e) => e.type)).toEqual(['keyPicked', 'moved']);
    expect(run.keys).toBe(1);
    expect(run.thing(x, y)).toBeNull();
  });

  it('opens a door with a key, and only with one', () => {
    const { run, x, y } = findCell((r, x, y) => r.thing(x, y) === 'door');
    run.player = { x: x - 1, y };
    expect(run.move('right')).toHaveLength(0);
    run.keys = 2;
    expect(run.move('right').map((e) => e.type)).toEqual(['doorOpened', 'moved']);
    expect(run.keys).toBe(1);
    expect(run.thing(x, y)).toBeNull();
    expect(run.player).toEqual({ x, y });
  });

  it('walks on gravel, but never pushes a barrel onto it', () => {
    const g = findCell((r, x, y) => r.cell(x, y) === 'gravel' && !r.thing(x, y));
    g.run.player = { x: g.x - 1, y: g.y };
    expect(g.run.move('right').map((e) => e.type)).toEqual(['moved']);
    const b = findCell(
      (r, x, y) => r.block(x, y) && r.cell(x - 1, y) === 'gravel' && !r.thing(x - 1, y),
    );
    b.run.player = { x: b.x + 1, y: b.y };
    expect(b.run.move('left')).toHaveLength(0);
    expect(b.run.block(b.x, b.y)).toBe(true);
  });
});

describe('arcade run as text', () => {
  it('reads back what it writes, its rules number first, and replays to the same end', () => {
    const run = randomRun(21, 2000);
    const text = formatArcadeRun(run);
    expect(text).toMatch(new RegExp(`^arcade/${RULES} 21 \\d+ `));
    const back = parseArcadeRun(text)!;
    expect(back.rules).toBe(RULES);
    expect(back.seed).toBe(21);
    expect(back.moves).toEqual(run.moves);
    const again = replayArcade(back.seed, back.moves, back.end)!;
    expect(again.player).toEqual(run.player);
    expect(again.tick).toBe(run.tick);
    expect(replayParsed(back)).toEqual({
      seed: 21,
      ticks: run.tick,
      dead: run.status === 'dead',
      text,
    });
  });

  it('reads a text written before the rules number as rules 1', () => {
    expect(parseArcadeRun('arcade 5 8 4r')).toEqual({
      rules: 1,
      seed: 5,
      end: 8,
      moves: [{ tick: 4, dir: 'right' }],
    });
    expect(parseArcadeRun('arcade/7 5 0')).toEqual({ rules: 7, seed: 5, end: 0, moves: [] });
  });

  it('refuses what is not a run', () => {
    expect(parseArcadeRun('hello')).toBeNull();
    expect(parseArcadeRun('arcade 1 2 3x')).toBeNull();
    expect(parseArcadeRun('arcade/0 1 2')).toBeNull();
    expect(parseArcadeRun('arcade/x 1 2')).toBeNull();
    expect(parseArcadeRun('arcade 5 0')).toEqual({ rules: 1, seed: 5, end: 0, moves: [] });
  });

  it('replays nothing longer than the Worker does', () => {
    expect(replayParsed({ rules: RULES, seed: 1, end: MAX_RUN_TICKS + 1, moves: [] })).toBeNull();
  });
});

describe('arcade pieces and phases, for the statistics', () => {
  /** The strip's cell (x, y) in the pieces' legend. */
  const char = (run: ArcadeRun, x: number, y: number): string => {
    const t = run.thing(x, y);
    if (t) return t === 'block' ? 'B' : t === 'key' ? 'k' : t === 'clock' ? 'c' : 'D';
    const c = run.cell(x, y);
    return c === 'wall' ? '#' : c === 'water' ? '~' : c === 'gravel' ? ',' : '.';
  };

  it("names the piece laid over each column: 'start' for the start's, else the piece's id, either way up", () => {
    const seen = { drawn: 0, flipped: 0 };
    for (const seed of [1, 2, 3, 4, 5]) {
      const run = new ArcadeRun(seed);
      run.makeUpTo(300);
      for (let x = 0; x < 10; x++) expect(run.pieceAt(x)).toBe('start');
      // a piece is never laid twice in a row: a stretch of one id is one piece
      let x = 10;
      while (x < 280) {
        const id = run.pieceAt(x);
        const def = CHUNKS.find((c) => c.id === id);
        expect(def, `column ${x}: ${id}`).toBeDefined();
        const w = def!.rows[0]!.length;
        for (let i = 0; i < w; i++) expect(run.pieceAt(x + i)).toBe(id);
        expect(run.pieceAt(x + w)).not.toBe(id);
        // the columns hold the piece, as drawn or upside down, at some height
        const h = def!.rows.length;
        const at = (rows: readonly string[]) =>
          Array.from({ length: ROWS - h + 1 }, (_, top) => top).some((top) =>
            rows.every((row, y) =>
              [...row].every((ch, i) => {
                const got = char(run, x + i, top + y);
                // a bonus (a key, a clock) may stand on the entry column's floor
                return got === ch || (i === 0 && ch === '.' && (got === 'k' || got === 'c'));
              }),
            ),
          );
        const drawn = at(def!.rows);
        const upside = at(flipped(def!.rows));
        expect(drawn || upside, `column ${x}: ${id}`).toBe(true);
        if (drawn) seen.drawn++;
        if (upside) seen.flipped++;
        x += w;
      }
    }
    expect(seen.drawn).toBeGreaterThan(0);
    expect(seen.flipped).toBeGreaterThan(0);
  });

  it('tells the phase of a column: the band it is in (walls, water, keys and doors, 13 rows)', () => {
    expect([0, 35, 36, 109, 110, 179, 180].map(phaseOfColumn)).toEqual([0, 0, 1, 1, 2, 2, 3]);
    expect(phaseOfColumn(-3)).toBe(0);
  });

  it('tells when the fire reaches a column, in whole ticks, later for a farther one', () => {
    // the bands' starts: about 20 s, 56 s and 1 min 28 s (the speed's ramp)
    expect([36, 110, 180].map((x) => Math.round(redReachesMs(x) / 1000))).toEqual([20, 56, 88]);
    expect(redReachesMs(36) % TICK_MS).toBe(0);
    expect(redReachesMs(-3)).toBe(0);
    expect(redReachesMs(37)).toBeGreaterThan(redReachesMs(36));
  });
});

describe('the fire and the rocks over a long run', () => {
  it('the fire: 1.5 up to 2 columns a second in 5 s, then 0.15 more each minute, smoothly, up to 3', () => {
    expect(redSpeed(0)).toBe(1.5);
    expect(redSpeed(2.5)).toBeCloseTo(1.75, 10);
    expect(redSpeed(5)).toBe(2);
    expect(redSpeed(25)).toBeCloseTo(2.05, 10);
    expect(redSpeed(65)).toBeCloseTo(2.15, 10);
    expect(redSpeed(125)).toBeCloseTo(2.3, 10);
    expect(redSpeed(305)).toBeCloseTo(2.75, 10);
    expect(redSpeed(404)).toBeLessThan(3);
    expect(redSpeed(405)).toBeCloseTo(3, 10);
    expect(redSpeed(900)).toBe(3);
  });

  const TPS = 1000 / TICK_MS;
  /** The share of the ticks of [from, to) seconds that fall within a rock wave. */
  const busy = (from: number, to: number) => {
    let n = 0;
    for (let t = from * TPS; t < to * TPS; t++) n += +(rockWave(t) !== null);
    return n / ((to - from) * TPS);
  };

  it('rocks in waves of 5 s every 16 s until 5 minutes, then longer and closer, 8 s every 10 s from 8 minutes', () => {
    expect(rockWave(ROCKS_FROM_S * TPS - 1)).toBeNull();
    expect(rockWave(ROCKS_FROM_S * TPS)).toBe(0);
    expect(rockWave((ROCKS_FROM_S + 5) * TPS)).toBeNull();
    expect(rockWave((ROCKS_FROM_S + 16) * TPS)).toBe(0);
    expect(busy(ROCKS_FROM_S, 300)).toBeCloseTo(5 / 16, 1);
    expect(busy(500, 800)).toBeCloseTo(8 / 10, 1);
    // each wave starts at 0 and counts up without a jump: the quake comes once per wave
    let starts = 0;
    for (let t = 1; t < 900 * TPS; t++) {
      const w = rockWave(t);
      const prev = rockWave(t - 1);
      if (w === 0) starts++;
      if (w !== null && w > 0) expect(prev).toBe(w - 1);
    }
    expect(starts).toBeGreaterThan(60);
  });
});

describe('arcade bonuses: a key, then a clock, every 100 columns', () => {
  /** The bonuses of a seed's cave up to `cols`: column, row, kind (clocks only come from them). */
  function bonuses(seed: number, cols: number) {
    const run = new ArcadeRun(seed);
    run.makeUpTo(cols);
    const found: { x: number; y: number; thing: string }[] = [];
    for (let x = 1; x < run.width; x++) {
      // a bonus stands on a piece's first column
      if (run.pieceAt(x) === run.pieceAt(x - 1)) continue;
      for (let y = 0; y < ROWS; y++) {
        const t = run.thing(x, y);
        if (t === 'clock' || (t === 'key' && x >= BONUS_EVERY)) found.push({ x, y, thing: t });
      }
    }
    return { run, found };
  }

  it('lays one bonus a step, from column 100 × k, a key then a clock in turn, on floor', () => {
    for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
      const { run, found } = bonuses(seed, 1000);
      const steps = found.filter((b) => b.thing === 'clock' || bonusKeys(run, b));
      expect(steps.length, `seed ${seed}`).toBeGreaterThanOrEqual(8);
      steps.forEach((b, i) => {
        expect(b.thing, `seed ${seed} bonus ${i + 1}`).toBe(bonusOf(i + 1));
        expect(b.x).toBeGreaterThanOrEqual(BONUS_EVERY * (i + 1));
        expect(run.cell(b.x, b.y)).toBe('floor');
      });
    }
  });

  /** A key on a piece's entry that is a bonus (a key the piece itself has would be elsewhere). */
  function bonusKeys(run: ArcadeRun, b: { x: number; y: number }): boolean {
    // the bonus is on the entry cell, its row open on the column before
    return run.cell(b.x - 1, b.y) !== 'wall';
  }

  it('a clock picked stops the fire 5 s, the time going on; a second adds its 5 s', () => {
    const run = new ArcadeRun(1);
    run.makeUpTo(300);
    const { x, y } = run.player;
    // a clock put next to the player (the strip's things are private: the test's hand)
    const things = (run as unknown as { things: (string | null)[][] }).things;
    things[x + 1]![y] = 'clock';
    things[x + 2]![y] = 'clock';
    const red = run.redX;
    const events = run.move('right');
    expect(events).toContainEqual({
      type: 'clockPicked',
      at: { x: x + 1, y },
      until: CLOCK_TICKS,
    });
    expect(run.thing(x + 1, y)).toBeNull();
    for (let i = 0; i < CLOCK_TICKS / 2; i++) run.advance();
    expect(run.redX).toBe(red);
    expect(run.stillMs).toBe((CLOCK_TICKS / 2) * TICK_MS);
    // the second one, half way: 5 s more from what was left
    expect(run.move('right')).toContainEqual({
      type: 'clockPicked',
      at: { x: x + 2, y },
      until: 2 * CLOCK_TICKS,
    });
    while (run.tick < 2 * CLOCK_TICKS) run.advance();
    expect(run.redX).toBe(red);
    run.advance();
    expect(run.redX).toBeGreaterThan(red);
    expect(run.stillMs).toBe(0);
  });

  it("a clock stops the fire, not the reach's edge: what it gains on the fire is kept for good", () => {
    const run = new ArcadeRun(1);
    run.makeUpTo(300);
    const { x, y } = run.player;
    const things = (run as unknown as { things: (string | null)[][] }).things;
    things[x + 1]![y] = 'clock';
    const limit = run.limitX;
    run.move('right');
    let paced = 0;
    for (let i = 0; i < CLOCK_TICKS; i++) {
      run.advance();
      paced += redSpeed(run.seconds) * (TICK_MS / 1000);
    }
    // the fire still, the edge on at the fire's pace
    expect(run.gained).toBeCloseTo(paced, 9);
    expect(run.limitX).toBeGreaterThan(limit);
    // the fire on again: the gain stays, the edge as far ahead of the fire as it got
    const ahead = run.limitX - run.redX;
    for (let i = 0; i < 400; i++) run.advance();
    expect(run.gained).toBeCloseTo(paced, 9);
    expect(run.limitX - run.redX).toBeGreaterThan(ahead - 1);
  });

  it('no rock while the fire stands still: the waves come as much later', () => {
    const TPS = 1000 / TICK_MS;
    /** The tick of a run's first quake, the fire standing still up to `still` (the red front held back: the player lives). */
    const firstQuake = (still: number): { quake: number; warnedWhileStill: boolean } => {
      const run = new ArcadeRun(3);
      run.stillUntil = still;
      const red = run.redX;
      let warnedWhileStill = false;
      for (;;) {
        for (const e of run.advance()) {
          if (e.type === 'rockWarned' && run.tick <= still) warnedWhileStill = true;
          if (e.type === 'quake') return { quake: run.tick, warnedWhileStill };
        }
        run.redX = red;
      }
    };
    expect(firstQuake(0).quake).toBe(ROCKS_FROM_S * TPS);
    // over the first wave's time (60 s): none then, the first one 60 s of moving fire after
    const still = 70 * TPS;
    expect(firstQuake(still)).toEqual({
      quake: still + ROCKS_FROM_S * TPS,
      warnedWhileStill: false,
    });
  });
});
