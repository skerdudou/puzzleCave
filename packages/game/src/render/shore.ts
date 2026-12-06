// The sunken shore: water sits about 2 px below the floor (a dark bank face and its shadow under a
// bank to the north, softer shadow along banks to the west and east and at an inner corner under
// one, a light lip along a bank to the south). One water texture per shore, chosen by the
// neighbours like the walls' (autotile.ts) and made at start from the plain water and floor
// (BootScene), like the walls' shadow on the floor (wallShadow.ts): only WATER.png is a file.
import type { Rgba } from './upscale';
import { SIDE_LIGHT } from './wallShadow';

const TILE = 16;
/** The bank face under a bank to the north: the floor's edge in the dark (its light kept). */
export const FACE_LIGHT = 0.6;
/** The water's light kept in the row under that face. */
export const UNDER_FACE_LIGHT = 0.8;
/** The water's light kept in the softer shadow (the row after, the sides, the inner corners). */
export const BANK_LIGHT = SIDE_LIGHT;
/** What the light lip along a bank to the south adds to the water's colour. */
export const LIP_LIFT = 21;

/** Which neighbours of a water cell are not water (the edge of the board counts as a bank). */
export interface Shore {
  n: boolean;
  w: boolean;
  e: boolean;
  s: boolean;
  /** the corners above: only told apart where both sides beside them are water */
  nw: boolean;
  ne: boolean;
}

/** The shore of the water cell at (x, y); `isWater` false outside the board. */
export function shoreAt(isWater: (x: number, y: number) => boolean, x: number, y: number): Shore {
  const n = !isWater(x, y - 1);
  const w = !isWater(x - 1, y);
  const e = !isWater(x + 1, y);
  return {
    n,
    w,
    e,
    s: !isWater(x, y + 1),
    nw: !n && !w && !isWater(x - 1, y - 1),
    ne: !n && !e && !isWater(x + 1, y - 1),
  };
}

/** The texture of a shore: WATER, or WATER_ and its banks (NWES) and corners (cNW, cNE). */
export function shoreTexture(s: Shore): string {
  const sides = (s.n ? 'N' : '') + (s.w ? 'W' : '') + (s.e ? 'E' : '') + (s.s ? 'S' : '');
  const parts = ['WATER', sides, s.nw ? 'cNW' : '', s.ne ? 'cNE' : ''].filter(Boolean);
  return parts.join('_');
}

/** Every shore a water cell can have (the corners only where they count). */
export function allShores(): Shore[] {
  const out: Shore[] = [];
  for (let m = 0; m < 64; m++) {
    const s: Shore = {
      n: !!(m & 1),
      w: !!(m & 2),
      e: !!(m & 4),
      s: !!(m & 8),
      nw: !!(m & 16),
      ne: !!(m & 32),
    };
    if (s.nw && (s.n || s.w)) continue;
    if (s.ne && (s.n || s.e)) continue;
    out.push(s);
  }
  return out;
}

/** Every water texture with a bank: its key and its shore (made at start; WATER is the file). */
export const SHORE_TEXTURES = allShores()
  .map((shore) => ({ key: shoreTexture(shore), shore }))
  .filter((t) => t.key !== 'WATER');

/** What a pixel of a water cell shows: the water, or a part of a bank. */
export type BankPart = 'water' | 'face' | 'underFace' | 'shadow' | 'lip';

/** The part of a bank at pixel (x, y) of the shore `s` (the north bank first, the sides, the lip). */
export function bankPart(s: Shore, x: number, y: number): BankPart {
  if (s.n && y < 3) return (['face', 'underFace', 'shadow'] as const)[y]!;
  const left = x === 0 && (s.w || (y === 0 && s.nw));
  const right = x === TILE - 1 && (s.e || (y === 0 && s.ne));
  if (left || right) return 'shadow';
  if (s.s && y === TILE - 1) return 'lip';
  return 'water';
}

/** The water (a 16×16 texture) on the shore `s`: a copy, its banks drawn; the face from `floor`. */
export function shoreArt(water: Rgba, floor: Rgba, s: Shore): Rgba {
  const data = water.data.slice();
  for (let y = 0; y < water.h; y++)
    for (let x = 0; x < water.w; x++) {
      const part = bankPart(s, x, y);
      if (part === 'water') continue;
      const k = (y * water.w + x) * 4;
      for (let c = 0; c < 3; c++) {
        const v = water.data[k + c]!;
        if (part === 'face') data[k + c] = Math.round(floor.data[k + c]! * FACE_LIGHT);
        else if (part === 'underFace') data[k + c] = Math.round(v * UNDER_FACE_LIGHT);
        else if (part === 'shadow') data[k + c] = Math.round(v * BANK_LIGHT);
        else data[k + c] = Math.min(255, v + LIP_LIFT);
      }
    }
  return { w: water.w, h: water.h, data };
}
