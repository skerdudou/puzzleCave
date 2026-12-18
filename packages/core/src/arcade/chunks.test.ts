import { describe, expect, it } from 'vitest';
import { fromAscii } from '../ascii';
import { solve } from '../solver';
import { CHUNKS, CHUNK_HEIGHTS, familyOf, flipped, leftDoors, rightDoors } from './chunks';

/** The most rows a piece's edge may open. */
const MAX_DOORS = 3;

const DIRS = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
] as const;

/**
 * The piece crossed from its left door at row `ly` to its right door at row `ry`, entering with
 * no key: the piece as a small level (start at the one, exit at the other) solved by the game's
 * solver, under the game's rules (barrels into water or onto floor, never onto gravel; a key per
 * door). The water stops the player here rather than drowning them: the same ways through.
 */
function crosses(rows: readonly string[], ly: number, ry: number): boolean {
  const last = rows[0]!.length - 1;
  const level = rows.map((r, y) => {
    let s = r;
    if (y === ly) s = '@' + s.slice(1);
    if (y === ry) s = s.slice(0, last) + 'E';
    return s;
  });
  return solve(fromAscii(level), { timeoutMs: 20_000, maxMemoryMb: 256 }).status === 'solved';
}

/**
 * The cells reachable from (sx, sy) with the mechanic `needs` left out, everything else granted
 * for free: without pushing, barrels are walls and the water stays, but every door opens; without
 * doors, doors are walls, but barrels and water are walked through. More than the player could
 * ever reach (a superset): a way out it does not find does not exist. A flood fill, quick even
 * where the barrels' every placement would not be.
 */
function withoutIt(
  rows: readonly string[],
  sx: number,
  sy: number,
  needs: 'push' | 'door',
): Set<string> {
  const w = rows[0]!.length;
  const h = rows.length;
  const closed = needs === 'push' ? '#B~' : '#D';
  const seen = new Set<string>([`${sx},${sy}`]);
  const todo = [[sx, sy] as const];
  while (todo.length) {
    const [x0, y0] = todo.pop()!;
    for (const [dx, dy] of DIRS) {
      const [x, y] = [x0 + dx, y0 + dy];
      if (x < 0 || y < 0 || x >= w || y >= h || closed.includes(rows[y]![x]!)) continue;
      if (seen.has(`${x},${y}`)) continue;
      seen.add(`${x},${y}`);
      todo.push([x, y]);
    }
  }
  return seen;
}

describe('arcade families', () => {
  it('names each piece once, and each family after a piece of the catalogue that names none', () => {
    const ids = CHUNKS.map((d) => d.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const def of CHUNKS) {
      const head = CHUNKS.find((d) => d.id === familyOf(def));
      expect(head, def.id).toBeDefined();
      expect(head!.family, def.id).toBeUndefined();
    }
  });
});

describe('arcade pieces', () => {
  for (const def of CHUNKS)
    describe(def.id, () => {
      it('is drawn right', () => {
        expect(CHUNK_HEIGHTS).toContain(def.rows.length);
        const w = def.rows[0]!.length;
        for (const r of def.rows) {
          expect(r).toHaveLength(w);
          expect(r).toMatch(/^[.,#~BkD]+$/);
        }
        expect(leftDoors(def.rows).length).toBeGreaterThan(0);
        expect(rightDoors(def.rows).length).toBeGreaterThan(0);
      });
      it(`opens at most ${MAX_DOORS} rows on each edge (the way is the piece's, not the player's)`, () => {
        expect(leftDoors(def.rows).length).toBeLessThanOrEqual(MAX_DOORS);
        expect(rightDoors(def.rows).length).toBeLessThanOrEqual(MAX_DOORS);
      });
      // the first pieces (7 rows, walls only) may be plain
      if (def.rows.length > 7 || def.level > 0)
        it('has no row open from edge to edge (no straight way through)', () => {
          for (const r of def.rows) expect(r, r).toMatch(/[#~BD]/);
        });
      const needs = def.needs;
      if (needs)
        it(`cannot be crossed without ${needs === 'push' ? 'pushing a barrel' : 'opening a door'}`, () => {
          for (const rows of [def.rows, flipped(def.rows)]) {
            const last = rows[0]!.length - 1;
            const goals = rightDoors(rows).map((ry) => `${last},${ry}`);
            for (const y of leftDoors(rows)) {
              const r = withoutIt(rows, 0, y, needs);
              for (const g of goals) expect(r.has(g), `${y} → ${g}`).toBe(false);
            }
          }
        });
      for (const [name, rows] of [
        ['as drawn', def.rows],
        ['upside down', flipped(def.rows)],
      ] as const)
        it(`leads from each left door to every right door (${name})`, () => {
          for (const y of leftDoors(rows))
            for (const ry of rightDoors(rows))
              expect(crosses(rows, y, ry), `${y} → ${ry}`).toBe(true);
        });
    });
});

/**
 * Every key of the piece picked, entering at row `ly` with no key, and then a right door reached
 * (I Want It All, an achievement of the game): a breadth-first search over the barrels, the water
 * filled, the keys picked, the doors opened, the keys held and the player's region (the cells
 * reachable without a push, a key or a door). The rules as `crosses`: a barrel onto floor or into
 * water (it sinks, the cell walkable), never onto gravel, a wall, a barrel, a key or a closed
 * door; a door takes a key held; the water stops the player.
 */
function allKeysThenOut(rows: readonly string[], ly: number): boolean {
  const w = rows[0]!.length;
  const h = rows.length;
  const at = (x: number, y: number) => rows[y]![x]!;
  const cells = (ch: string) =>
    rows.flatMap((r, y) => [...r].flatMap((c, x) => (c === ch ? [y * w + x] : [])));
  const keys = cells('k');
  const doors = cells('D');
  const all = (1 << keys.length) - 1;
  const step = (i: number, dx: number, dy: number) => {
    const x = (i % w) + dx;
    const y = Math.floor(i / w) + dy;
    return x < 0 || y < 0 || x >= w || y >= h ? -1 : y * w + x;
  };
  interface State {
    barrels: number[];
    water: number[];
    picked: number;
    opened: number;
    held: number;
    region: Set<number>;
  }
  const seen = new Set<string>();
  const queue: State[] = [];
  const add = (s: Omit<State, 'region'>, from: number) => {
    const barrels = new Set(s.barrels);
    const water = new Set(s.water);
    const closed = (i: number) => {
      const x = i % w;
      const y = Math.floor(i / w);
      const k = keys.indexOf(i);
      const d = doors.indexOf(i);
      return (
        at(x, y) === '#' ||
        barrels.has(i) ||
        water.has(i) ||
        (k >= 0 && !((s.picked >> k) & 1)) ||
        (d >= 0 && !((s.opened >> d) & 1))
      );
    };
    const region = new Set([from]);
    const todo = [from];
    while (todo.length) {
      const c = todo.pop()!;
      for (const [dx, dy] of DIRS) {
        const n = step(c, dx, dy);
        if (n >= 0 && !region.has(n) && !closed(n)) {
          region.add(n);
          todo.push(n);
        }
      }
    }
    const id = [s.barrels, s.water, s.picked, s.opened, s.held, Math.min(...region)].join('|');
    if (seen.has(id)) return;
    seen.add(id);
    queue.push({ ...s, region });
  };
  add({ barrels: cells('B'), water: cells('~'), picked: 0, opened: 0, held: 0 }, ly * w);
  for (let q = 0; q < queue.length; q++) {
    const s = queue[q]!;
    if (s.picked === all && rightDoors(rows).some((ry) => s.region.has(ry * w + w - 1)))
      return true;
    for (const c of s.region)
      for (const [dx, dy] of DIRS) {
        const n = step(c, dx, dy);
        if (n < 0 || s.region.has(n) || at(n % w, Math.floor(n / w)) === '#') continue;
        if (s.water.includes(n)) continue;
        const k = keys.indexOf(n);
        const d = doors.indexOf(n);
        if (k >= 0 && !((s.picked >> k) & 1)) {
          add({ ...s, picked: s.picked | (1 << k), held: s.held + 1 }, n);
        } else if (d >= 0 && !((s.opened >> d) & 1)) {
          if (s.held > 0) add({ ...s, opened: s.opened | (1 << d), held: s.held - 1 }, n);
        } else if (s.barrels.includes(n)) {
          const t = step(n, dx, dy);
          if (t < 0 || s.barrels.includes(t)) continue;
          const tc = at(t % w, Math.floor(t / w));
          if (tc === '#' || tc === ',') continue;
          const tk = keys.indexOf(t);
          const td = doors.indexOf(t);
          if (tk >= 0 && !((s.picked >> tk) & 1)) continue;
          if (td >= 0 && !((s.opened >> td) & 1)) continue;
          const rest = s.barrels.filter((b) => b !== n);
          const sinks = s.water.includes(t);
          add(
            {
              ...s,
              barrels: sinks ? rest : [...rest, t].sort((a, b) => a - b),
              water: sinks ? s.water.filter((x) => x !== t) : s.water,
            },
            n,
          );
        }
      }
  }
  return false;
}

// Slow (about 3 minutes): `npx vitest run --mode slow packages/core/src/arcade/chunks.test.ts -t "I Want It All"`.
// To run again after any change to bomberman13b.
describe.skipIf(!process.env.SLOW)('bomberman13b (I Want It All)', () => {
  const def = CHUNKS.find((d) => d.id === 'bomberman13b')!;
  for (const [way, rows] of [
    ['as drawn', def.rows],
    ['upside down', flipped(def.rows)],
  ] as const)
    for (const y of leftDoors(rows))
      it(`its 5 keys can all be picked, then the way out: ${way}, in at row ${y}`, () => {
        expect(rows.join('').split('k').length - 1).toBe(5);
        expect(allKeysThenOut(rows, y)).toBe(true);
      }, 120_000);
});
