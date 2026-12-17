import { ARCADE_CHUNKS, type Terrain } from '@puzzlecave/core';
import { terrainTexture } from '../render/terrainArt';
import { SHORE_TEXTURES, shoreArt } from '../render/shore';
import type { Rgba } from '../render/upscale';
import { SHADED_TEXTURES, shade } from '../render/wallShadow';

// An arcade piece drawn with the game's own art, for the list of the deadliest ones.

const TILE = 16;
const TERRAIN: Record<string, Terrain> = { '#': 'wall', '~': 'water', ',': 'gravel' };
const THINGS: Record<string, string> = { B: 'BLOCK', k: 'KEY', D: 'DOOR' };

/** The textures of a piece: one terrain per cell, and the things over it. */
export interface PieceTiles {
  width: number;
  height: number;
  terrain: string[];
  things: { x: number; y: number; texture: string }[];
}

/** The tiles of the piece `id`, or null for one that is no drawn piece (the open column). */
export function pieceTiles(id: string): PieceTiles | null {
  const rows = ARCADE_CHUNKS.find((c) => c.id === id)?.rows;
  if (!rows) return null;
  const width = rows[0]!.length;
  const cells = [...rows.join('')];
  const terrain = cells.map((c) => TERRAIN[c] ?? 'floor');
  return {
    width,
    height: rows.length,
    terrain: terrain.map((_, i) => terrainTexture(terrain, width, i)),
    things: cells.flatMap((c, i) => {
      const texture = THINGS[c];
      return texture ? [{ x: i % width, y: Math.floor(i / width), texture }] : [];
    }),
  };
}

const loaded = new Map<string, Promise<Rgba>>();

/** A texture file's pixels (each file fetched once). */
function pixels(name: string): Promise<Rgba> {
  let p = loaded.get(name);
  if (!p) {
    p = (async () => {
      const img = new Image();
      img.src = `textures/${name}.png`;
      await img.decode();
      const ctx = canvas(img.naturalWidth, img.naturalHeight)[1];
      ctx.drawImage(img, 0, 0);
      const d = ctx.getImageData(0, 0, img.naturalWidth, img.naturalHeight);
      return { w: d.width, h: d.height, data: new Uint8Array(d.data.buffer) };
    })();
    // a failed load is tried again at the next opening
    p.catch(() => loaded.delete(name));
    loaded.set(name, p);
  }
  return p;
}

function canvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return [c, c.getContext('2d', { willReadFrequently: true })!];
}

/** The art of a texture key: its file, or the shaded or banked one the game makes at start. */
async function art(key: string): Promise<Rgba> {
  const shaded = SHADED_TEXTURES.find((s) => s.key === key);
  if (shaded) return shade(await pixels(shaded.base), shaded.shadow);
  const shore = SHORE_TEXTURES.find((s) => s.key === key);
  if (shore) return shoreArt(await pixels('WATER'), await pixels('FLOOR'), shore.shore);
  return pixels(key);
}

/** Draws the tiles on a canvas of 16 px a cell. */
export async function drawPiece(t: PieceTiles): Promise<HTMLCanvasElement> {
  const keys = [...new Set([...t.terrain, ...t.things.map((x) => x.texture)])];
  const tiles = new Map(
    await Promise.all(
      keys.map(async (key): Promise<[string, HTMLCanvasElement]> => {
        const { w, h, data } = await art(key);
        const [c, ctx] = canvas(w, h);
        ctx.putImageData(new ImageData(new Uint8ClampedArray(data), w, h), 0, 0);
        return [key, c];
      }),
    ),
  );
  const [out, ctx] = canvas(t.width * TILE, t.height * TILE);
  t.terrain.forEach((key, i) =>
    ctx.drawImage(tiles.get(key)!, (i % t.width) * TILE, Math.floor(i / t.width) * TILE),
  );
  for (const { x, y, texture } of t.things) ctx.drawImage(tiles.get(texture)!, x * TILE, y * TILE);
  return out;
}
