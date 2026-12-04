// Small pebbles drawn over the terrain, for the eye only: a few scattered on the floor, and
// some at the foot of a barrel resting on gravel.
import type { Terrain } from '@puzzlecave/core';
import type { Rgba } from './upscale';

/** A pebble: its top-left in art px (it is 2×2), from the board's corner or the cell's. */
export interface Pebble {
  x: number;
  y: number;
}

/** The pebbles' greys (the gravel's own): lit from the top left. */
export const PEBBLE_LIGHT = 0x5c7678;
export const PEBBLE_MID = 0x4e5964;
export const PEBBLE_DARK = 0x312e3d;

/** A pebble's four pixels: offset from its top-left, colour. */
export const PEBBLE_PIXELS: readonly [number, number, number][] = [
  [0, 0, PEBBLE_LIGHT],
  [1, 0, PEBBLE_MID],
  [0, 1, PEBBLE_MID],
  [1, 1, PEBBLE_DARK],
];

/** The texture of the pebbles at the foot of a barrel on gravel (made at start, smoothed). */
export const FOOT_TEXTURE = 'BARREL_FOOT';

/** One floor cell in about this many gets a pebble or two. */
const FLOOR_ONE_IN = 5;

/** A number from 0 to 1, the same for a cell every time (a level always looks the same). */
function hash(x: number, y: number, salt: number): number {
  let h = Math.imul(x + 0x9e37, 0x85ebca6b) ^ Math.imul(y + 0x7f4a, 0xc2b2ae35) ^ salt;
  h = Math.imul(h ^ (h >>> 16), 0x45d9f3b);
  h ^= h >>> 13;
  return (h >>> 0) / 4294967296;
}

/**
 * The pebbles on floor cell (x, y), if any (art px, from the cell's corner; cells of `tile` px):
 * one cell in FLOOR_ONE_IN, the same ones every time.
 */
export function cellPebbles(x: number, y: number, tile: number): Pebble[] {
  if (hash(x, y, 1) * FLOOR_ONE_IN >= 1) return [];
  const n = hash(x, y, 2) < 0.1 ? 2 : 1;
  return Array.from({ length: n }, (_, k) => ({
    x: 2 + Math.floor(hash(x, y, 3 + k) * (tile - 5)),
    y: 2 + Math.floor(hash(x, y, 5 + k) * (tile - 5)),
  }));
}

/** The pebbles on the whole floor (art px, from the board's corner, cells of `tile` px). */
export function floorPebbles(terrain: readonly Terrain[], width: number, tile: number): Pebble[] {
  const out: Pebble[] = [];
  terrain.forEach((t, i) => {
    if (t !== 'floor') return;
    const [x, y] = [i % width, Math.floor(i / width)];
    for (const p of cellPebbles(x, y, tile)) out.push({ x: x * tile + p.x, y: y * tile + p.y });
  });
  return out;
}

/** The pebbles showing at the foot of a barrel on gravel (art px, from its cell's corner). */
export const BARREL_FOOT: readonly Pebble[] = [
  { x: 1, y: 13 },
  { x: 4, y: 14 },
  { x: 10, y: 14 },
  { x: 13, y: 13 },
];

/** The art of FOOT_TEXTURE: a cell (`tile` px), transparent but for the BARREL_FOOT pebbles. */
export function footArt(tile: number): Rgba {
  const data = new Uint8Array(tile * tile * 4);
  for (const p of BARREL_FOOT)
    for (const [dx, dy, rgb] of PEBBLE_PIXELS) {
      const k = ((p.y + dy) * tile + p.x + dx) * 4;
      data.set([(rgb >> 16) & 0xff, (rgb >> 8) & 0xff, rgb & 0xff, 0xff], k);
    }
  return { w: tile, h: tile, data };
}
