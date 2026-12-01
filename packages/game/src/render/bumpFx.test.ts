import { expect, test } from 'vitest';
import {
  BUMP_BACK_MS,
  BUMP_OUT_MS,
  BUMP_PX,
  PEBBLES_MS,
  chocPixels,
  contactPoint,
  pebbles,
  recoil,
} from './bumpFx';

test('the spec values: 1 px, 70 ms out, 130 ms back', () => {
  expect([BUMP_PX, BUMP_OUT_MS, BUMP_BACK_MS, PEBBLES_MS]).toEqual([1, 70, 130, 600]);
});

test('recoil: out to 1 at 70 ms, back to 0 at 200 ms, rest after', () => {
  expect(recoil(0)).toBe(0);
  expect(recoil(35)).toBeGreaterThan(0);
  expect(recoil(35)).toBeLessThan(1);
  expect(recoil(70)).toBe(1);
  expect(recoil(135)).toBeGreaterThan(0);
  expect(recoil(135)).toBeLessThan(1);
  expect(recoil(200)).toBe(0);
  expect(recoil(500)).toBe(0);
});

test('contact point: the middle of the border between the barrel and the cell it is pushed to', () => {
  expect(contactPoint({ x: 2, y: 3 }, 'right')).toEqual({ x: 48, y: 56 });
  expect(contactPoint({ x: 2, y: 3 }, 'left')).toEqual({ x: 32, y: 56 });
  expect(contactPoint({ x: 2, y: 3 }, 'up')).toEqual({ x: 40, y: 48 });
  expect(contactPoint({ x: 2, y: 3 }, 'down')).toEqual({ x: 40, y: 64 });
});

test('pebbles stay inside the gravel cell, their shadow included (not on a wall next to it)', () => {
  const DIRS = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] } as const;
  for (const [dir, [dx, dy]] of Object.entries(DIRS) as [keyof typeof DIRS, [number, number]][]) {
    const c = contactPoint({ x: 2, y: 3 }, dir);
    const cell = { x: (2 + dx) * 16, y: (3 + dy) * 16 };
    for (let i = 0; i <= 20; i++)
      for (const p of pebbles(dir, i / 20)) {
        // on the ground a pebble is 2 × 2 px from (x, y - 1), its shadow at y + 1 (a hop may
        // rise over the barrel's cell: drawn under the barrel, it does not show there)
        const x = Math.round(c.x + p.x);
        const y = Math.round(c.y + p.y);
        const where = `${dir} t=${i / 20}: (${x}, ${y})`;
        expect(x >= cell.x && x + 1 < cell.x + 16, where).toBe(true);
        expect(y - 1 >= cell.y && y + 1 < cell.y + 16, where).toBe(true);
      }
  }
});

test('pebbles: three, on the ground at the start and once landed, gone at the end', () => {
  const start = pebbles('right', 0);
  expect(start).toHaveLength(3);
  expect(start.every((p) => p.z === 0 && p.alpha === 1)).toBe(true);
  expect(pebbles('right', 0.2).some((p) => p.z > 0)).toBe(true); // in the air
  expect(pebbles('right', 0.5).every((p) => p.z === 0)).toBe(true); // landed
  expect(pebbles('right', 1).every((p) => p.alpha === 0)).toBe(true);
  // kicked forward, into the gravel
  expect(pebbles('right', 0.5).every((p) => p.x > 0)).toBe(true);
});

const key = (ps: { x: number; y: number }[]) => ps.map((p) => `${p.x},${p.y}`).sort();

test('choc: 4 strokes of 2 px on the barrel side of the contact, then 1 px further', () => {
  const now = chocPixels('right', 0);
  expect(now).toHaveLength(8);
  expect(now.every((p) => p.x <= 0 && p.alpha === 1)).toBe(true);
  const later = chocPixels('right', 0.75);
  expect(later.every((p) => p.alpha === 0.6)).toBe(true);
  expect(key(later)).not.toEqual(key(now));
});

test('choc: the same strokes turned with the push', () => {
  // right → up is a quarter turn: (x, y) → (y, -x)
  const turned = chocPixels('right', 0).map((p) => ({ x: p.y, y: -p.x }));
  expect(key(chocPixels('up', 0))).toEqual(key(turned));
});
