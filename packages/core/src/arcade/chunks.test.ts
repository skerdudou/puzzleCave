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
