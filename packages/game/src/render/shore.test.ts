import { expect, test } from 'vitest';
import { SHORE_TEXTURES, bankPart, shoreArt, shoreAt, shoreTexture, type Shore } from './shore';

const none: Shore = { n: false, w: false, e: false, s: false, nw: false, ne: false };

test('no bank: the water as it is', () => {
  expect(shoreTexture(none)).toBe('WATER');
});

test('the shore from the neighbours: the corners count only between two water sides', () => {
  const pool = new Set(['1,1', '2,1', '1,2', '2,2']);
  const isWater = (x: number, y: number) => pool.has(`${x},${y}`);
  expect(shoreTexture(shoreAt(isWater, 1, 1))).toBe('WATER_NW');
  expect(shoreTexture(shoreAt(isWater, 2, 2))).toBe('WATER_ES');
  pool.add('1,0');
  pool.add('0,1');
  pool.add('2,0');
  expect(shoreTexture(shoreAt(isWater, 1, 1))).toBe('WATER_cNW');
});

test('every bank texture is made once, its name unique even ignoring case', () => {
  const keys = SHORE_TEXTURES.map((t) => t.key.toLowerCase());
  expect(keys).toHaveLength(25);
  expect(new Set(keys).size).toBe(keys.length);
  expect(keys).not.toContain('water');
});

test('the banks: face and shadow under the north, a shadow column at the sides, a lip south', () => {
  const nwes = { ...none, n: true, w: true, e: true, s: true };
  expect([0, 1, 2, 3].map((y) => bankPart(nwes, 5, y))).toEqual([
    'face',
    'underFace',
    'shadow',
    'water',
  ]);
  // the north bank over the side columns, the side columns over the lip
  expect([bankPart(nwes, 0, 0), bankPart(nwes, 0, 8), bankPart(nwes, 15, 15)]).toEqual([
    'face',
    'shadow',
    'shadow',
  ]);
  expect(bankPart(nwes, 5, 15)).toBe('lip');
  const corners = { ...none, nw: true, ne: true };
  expect([bankPart(corners, 0, 0), bankPart(corners, 15, 0)]).toEqual(['shadow', 'shadow']);
  expect([bankPart(corners, 0, 1), bankPart(corners, 1, 0)]).toEqual(['water', 'water']);
});

test('the bank art: made from the water, the face from the floor, the open water kept', () => {
  const plain = (rgb: number[]) => ({
    w: 16,
    h: 16,
    data: Uint8Array.from({ length: 16 * 16 * 4 }, (_, i) => (i % 4 === 3 ? 255 : rgb[i % 4]!)),
  });
  const water = plain([60, 70, 170]);
  const floor = plain([60, 65, 80]);
  const art = shoreArt(water, floor, { ...none, n: true, s: true });
  const at = (x: number, y: number) =>
    Array.from(art.data.subarray((y * 16 + x) * 4, (y * 16 + x) * 4 + 4));
  expect(at(5, 0)).toEqual([36, 39, 48, 255]);
  expect(at(5, 1)).toEqual([48, 56, 136, 255]);
  expect(at(5, 2)).toEqual([53, 62, 151, 255]);
  expect(at(5, 8)).toEqual([60, 70, 170, 255]);
  expect(at(5, 15)).toEqual([81, 91, 191, 255]);
  expect(water.data[0]).toBe(60);
});
