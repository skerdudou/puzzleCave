// The texture of a terrain cell after its neighbours: the walls' joins (autotile.ts), the water's
// banks (shore.ts), and the walls' shadow on the floor, the gravel and the exit (wallShadow.ts).
import type { Terrain } from '@puzzlecave/core';
import { wallMask, wallTexture } from './autotile';
import { shoreAt, shoreTexture } from './shore';
import { shadedTexture, wallShadowAt } from './wallShadow';

const TERRAIN_TEX: Record<Exclude<Terrain, 'wall' | 'water'>, string> = {
  floor: 'FLOOR',
  gravel: 'GRAVEL',
  exit: 'EXIT',
};

/** The texture of cell `i` of a terrain `width` cells wide. */
export function terrainTexture(terrain: readonly Terrain[], width: number, i: number): string {
  const height = terrain.length / width;
  const is = (kind: Terrain) => (x: number, y: number) =>
    x >= 0 && y >= 0 && x < width && y < height && terrain[y * width + x] === kind;
  const [x, y] = [i % width, Math.floor(i / width)];
  const t = terrain[i]!;
  if (t === 'wall') return wallTexture(wallMask(is('wall'), x, y));
  if (t === 'water') return shoreTexture(shoreAt(is('water'), x, y));
  return shadedTexture(TERRAIN_TEX[t], wallShadowAt(is('wall'), x, y));
}
