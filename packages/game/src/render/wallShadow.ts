// The walls stand above the floor: each casts a shadow, its own cell shifted 3 px down and widened
// 1 px on each side, onto the floor, the gravel and the exit around it (not on the water, sunken
// and shaded by its own banks, nor on other walls). On a cell, that is 3 rows along its top under
// a wall to the north, 1 column under a wall to the west or east (from row 3 down: the shadow is
// shifted), and 1 column of 3 rows at a top corner under a wall at that diagonal. Shaded as the
// water's banks are (WATER_N, WATER_W): darker right under the wall, lighter row after row, and
// lighter beside it.
// The shaded textures are made at start from the plain ones (BootScene), one per terrain and shadow.
import type { Rgba } from './upscale';

const TILE = 16;
/** How much light a pixel keeps (its colour multiplied) in each row below a wall, from its foot. */
export const ROW_LIGHT = [0.76, 0.85, 0.93] as const;
/** How much light a pixel keeps in the column beside a wall. */
export const SIDE_LIGHT = 0.89;
/** The terrains a wall's shadow falls on (their textures). */
export const SHADED_TERRAINS = ['FLOOR', 'GRAVEL', 'EXIT'] as const;

/** Which neighbours of a cell are walls casting a shadow on it. */
export interface WallShadow {
  n: boolean;
  w: boolean;
  e: boolean;
  /** the corners above: only told apart where there is no wall to the north (which covers them) */
  nw: boolean;
  ne: boolean;
}

/** The shadow on the cell at (x, y); `isWall` false outside the board. */
export function wallShadowAt(
  isWall: (x: number, y: number) => boolean,
  x: number,
  y: number,
): WallShadow {
  const n = isWall(x, y - 1);
  return {
    n,
    w: isWall(x - 1, y),
    e: isWall(x + 1, y),
    nw: !n && isWall(x - 1, y - 1),
    ne: !n && isWall(x + 1, y - 1),
  };
}

/** The suffix of a shadow ('' without one): its walls (NWE) and corners (cNW, cNE). */
export function shadowSuffix(s: WallShadow): string {
  const sides = (s.n ? 'N' : '') + (s.w ? 'W' : '') + (s.e ? 'E' : '');
  return [sides, s.nw ? 'cNW' : '', s.ne ? 'cNE' : ''].filter(Boolean).join('_');
}

/** The texture of `base` (FLOOR, GRAVEL, EXIT) under that shadow: `FLOOR` or `FLOOR~N_cNE`. */
export function shadedTexture(base: string, s: WallShadow): string {
  const suffix = shadowSuffix(s);
  return suffix ? `${base}~${suffix}` : base;
}

/** Every shadow a cell can have, but none (the corners only where they count). */
export function allShadows(): WallShadow[] {
  const out: WallShadow[] = [];
  for (let m = 1; m < 32; m++) {
    const s: WallShadow = {
      n: !!(m & 1),
      w: !!(m & 2),
      e: !!(m & 4),
      nw: !!(m & 8),
      ne: !!(m & 16),
    };
    if (s.n && (s.nw || s.ne)) continue;
    out.push(s);
  }
  return out;
}

/** How much light the cell's pixel (x, y) keeps under the shadow `s` (1: none). */
export function lightAt(s: WallShadow, x: number, y: number): number {
  if (y < ROW_LIGHT.length) {
    // the rows below a wall to the north, or below one at a top corner (in its widened column)
    const under = s.n || (x === 0 && s.nw) || (x === TILE - 1 && s.ne);
    return under ? ROW_LIGHT[y]! : 1;
  }
  return (x === 0 && s.w) || (x === TILE - 1 && s.e) ? SIDE_LIGHT : 1;
}

/** `art` (a 16×16 terrain texture) under the shadow `s`: a copy, its shaded pixels darker. */
export function shade(art: Rgba, s: WallShadow): Rgba {
  const data = art.data.slice();
  for (let y = 0; y < art.h; y++)
    for (let x = 0; x < art.w; x++) {
      const light = lightAt(s, x, y);
      if (light === 1) continue;
      const k = (y * art.w + x) * 4;
      for (let c = 0; c < 3; c++) data[k + c] = Math.round(data[k + c]! * light);
    }
  return { w: art.w, h: art.h, data };
}

/** Every shaded texture: its key, its base texture and its shadow (made at start). */
export const SHADED_TEXTURES = SHADED_TERRAINS.flatMap((base) =>
  allShadows().map((s) => ({ key: shadedTexture(base, s), base, shadow: s })),
);
