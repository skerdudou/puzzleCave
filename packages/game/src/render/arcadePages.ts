import type Phaser from 'phaser';
import { arcade, type Terrain } from '@puzzlecave/core';
import { PEBBLE_PIXELS, cellPebbles } from './decor';
import { SMOOTH_FACTOR, addPixels, texturePixels, xbr } from './smoothing';
import { terrainTexture } from './terrainArt';
import { crop, type Rgba } from './upscale';

const { ROWS } = arcade;
type Run = InstanceType<typeof arcade.ArcadeRun>;

const TILE = 16;
/** The terrain is drawn by pages of this many columns, each smoothed whole (xBR). */
export const PAGE = 8;
/** How strongly the pebbles scattered on the floor show (as on the board). */
const FLOOR_PEBBLE_ALPHA = 0.5;

/** Each terrain texture's art pixels (assembling the pages). */
const tilePixels = new Map<string, Rgba>();
let pageSerial = 0;

/**
 * The arcade's terrain, drawn by pages of PAGE columns, each one texture (smoothed through xBR
 * when the art is): made as they come into view, dropped once behind the fire. One for each run;
 * its images go at the bottom of the strip's container.
 */
export class ArcadePages {
  /** the pages, by page number (columns PAGE × n to PAGE × n + PAGE − 1) */
  private readonly pages = new Map<number, Phaser.GameObjects.Image>();
  /** the cells where a barrel sank ("x,y"): drawn as water still */
  private readonly sunk = new Set<string>();

  constructor(
    private readonly scene: Phaser.Scene,
    private readonly world: Phaser.GameObjects.Container,
    private readonly run: Run,
    private readonly smooth: boolean,
  ) {}

  /**
   * The pages in view made (one ahead too), the ones left behind gone. `camX` the view's first
   * column, `viewCols` the columns it shows.
   */
  draw(camX: number, viewCols: number): void {
    const first = Math.floor((camX - 1) / PAGE);
    const last = Math.floor((camX + viewCols + 1) / PAGE) + 1;
    for (const p of [...this.pages.keys()]) if (p < first) this.dropPage(p);
    // one page made a frame at most (xBR takes a few ms): the one ahead is ready in time
    for (let p = first; p <= last; p++)
      if (!this.pages.has(p)) {
        this.makePage(p);
        if (p > first) break;
      }
  }

  /**
   * A barrel sunk at (x, y): the run has its cell as floor now, but it stays drawn as water, the
   * barrel in it (ArcadeScene), as on the board. The pages already made do not change; one made
   * again later draws the cell as water too.
   */
  sank(x: number, y: number): void {
    this.sunk.add(`${x},${y}`);
  }

  /** The terrain drawn at cell (x, y): a sunk barrel's cell as water, the fallen rocks' floor. */
  terrainAt(x: number, y: number): Terrain {
    const c = this.sunk.has(`${x},${y}`) ? 'water' : this.run.cell(x, y);
    return c === 'rock' ? 'floor' : c;
  }

  /** The terrain's art drawn at cell (x, y) when it is drawn as water (its banks); else null. */
  waterArt(x: number, y: number): string | null {
    if (this.terrainAt(x, y) !== 'water') return null;
    const around: Terrain[] = [];
    for (let dy = -1; dy <= 1; dy++)
      for (let dx = -1; dx <= 1; dx++) around.push(this.terrainAt(x + dx, y + dy));
    return terrainTexture(around, 3, 4);
  }

  /** Every page gone, and their textures. */
  destroy(): void {
    for (const p of [...this.pages.keys()]) this.dropPage(p);
  }

  /**
   * Page `p`: its columns' art assembled (with a column more each side, so that the smoothing
   * meets the next page's without a seam), through xBR when smoothing, as one texture; a sunk
   * barrel's cell is drawn as the water it was.
   */
  private makePage(p: number): void {
    const x0 = p * PAGE - 1;
    const cols = PAGE + 2;
    // the terrain read one more column each side again: the walls' joins, the banks
    const tw = cols + 2;
    const terrain: Terrain[] = [];
    for (let y = 0; y < ROWS; y++)
      for (let i = 0; i < tw; i++) terrain.push(this.terrainAt(x0 - 1 + i, y));
    const small: Rgba = {
      w: cols * TILE,
      h: ROWS * TILE,
      data: new Uint8Array(cols * TILE * ROWS * TILE * 4),
    };
    for (let y = 0; y < ROWS; y++)
      for (let i = 0; i < cols; i++) {
        const j = y * tw + i + 1;
        const key = terrainTexture(terrain, tw, j);
        let art = tilePixels.get(key);
        if (!art) tilePixels.set(key, (art = texturePixels(this.scene.textures, key)));
        for (let r = 0; r < TILE; r++)
          small.data.set(
            art.data.subarray(r * TILE * 4, (r + 1) * TILE * 4),
            ((y * TILE + r) * small.w + i * TILE) * 4,
          );
        if (terrain[j] === 'floor') pebbles(small, i, y, x0 + i);
        else if (solidRock(terrain, tw, i + 1, y)) rockFill(small, i, y, x0 + i);
      }
    const F = this.smooth ? SMOOTH_FACTOR : 1;
    const big = this.smooth ? xbr(small) : small;
    const key = `arcade-page-${++pageSerial}`;
    addPixels(
      this.scene.textures,
      key,
      crop(big, TILE * F, 0, PAGE * TILE * F, big.h),
      true,
      this.smooth,
    );
    const img = this.scene.add
      .image(p * PAGE * TILE, 0, key)
      .setOrigin(0)
      .setScale(1 / F);
    this.world.addAt(img, 0);
    this.pages.set(p, img);
  }

  private dropPage(p: number): void {
    const img = this.pages.get(p);
    if (!img) return;
    drop(this.scene, img);
    this.pages.delete(p);
  }
}

/** A page's image gone, and its texture (each page has its own). */
function drop(scene: Phaser.Scene, img: Phaser.GameObjects.Image): void {
  const key = img.texture.key;
  img.destroy();
  if (scene.textures.exists(key)) scene.textures.remove(key);
}

/** Cell (tx, y) of `terrain` (`tw` wide) is wall all round: deep in the rock. */
function solidRock(terrain: readonly Terrain[], tw: number, tx: number, y: number): boolean {
  for (let dy = -1; dy <= 1; dy++)
    for (let dx = -1; dx <= 1; dx++) {
      const [x, yy] = [tx + dx, y + dy];
      if (yy < 0 || yy >= ROWS || x < 0 || x >= tw) continue;
      if (terrain[yy * tw + x] !== 'wall') return false;
    }
  return true;
}

/**
 * Deep rock at cell (x, y), page column `i`: dark, with a faint grain (the same each time), so
 * that it never reads as floor. Its edge with the walls' art blends through the smoothing.
 */
function rockFill(small: Rgba, i: number, y: number, x: number): void {
  for (let ay = 0; ay < TILE; ay++)
    for (let ax = 0; ax < TILE; ax++) {
      const n = Math.sin((x * TILE + ax) * 12.9898 + (y * TILE + ay) * 78.233) * 43758.5453;
      const grain = n - Math.floor(n) < 0.12 ? 8 : 0;
      const k = ((y * TILE + ay) * small.w + i * TILE + ax) * 4;
      small.data.set([0x16 + grain, 0x14 + grain, 0x1d + grain, 255], k);
    }
}

/** The pebbles of floor cell (x, y) painted into the page at its column `i`. */
function pebbles(small: Rgba, i: number, y: number, x: number): void {
  for (const pb of cellPebbles(x, y, TILE))
    for (const [dx, dy, rgb] of PEBBLE_PIXELS) {
      const [ax, ay] = [pb.x + dx, pb.y + dy];
      if (ax < 0 || ay < 0 || ax >= TILE || ay >= TILE) continue;
      const k = ((y * TILE + ay) * small.w + i * TILE + ax) * 4;
      [(rgb >> 16) & 0xff, (rgb >> 8) & 0xff, rgb & 0xff].forEach((c, n) => {
        const v = small.data[k + n]!;
        small.data[k + n] = Math.round(v + (c - v) * FLOOR_PEBBLE_ALPHA);
      });
    }
}
