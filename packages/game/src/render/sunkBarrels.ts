// The barrels sunk in the water, as drawn on the board and in the arcade alike: a barrel pushed
// into the water stays there, its lid above the surface, the cell still drawn as water. It sinks a
// step at a time with a splash and ripples; stepped on, it gives a pixel and ripples again.
import type Phaser from 'phaser';
import { SUNK_STEPS, WATERLINE, sunkKey } from './sunk';
import { texturePixels } from './smoothing';
import type { Rgba } from './upscale';

const TILE = 16;
/** A sunk barrel at rest: its last step. */
const SUNK_REST = SUNK_STEPS[SUNK_STEPS.length - 1]!;
/** Each step of a barrel sinking, ms. */
const SINK_STEP_MS = 110;
/** A sunk barrel stepped on stays down this long, ms. */
const DIP_MS = 280;
const SPLASH_MS = 480;
const RIPPLE_MS = 750;
const DROP_COLOR = 0xb4b9ff;
const RING_COLOR = 0x6c72d6;

/** A splash's drops (the same each time): where they start, how they fly (art px per ms). */
const DROPS = Array.from({ length: 7 }, (_, n) => {
  const a = Math.sin((n + 1) * 12.9898) * 43758.5453;
  const b = Math.sin((n + 1) * 78.233) * 12543.123;
  const r = a - Math.floor(a);
  const q = b - Math.floor(b);
  return { dx: (r - 0.5) * 9, vx: (r - 0.5) * 0.035, vy: -0.05 - q * 0.04 };
});

/** Each texture's art pixels (which pixels of a cell are open water). */
const artPixels = new Map<string, Rgba>();

/** What the sunk barrels need from the view that draws them. */
export interface SunkHost {
  scene: Phaser.Scene;
  /** A sprite of the art `key` with its top-left at (x, y), art px, drawn as the view's others. */
  image(x: number, y: number, key: string): Phaser.GameObjects.Image;
  /** The texture shown for the art `key` (smoothed or not). */
  texture(key: string): string;
  /** The terrain's art drawn at cell (x, y) when that cell is drawn as water; null otherwise. */
  waterArt(x: number, y: number): string | null;
}

/**
 * The sunk barrels of a view, by cell, and their effects: `layer` (the barrels) and `fxLayer` (the
 * splashes and ripples, which may serve the view's other effects too) go over the terrain, under
 * the things.
 */
export class SunkBarrels {
  readonly layer: Phaser.GameObjects.Container;
  readonly fxLayer: Phaser.GameObjects.Container;
  private readonly imgs = new Map<string, Phaser.GameObjects.Image>();
  /** the effects running: stopped with the barrels */
  private fx: { stop: () => void }[] = [];

  constructor(private readonly host: SunkHost) {
    this.layer = host.scene.add.container(0, 0);
    this.fxLayer = host.scene.add.container(0, 0);
  }

  /** The cells with a sunk barrel. */
  cells(): { x: number; y: number }[] {
    return [...this.imgs.keys()].map((k) => {
      const [x, y] = k.split(',').map(Number);
      return { x: x!, y: y! };
    });
  }

  has(x: number, y: number): boolean {
    return this.imgs.has(`${x},${y}`);
  }

  /** A barrel sunk at rest at cell (x, y) (a board drawn anew). */
  place(x: number, y: number): void {
    this.add(x, y, SUNK_REST);
  }

  /** The barrel arrived in the water at cell (x, y): it sinks a step at a time, a splash, ripples. */
  sink(x: number, y: number): void {
    const img = this.add(x, y, SUNK_STEPS[0]);
    this.later(
      SINK_STEP_MS,
      () => img.active && img.setTexture(this.host.texture(sunkKey(SUNK_REST))),
    );
    this.splash(x, y);
    this.ripple(x, y, 0, 1);
    this.ripple(x, y, 200, 0.7);
  }

  /** The player stepping onto cell (x, y), `durationMs` long: a barrel there gives 1 px, a ripple. */
  stepOn(x: number, y: number, durationMs: number): void {
    const img = this.imgs.get(`${x},${y}`);
    if (!img) return;
    const top = y * TILE;
    const land = Math.max(0, durationMs * 0.6);
    this.later(land, () => img.active && img.setY(top + 1));
    this.later(land + DIP_MS, () => img.active && img.setY(top));
    this.ripple(x, y, land, 0.55);
  }

  /** The barrels of the columns before `x` gone (left behind). */
  dropBefore(x: number): void {
    for (const [k, img] of this.imgs)
      if (Number(k.split(',')[0]) < x) {
        img.destroy();
        this.imgs.delete(k);
      }
  }

  /** An effect drawn `ms` long from `delay`, `draw(g, 0..1)` each frame, then gone. */
  effect(
    delay: number,
    ms: number,
    draw: (g: Phaser.GameObjects.Graphics, t: number) => void,
    layer: Phaser.GameObjects.Container = this.fxLayer,
  ): void {
    const scene = this.host.scene;
    const g = scene.add.graphics();
    layer.add(g);
    const tween = scene.tweens.addCounter({
      from: 0,
      to: 1,
      delay,
      duration: ms,
      onUpdate: (tw) => {
        if (!g.active) return;
        g.clear();
        draw(g, tw.getValue() ?? 0);
      },
      onComplete: () => g.destroy(),
    });
    this.fx.push({
      stop: () => {
        tween.stop();
        g.destroy();
      },
    });
  }

  /** Every effect running stopped (the barrels stay, at rest where they are). */
  stopFx(): void {
    const list = this.fx;
    this.fx = [];
    for (const f of list) f.stop();
  }

  private add(x: number, y: number, by: number): Phaser.GameObjects.Image {
    const img = this.host.image(x * TILE, y * TILE, sunkKey(by));
    this.layer.add(img);
    this.imgs.set(`${x},${y}`, img);
    return img;
  }

  private later(ms: number, fn: () => void): void {
    if (ms <= 0) return void fn();
    const timer = this.host.scene.time.delayedCall(ms, fn);
    this.fx.push({ stop: () => timer.remove(false) });
  }

  /** Drops thrown up from the water line of cell (x, y), falling back. */
  private splash(x: number, y: number): void {
    const [cx, cy] = waterCentre(x, y);
    this.effect(0, SPLASH_MS, (g, t) => {
      const age = t * SPLASH_MS;
      g.fillStyle(DROP_COLOR, age > SPLASH_MS * 0.75 ? 0.5 : 1);
      for (const p of DROPS) {
        const px = Math.round(cx + p.dx + p.vx * age);
        const py = Math.round(cy + p.vy * age + 0.00032 * age * age);
        if (py <= cy + 1) g.fillRect(px, py, 1, 1);
      }
    });
  }

  /** A ring spreading over the water around cell (x, y), on the open water's pixels only. */
  private ripple(x: number, y: number, delay: number, strength: number): void {
    const [cx, cy] = waterCentre(x, y);
    this.effect(delay, RIPPLE_MS, (g, t) => {
      const rx = 6 + t * 9;
      const ry = rx * 0.55;
      g.fillStyle(RING_COLOR, (1 - t) * strength);
      for (let py = Math.floor(cy - ry - 1); py <= cy + ry + 1; py++)
        for (let px = Math.floor(cx - rx - 1); px <= cx + rx + 1; px++) {
          const d = Math.hypot((px - cx) / rx, (py - cy) / ry);
          if (Math.abs(d - 1) < 0.9 / ry && this.openWater(px, py)) g.fillRect(px, py, 1, 1);
        }
    });
  }

  /** Art pixel (x, y) shows the open water (not a bank, not a sunk barrel's lid). */
  private openWater(x: number, y: number): boolean {
    const [cx, cy] = [Math.floor(x / TILE), Math.floor(y / TILE)];
    const key = this.host.waterArt(cx, cy);
    if (!key) return false;
    const k = ((y - cy * TILE) * TILE + (x - cx * TILE)) * 4;
    const art = this.art(key);
    const water = this.art('WATER');
    for (let c = 0; c < 3; c++) if (art.data[k + c] !== water.data[c]) return false;
    return !this.has(cx, cy) || this.art(sunkKey(SUNK_REST)).data[k + 3] === 0;
  }

  private art(key: string): Rgba {
    let art = artPixels.get(key);
    if (!art) artPixels.set(key, (art = texturePixels(this.host.scene.textures, key)));
    return art;
  }
}

/** Where a sunk barrel's splash and ripples start: its middle, just above the water line. */
function waterCentre(x: number, y: number): [number, number] {
  return [x * TILE + 7.5, y * TILE + WATERLINE - 2];
}
