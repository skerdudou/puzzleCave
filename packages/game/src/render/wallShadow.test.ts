import { expect, test } from 'vitest';
import type { Terrain } from '@puzzlecave/core';
import { terrainTexture } from './terrainArt';
import {
  SHADED_TEXTURES,
  ROW_LIGHT,
  SIDE_LIGHT,
  allShadows,
  lightAt,
  shade,
  shadedTexture,
  wallShadowAt,
  type WallShadow,
} from './wallShadow';

const none: WallShadow = { n: false, w: false, e: false, nw: false, ne: false };

/** A terrain from rows of characters: # wall, . floor, ~ water, : gravel, > exit. */
function board(rows: string[]): { terrain: Terrain[]; width: number } {
  const kind: Record<string, Terrain> = {
    '#': 'wall',
    '.': 'floor',
    '~': 'water',
    ':': 'gravel',
    '>': 'exit',
  };
  return {
    terrain: rows
      .join('')
      .split('')
      .map((c) => kind[c]!),
    width: rows[0]!.length,
  };
}

test('no wall around: the texture as it is', () => {
  expect(shadedTexture('FLOOR', none)).toBe('FLOOR');
});

test('the shadow from the neighbours: the corners count only without a wall to the north', () => {
  const walls = new Set(['0,0', '1,0', '2,0', '0,1']);
  const isWall = (x: number, y: number) => walls.has(`${x},${y}`);
  expect(shadedTexture('FLOOR', wallShadowAt(isWall, 1, 1))).toBe('FLOOR~NW');
  expect(shadedTexture('FLOOR', wallShadowAt(isWall, 1, 2))).toBe('FLOOR~cNW');
  expect(shadedTexture('GRAVEL', wallShadowAt(isWall, 3, 1))).toBe('GRAVEL~cNW');
  walls.add('4,0');
  expect(shadedTexture('GRAVEL', wallShadowAt(isWall, 3, 1))).toBe('GRAVEL~cNW_cNE');
});

test('3 rows under a wall to the north, darker at its foot; 1 column beside one (shifted 3 rows down)', () => {
  const R = ROW_LIGHT.length;
  expect(R).toBe(3);
  const n = { ...none, n: true };
  expect([0, 1, 2, 3].map((y) => lightAt(n, 7, y))).toEqual([...ROW_LIGHT, 1]);
  expect(ROW_LIGHT[0]).toBeLessThan(ROW_LIGHT[1]);
  expect(ROW_LIGHT[1]).toBeLessThan(ROW_LIGHT[2]);
  const w = { ...none, w: true };
  expect(lightAt(w, 0, R - 1)).toBe(1);
  expect([lightAt(w, 0, R), lightAt(w, 0, 15)]).toEqual([SIDE_LIGHT, SIDE_LIGHT]);
  expect(lightAt(w, 1, 8)).toBe(1);
  const ne = { ...none, ne: true };
  expect([0, 1, 2].map((y) => lightAt(ne, 15, y))).toEqual([...ROW_LIGHT]);
  expect([lightAt(ne, 15, R), lightAt(ne, 14, 0)]).toEqual([1, 1]);
});

test('a shaded pixel keeps its light by its row, the others stay', () => {
  const art = { w: 16, h: 16, data: new Uint8Array(16 * 16 * 4).fill(200) };
  const out = shade(art, { ...none, n: true });
  expect(out.data[0]).toBe(Math.round(200 * ROW_LIGHT[0]));
  expect(out.data[16 * 4]).toBe(Math.round(200 * ROW_LIGHT[1]));
  expect(out.data[3]).toBe(200);
  expect(out.data[(3 * 16 + 5) * 4]).toBe(200);
  expect(art.data[0]).toBe(200);
});

test('the board: shadows on floor, gravel and exit, never on water or walls', () => {
  const { terrain, width } = board(['#####', '#.~:#', '#>..#']);
  const tex = (x: number, y: number) => terrainTexture(terrain, width, y * width + x);
  expect(tex(1, 1)).toBe('FLOOR~NW');
  expect(tex(2, 1)).toBe('WATER_NWES');
  expect(tex(3, 1)).toBe('GRAVEL~NE');
  expect(tex(1, 2)).toBe('EXIT~W_cNW');
  expect(tex(2, 2)).toBe('FLOOR');
  expect(tex(3, 2)).toBe('FLOOR~E_cNE');
  expect(tex(0, 0)).toBe('WALL_ES');
});

test('every shaded texture is made once, its name unique even ignoring case', () => {
  expect(allShadows()).toHaveLength(19);
  const keys = SHADED_TEXTURES.map((t) => t.key.toLowerCase());
  expect(new Set(keys).size).toBe(keys.length);
});
