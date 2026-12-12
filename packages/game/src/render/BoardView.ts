import Phaser from 'phaser';
import { DELTA } from '@puzzlecave/core';
import type { BumpKind, Dir, GameEvent, GameState, ObjKind, Pos, Terrain } from '@puzzlecave/core';
import {
  BUMP_BACK_MS,
  BUMP_OUT_MS,
  BUMP_PX,
  CHOC_MS,
  PEBBLES_MS,
  chocPixels,
  contactPoint,
  pebbles,
  recoil,
} from './bumpFx';
import { sunkCells } from './sunk';
import { SunkBarrels } from './sunkBarrels';
import { SMOOTH_FACTOR, SPRITE_PAD, addPixels, smoothKey, texturePixels } from './smoothing';
import { cropClamped, type Rgba } from './upscale';
import { xbr } from './xbr';
import { mixTowards } from './ambience';
import { playerArt } from './playerArt';
import { terrainTexture } from './terrainArt';
import {
  FOOT_TEXTURE,
  PEBBLE_DARK,
  PEBBLE_LIGHT,
  PEBBLE_MID,
  PEBBLE_PIXELS,
  cellPebbles,
  floorPebbles,
  type Pebble,
} from './decor';
import type { BoardLayout } from './layout';
import { setDebug } from '../debug';

const TILE = 16;
const OBJ_TEX: Record<ObjKind, string> = { key: 'KEY', door: 'DOOR', block: 'BLOCK' };
/**
 * A barrel standing on gravel is drawn tilted by this much (degrees), around its centre, one way
 * or the other by the parity of its cell: it reads as resting on loose pebbles, not on the floor,
 * so the player sees that it can leave the gravel but never come back. Pushed off, it straightens
 * up during the slide.
 */
const GRAVEL_TILT_DEG = 10;
/** data key of a sprite drawn around its centre: its offset from the cell's corner (px) */
const CENTRED = 'centred';

/** each texture's art pixels (assembling the terrain, finding the open water) */
const tilePixels = new Map<string, Rgba>();
/**
 * The smoothed terrain is drawn one texture a cell. Each texture has a border of BORDER texels
 * taken from its neighbours, so that the smooth drawing blends a cell's edge with its real
 * neighbour (no seam); the frame CELL_FRAME is the cell itself.
 */
const BORDER = 1;
const CELL_FRAME = 'cell';
let cellSerial = 0;

/** A bump's choc (its pebbles are the gravel's greys, PEBBLE_*). */
const CHOC_COLOR = 0xc9ccd6;
/** How strongly the pebbles scattered on the floor show (they only dress it up). */
const FLOOR_PEBBLE_ALPHA = 0.5;

/** A still pebble, 2×2 art px with its top-left at (x, y). */
function drawPebble(g: Phaser.GameObjects.Graphics, x: number, y: number, alpha = 1): void {
  for (const [dx, dy, rgb] of PEBBLE_PIXELS) g.fillStyle(rgb, alpha).fillRect(x + dx, y + dy, 1, 1);
}

/**
 * A cell's art (TILE × TILE) with `pebbles` blended in at FLOOR_PEBBLE_ALPHA, the same pebble as
 * drawPebble: painted into the terrain before xBR, they are smoothed with the floor.
 */
function withPebbles(art: Rgba, pebbles: readonly Pebble[]): Rgba {
  if (!pebbles.length) return art;
  const data = art.data.slice();
  for (const p of pebbles)
    for (const [dx, dy, rgb] of PEBBLE_PIXELS) {
      const [x, y] = [p.x + dx, p.y + dy];
      if (x < 0 || y < 0 || x >= TILE || y >= TILE) continue;
      const k = (y * TILE + x) * 4;
      [(rgb >> 16) & 0xff, (rgb >> 8) & 0xff, rgb & 0xff].forEach((c, n) => {
        data[k + n] = Math.round(data[k + n]! + (c - data[k + n]!) * FLOOR_PEBBLE_ALPHA);
      });
    }
  return { w: art.w, h: art.h, data };
}
interface Pending {
  stop: () => void;
  finish: () => void;
  done: boolean;
}

export class BoardView {
  private readonly scene: Phaser.Scene;
  private layout: BoardLayout;
  private root: Phaser.GameObjects.Container | null = null;
  /** the keys, doors, blocks and the player: drawn anew by rebuild, the terrain staying */
  private items: Phaser.GameObjects.Container | null = null;
  private terrain: Phaser.GameObjects.Image[] = [];
  private objects: (Phaser.GameObjects.Image | null)[] = [];
  private player!: Phaser.GameObjects.Image;
  private pending: Pending[] = [];
  private width = 0;
  /** chapter colour of the terrain's gentle tint, kept across `rebuild` */
  private terrainTint: number | null = null;
  /** the art smoothed (smoothing.ts) */
  private smoothing: boolean;
  /** each cell's texture of the smoothed terrain */
  private cellKeys: string[] = [];
  /** the terrain the smoothed image shows (its description) */
  private shownTerrain: string | null = null;
  private height = 0;
  /**
   * The terrain drawn: the level's at its start, for good. A barrel pushed into the water stays
   * there, its cell still drawn as water (the board's terrain never changes during a level).
   */
  private readonly start: readonly Terrain[];
  /** the barrels sunk, their splashes and ripples (over the water, under the other things) */
  private sunk: SunkBarrels | null = null;
  /** the pebbles at the foot of each barrel resting on gravel, by cell */
  private feet: (Phaser.GameObjects.Image | null)[] = [];
  /** the effects drawn over the things (a bump's choc) */
  private topFxLayer: Phaser.GameObjects.Container | null = null;

  constructor(
    scene: Phaser.Scene,
    state: GameState,
    layout: BoardLayout,
    smoothing: boolean,
    start: readonly Terrain[],
  ) {
    this.scene = scene;
    this.layout = layout;
    this.smoothing = smoothing;
    this.start = start;
    this.rebuild(state);
  }

  /** A texture as drawn with the smoothing, and the scale that draws it 16 px a cell. */
  private tex(key: string): [string, number] {
    return [smoothKey(key, this.smoothing), this.smoothing ? 1 / SMOOTH_FACTOR : 1];
  }

  /**
   * The art `key` with its top-left at (x, y), or its row `up` there (art px; the player sticks out
   * upward). A smoothed sprite keeps a transparent border of SPRITE_PAD art px all round
   * (smoothSprite): the smooth drawing of a sprite moving between cells fades its edges out instead of
   * cutting them flat at the texture's edge; the origin steps over that border.
   */
  private image(x: number, y: number, key: string, up = 0): Phaser.GameObjects.Image {
    const [k, scale] = this.tex(key);
    const art = this.scene.textures.getFrame(key);
    const p = this.smoothing ? SPRITE_PAD : 0;
    return this.scene.add
      .image(x, y, k)
      .setOrigin(p / (art.width + 2 * p), (p + up) / (art.height + 2 * p))
      .setScale(scale);
  }

  rebuild(state: GameState): void {
    this.finishAll();
    // the board drawn already (an undo, a restart, a replay's jump back): its terrain never
    // changes, only the things on it are drawn anew
    if (this.root?.active) {
      this.sunk?.stopFx();
      this.items?.destroy();
      this.drawItems(state);
      return;
    }
    this.width = state.width;
    this.height = state.height;
    this.sunk?.stopFx();
    const root = this.scene.add.container(this.layout.x, this.layout.y).setScale(this.layout.scale);
    this.root = root;
    this.terrain = [];
    if (this.smoothing) {
      // the terrain smoothed whole (walls, water and floor continue from one cell to the next),
      // drawn a texture a cell
      this.smoothCells();
      this.terrain = state.terrain.map((_, i) => {
        const img = this.scene.add
          .image(
            (i % state.width) * TILE,
            Math.floor(i / state.width) * TILE,
            this.cellKeys[i]!,
            CELL_FRAME,
          )
          .setOrigin(0)
          .setScale(1 / SMOOTH_FACTOR);
        root.add(img);
        return img;
      });
    } else
      this.terrain = state.terrain.map((_, i) => {
        const img = this.image(
          (i % state.width) * TILE,
          Math.floor(i / state.width) * TILE,
          this.terrainKey(i),
        );
        root.add(img);
        return img;
      });
    this.applyTerrainTint();
    // a few pebbles on the floor, under everything else; the smoothed terrain has them painted
    // in already (paintCell)
    if (!this.smoothing) {
      const decor = this.scene.add.graphics();
      for (const p of floorPebbles(this.start, state.width, TILE))
        drawPebble(decor, p.x, p.y, FLOOR_PEBBLE_ALPHA);
      root.add(decor);
    }
    this.drawItems(state);
  }

  /** The keys, doors, blocks and the player, over the terrain (a layer of their own). */
  private drawItems(state: GameState): void {
    const items = this.scene.add.container(0, 0);
    this.items = items;
    this.root!.add(items);
    // the barrels sunk, then their splashes and ripples, under the other things
    const sunk = new SunkBarrels({
      scene: this.scene,
      image: (x, y, key) => this.image(x, y, key),
      texture: (key) => this.tex(key)[0],
      waterArt: (x, y) => {
        if (x < 0 || y < 0 || x >= this.width || y >= this.height) return null;
        const i = y * this.width + x;
        return this.start[i] === 'water' ? this.terrainKey(i) : null;
      },
    });
    this.sunk = sunk;
    items.add([sunk.layer, sunk.fxLayer]);
    for (const i of sunkCells(this.start, state.terrain))
      sunk.place(i % this.width, Math.floor(i / this.width));
    this.feet = state.objects.map(() => null);
    this.objects = state.objects.map((o, i) => {
      if (!o) return null;
      const x = i % state.width;
      const y = Math.floor(i / state.width);
      const img = this.image(x * TILE, y * TILE, OBJ_TEX[o]);
      if (o === 'block' && state.terrain[i] === 'gravel')
        img
          .setOrigin(0.5, 0.5)
          .setData(CENTRED, TILE / 2)
          .setPosition(x * TILE + TILE / 2, y * TILE + TILE / 2)
          .setAngle(((x + y) % 2 ? 1 : -1) * GRAVEL_TILT_DEG);
      items.add(img);
      if (o === 'block' && state.terrain[i] === 'gravel') {
        // a little of the gravel shows at its foot, over the barrel
        const foot = this.image(x * TILE, y * TILE, FOOT_TEXTURE);
        items.add(foot);
        this.feet[i] = foot;
      }
      return img;
    });
    // the player's art is 16×18: it sticks out 2 px upward
    this.player = this.image(state.player.x * TILE, state.player.y * TILE, 'player', 2);
    this.face(state.facing);
    if (state.status === 'drowned') this.player.setAlpha(0.4);
    items.add(this.player);
    this.topFxLayer = this.scene.add.container(0, 0);
    items.add(this.topFxLayer);
    this.report();
  }

  setLayout(layout: BoardLayout): void {
    this.layout = layout;
    this.root?.setPosition(layout.x, layout.y).setScale(layout.scale);
  }

  /** Centre of cell `p` in world coordinates (device px). */
  cellCentre(p: Pos): [number, number] {
    const { x, y, scale } = this.layout;
    return [x + (p.x + 0.5) * TILE * scale, y + (p.y + 0.5) * TILE * scale];
  }

  /** Centre of the player sprite in world coordinates (device px), following its slide. */
  heroCentre(): [number, number] {
    const { x, y, scale } = this.layout;
    return [x + (this.player.x + TILE / 2) * scale, y + (this.player.y + TILE / 2) * scale];
  }

  /**
   * Multiply tint towards the chapter colour (~12 %) on the terrain only: keys, doors, blocks
   * and the hero keep their exact colours. `null` clears it.
   */
  setTerrainTint(color: number | null): void {
    this.terrainTint = color;
    this.applyTerrainTint();
  }

  /** Immediately finishes all running animations (final positions). */
  finishAll(): void {
    const list = this.pending;
    this.pending = [];
    for (const p of list) {
      if (p.done) continue;
      p.done = true;
      p.stop();
      p.finish();
    }
  }

  apply(_state: GameState, events: GameEvent[], durationMs: number): void {
    this.finishAll();
    for (const e of events) {
      switch (e.type) {
        case 'turned':
          this.face(e.facing);
          break;
        case 'moved':
          this.slide(this.player, e.to, durationMs);
          this.sunk?.stepOn(e.to.x, e.to.y, durationMs);
          break;
        case 'pushed': {
          const from = this.at(e.from);
          const img = this.objects[from] ?? null;
          this.objects[from] = null;
          const foot = this.feet[from];
          if (foot) {
            // the barrel leaves the gravel: the pebbles at its foot fade away as it slides
            this.feet[from] = null;
            if (durationMs <= 0) foot.destroy();
            else
              this.scene.tweens.add({
                targets: foot,
                alpha: 0,
                duration: durationMs,
                onComplete: () => foot.destroy(),
              });
          }
          if (img) {
            this.objects[this.at(e.to)] = img;
            this.slide(img, e.to, durationMs);
          }
          break;
        }
        case 'blockSank': {
          const i = this.at(e.at);
          const img = this.objects[i] ?? null;
          this.objects[i] = null;
          // the barrel stays in the water: the terrain drawn does not change
          this.later(durationMs, () => {
            img?.destroy();
            this.sunk?.sink(e.at.x, e.at.y);
            this.report();
          });
          break;
        }
        case 'keyPicked':
        case 'doorOpened': {
          const i = this.at(e.at);
          const img = this.objects[i] ?? null;
          this.objects[i] = null;
          this.later(durationMs, () => img?.destroy());
          break;
        }
        case 'drowned':
          this.later(durationMs, () => this.player.setAlpha(0.4));
          break;
        case 'won':
          break;
      }
    }
  }

  /** The board gone, and the smoothed terrains it made (the level is left). */
  destroy(): void {
    this.finishAll();
    this.sunk?.stopFx();
    this.root?.destroy();
    this.root = null;
    this.items = null;
    this.terrain = [];
    for (const key of this.cellKeys)
      if (this.scene.textures.exists(key)) this.scene.textures.remove(key);
    this.cellKeys = [];
  }

  /** The player turned to `dir`: seen from the front, the back or in profile. */
  private face(dir: Dir): void {
    const { key, flip } = playerArt(dir);
    this.player.setTexture(this.tex(key)[0]).setFlipX(flip);
  }

  /** The art of the terrain at cell `i` (after its neighbours: walls' joins, banks, shadows). */
  private terrainKey(i: number): string {
    return terrainTexture(this.start, this.width, i);
  }

  /** For the e2e tests: the smoothed terrain shown (its description), else each cell's art. */
  private report(): void {
    setDebug({
      boardTerrain: this.smoothing ? this.shownTerrain : null,
      boardTiles: this.smoothing ? null : this.terrain.map((img) => img.texture.key),
      boardSunk: (this.sunk?.cells() ?? []).map((c) => this.at(c)).sort((a, b) => a - b),
    });
  }

  /**
   * A refused move (`kind`, from bumpOf): the hero, and the barrel he pushed, give BUMP_PX toward
   * the obstacle and come back; at the contact, pebbles out of gravel or a choc (the hero alone:
   * none). The recoil is pending like a slide: the next move finishes it at once, never waits.
   */
  bump(state: GameState, dir: Dir, kind: BumpKind): void {
    this.finishAll();
    const d = DELTA[dir];
    const dest = { x: state.player.x + d.x, y: state.player.y + d.y };
    const moving: [Phaser.GameObjects.Image, Pos][] = [[this.player, state.player]];
    const barrel = kind === 'hero' ? null : (this.objects[this.at(dest)] ?? null);
    if (barrel) moving.push([barrel, dest]);
    const place = (r: number) => {
      for (const [img, cell] of moving)
        if (img.active) {
          const c = (img.getData(CENTRED) as number | undefined) ?? 0;
          img.setPosition(
            cell.x * TILE + c + d.x * BUMP_PX * r,
            cell.y * TILE + c + d.y * BUMP_PX * r,
          );
        }
    };
    const entry: Pending = { stop: () => {}, finish: () => place(0), done: false };
    const total = BUMP_OUT_MS + BUMP_BACK_MS;
    const tween = this.scene.tweens.addCounter({
      from: 0,
      to: total,
      duration: total,
      onUpdate: (tw) => {
        if (!entry.done) place(recoil(tw.getValue() ?? 0));
      },
      onComplete: () => {
        if (entry.done) return;
        entry.done = true;
        place(0);
      },
    });
    entry.stop = () => tween.stop();
    this.pending.push(entry);
    if (kind === 'hero') return;
    const c = contactPoint(dest, dir);
    if (kind === 'gravel') {
      this.sunk?.effect(BUMP_OUT_MS, PEBBLES_MS, (g, t) => {
        for (const p of pebbles(dir, t)) {
          const x = Math.round(c.x + p.x);
          const y = Math.round(c.y + p.y);
          const top = y - p.z;
          if (p.z > 0) g.fillStyle(PEBBLE_DARK, p.alpha).fillRect(x, y + 1, 2, 1);
          g.fillStyle(PEBBLE_LIGHT, p.alpha).fillRect(x, top - 1, 1, 1);
          g.fillStyle(PEBBLE_MID, p.alpha)
            .fillRect(x + 1, top - 1, 1, 1)
            .fillRect(x, top, 1, 1);
          g.fillStyle(PEBBLE_DARK, p.alpha).fillRect(x + 1, top, 1, 1);
        }
      });
      return;
    }
    this.sunk?.effect(
      BUMP_OUT_MS,
      CHOC_MS,
      (g, t) => {
        for (const p of chocPixels(dir, t))
          g.fillStyle(CHOC_COLOR, p.alpha).fillRect(
            Math.round(c.x + p.x),
            Math.round(c.y + p.y),
            1,
            1,
          );
      },
      this.topFxLayer ?? undefined,
    );
  }

  /** A texture's art pixels (kept). */
  private art(key: string): Rgba {
    let art = tilePixels.get(key);
    if (!art) tilePixels.set(key, (art = texturePixels(this.scene.textures, key)));
    return art;
  }

  /** The whole terrain assembled from the art, through xBR, and every cell sent (once a level). */
  private smoothCells(): void {
    const w = this.width * TILE;
    const h = this.height * TILE;
    const small: Rgba = { w, h, data: new Uint8Array(w * h * 4) };
    this.start.forEach((_, i) => this.paintCell(small, i));
    const big = xbr(small);
    this.shownTerrain = `${this.width}:${this.start.join(',')}`;
    for (let i = 0; i < this.start.length; i++) this.sendCell(i, big);
  }

  /** Cell `i` of the smoothed terrain `big` as its texture, with its border; its image follows. */
  private sendCell(i: number, big: Rgba): void {
    const textures = this.scene.textures;
    const size = TILE * SMOOTH_FACTOR;
    const [cx, cy] = [i % this.width, Math.floor(i / this.width)];
    const key = `board-cell-${++cellSerial}`;
    addPixels(
      textures,
      key,
      cropClamped(
        big,
        cx * size - BORDER,
        cy * size - BORDER,
        size + 2 * BORDER,
        size + 2 * BORDER,
      ),
      true,
    );
    textures.get(key).add(CELL_FRAME, 0, BORDER, BORDER, size, size);
    this.terrain[i]?.setTexture(key, CELL_FRAME);
    const old = this.cellKeys[i];
    this.cellKeys[i] = key;
    if (old && textures.exists(old)) textures.remove(old);
  }

  /** Cell `i`'s art into the assembled terrain `small`. */
  private paintCell(small: Rgba, i: number): void {
    let art = this.art(this.terrainKey(i));
    if (this.start[i] === 'floor')
      art = withPebbles(art, cellPebbles(i % this.width, Math.floor(i / this.width), TILE));
    const [ox, oy] = [(i % this.width) * TILE, Math.floor(i / this.width) * TILE];
    for (let y = 0; y < TILE; y++)
      small.data.set(
        art.data.subarray(y * TILE * 4, (y + 1) * TILE * 4),
        ((oy + y) * small.w + ox) * 4,
      );
  }

  private applyTerrainTint(): void {
    const c = this.terrainTint;
    for (const img of this.terrain) {
      if (c === null) img.clearTint();
      else img.setTint(mixTowards(c, 0.12));
    }
  }

  private at(p: Pos): number {
    return p.y * this.width + p.x;
  }

  private slide(img: Phaser.GameObjects.Image, to: Pos, durationMs: number): void {
    // a sprite drawn around its centre (a barrel tilted on gravel) keeps that offset; a barrel
    // always leaves gravel for floor or water, so it straightens up on the way
    const c = (img.getData(CENTRED) as number | undefined) ?? 0;
    const x = to.x * TILE + c;
    const y = to.y * TILE + c;
    const finish = () => img.setPosition(x, y).setAngle(0);
    if (durationMs <= 0) {
      finish();
      return;
    }
    const entry: Pending = { stop: () => {}, finish, done: false };
    const tween = this.scene.tweens.add({
      targets: img,
      x,
      y,
      angle: 0,
      duration: durationMs,
      ease: 'Linear',
      onComplete: () => {
        if (entry.done) return;
        entry.done = true;
        finish();
      },
    });
    entry.stop = () => tween.stop();
    this.pending.push(entry);
  }

  private later(durationMs: number, fn: () => void): void {
    if (durationMs <= 0) {
      fn();
      return;
    }
    const entry: Pending = { stop: () => {}, finish: fn, done: false };
    const timer = this.scene.time.delayedCall(durationMs, () => {
      if (entry.done) return;
      entry.done = true;
      fn();
    });
    entry.stop = () => timer.remove(false);
    this.pending.push(entry);
  }
}
