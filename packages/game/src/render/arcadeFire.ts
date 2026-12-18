import Phaser from 'phaser';
import { arcade } from '@puzzlecave/core';

const { ROWS } = arcade;

const TILE = 16;
const FIRE_TEX = 'ARCADE_FIRE';
/** The fire's glow reaches this far past its front, art px. */
const GLOW = 20;
/** The flames' colours, from the outer tongue to the core (the embers). */
const FLAME = [0xc4221c, 0xff6a1f, 0xffc23a, 0xfff1a8] as const;
const FLAMES_TEX = 'ARCADE_FLAMES';
/**
 * The flames' simulation: their root (just off the window's edge: the view shows BEHIND of a
 * column behind the front), then the tongues; cells of 2 art px …
 */
const FLAMES_BODY = 2;
const FLAMES_W = FLAMES_BODY + 20;
/** … and this many high (each 2 art px), over the strip's height. */
const FLAMES_H = (15 * 16) / 2;
/** Its heat levels: 0 cold (clear) to FLAMES_MAX (white hot), and their colours. */
const FLAMES_MAX = 36;
/** Steps of the simulation a second (it looks like fire at about this pace). */
const FLAMES_RATE = 30;
/** Steps run ahead at a run's start (1.5 s): the tongues grown, their random spots apart. */
const FLAMES_WARM = 45;
/** The flames' root, art px behind the fire's front (the tongues reach past it). */
const FLAMES_BACK = 12;
/**
 * How far left of its place the fire is drawn at the countdown's start, art px: past the window's
 * left edge (the view shows BEHIND of a column behind the front) with its tongues and its glow.
 */
export const FIRE_SLIDE = 48;
/** A heat → colour palette from its stops: [heat, r, g, b, alpha], blended between them. */
const palette = (stops: [number, number, number, number, number][]): Uint8Array => {
  const out = new Uint8Array((FLAMES_MAX + 1) * 4);
  for (let v = 0; v <= FLAMES_MAX; v++) {
    let i = 0;
    while (stops[i + 1]![0] < v) i++;
    const [a, b] = [stops[i]!, stops[i + 1]!];
    const k = (v - a[0]) / (b[0] - a[0]);
    for (let c = 0; c < 4; c++)
      out[v * 4 + c] = Math.round(a[c + 1]! + (b[c + 1]! - a[c + 1]!) * k);
  }
  return out;
};
// heat → colour: clear, deep red, red, orange, yellow, pale yellow; alpha rising early
const FLAMES_PALETTE = palette([
  [0, 0, 0, 0, 0],
  [4, 90, 8, 10, 140],
  [10, 196, 34, 28, 230],
  [18, 255, 106, 31, 255],
  [27, 255, 194, 58, 255],
  [FLAMES_MAX, 255, 244, 190, 255],
]);
/**
 * The fire frozen (a clock picked), in master mode's cold (its colour #9be7ff): deep blue, blue,
 * ice, pale ice, white.
 */
const FROST_PALETTE = palette([
  [0, 0, 0, 0, 0],
  [4, 18, 40, 110, 140],
  [10, 40, 110, 205, 230],
  [18, 110, 200, 255, 255],
  [27, 190, 236, 255, 255],
  [FLAMES_MAX, 240, 252, 255, 255],
]);
/** The frozen fire's simulation pace, of FLAMES_RATE: none (an ice statue of the flames). */
const FROZEN_RATE = 0;
const FIRE_COLD_TEX = 'ARCADE_FIRE_COLD';

/** An ember flying off the fire: art px, art px a second, seconds left of `span`. */
interface Ember {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  span: number;
}

/**
 * The arcade's red zone drawn as a wall of fire: its glow (a gradient), its flames (a little fire
 * simulation, heat spreading right and cooling, drawn soft) and its embers (added light). One for
 * each run: made with the flames already burning (their simulation run ahead FLAMES_WARM steps).
 * Display only: where the fire's front is comes from the run.
 */
export class ArcadeFire {
  /** the glow, the flames and the embers, in their drawing order (for the strip's container) */
  readonly objects: Phaser.GameObjects.GameObject[];
  private readonly heat: Phaser.GameObjects.Image;
  private readonly flames: Phaser.GameObjects.Image;
  private readonly sparks: Phaser.GameObjects.Graphics;
  private readonly fireHeat = new Uint8Array(FLAMES_W * FLAMES_H);
  private fireClock = 0;
  /** the tongues' strength along the height, 0 to 1 */
  private readonly fireSpots = new Float32Array(FLAMES_H).fill(0.5);
  /** the body's heat along the height, 0 to 1 (patches of red, orange, yellow) */
  private readonly fireBody = new Float32Array(FLAMES_H).fill(0.6);
  private embers: Ember[] = [];
  private lastFrame = 0;
  /** how frozen the fire is, 0 (burning) to 1 (frozen: a clock picked); setFrost */
  private frost = 0;
  /** the palette the flames are painted with (FLAMES_PALETTE, or blended towards FROST_PALETTE) */
  private readonly palette = Uint8Array.from(FLAMES_PALETTE);
  private readonly coldHeat: Phaser.GameObjects.Image;

  constructor(private readonly scene: Phaser.Scene) {
    ArcadeFire.makeTextures(scene);
    this.heat = scene.add.image(0, 0, FIRE_TEX).setOrigin(0);
    this.coldHeat = scene.add.image(0, 0, FIRE_COLD_TEX).setOrigin(0).setVisible(false);
    this.flames = scene.add.image(0, 0, FLAMES_TEX).setOrigin(0, 0);
    this.sparks = scene.add.graphics().setBlendMode(Phaser.BlendModes.ADD);
    this.objects = [this.heat, this.coldHeat, this.flames, this.sparks];
    // the flames already burning at the first frame: run ahead FLAMES_WARM steps (from cold,
    // they would grow a straight, even front for most of a second)
    for (let i = 0; i < FLAMES_WARM; i++) this.stepFlames();
    this.paintFlames();
  }

  /**
   * No fire at all (the arcade's menu, before a run): its glow, flames and embers hidden until
   * the next draw.
   */
  hide(): void {
    this.heat.setVisible(false);
    this.coldHeat.setVisible(false);
    this.flames.setVisible(false);
    this.sparks.clear().setVisible(false);
    this.embers = [];
  }

  /**
   * How frozen the fire is (a clock picked), 0 (burning) to 1 (frozen): its flames' colours
   * blended towards ice, their pace slowed to none (an ice statue of the flames), its glow cold, no embers.
   */
  setFrost(k: number): void {
    k = Math.min(1, Math.max(0, k));
    if (k === this.frost) return;
    this.frost = k;
    for (let i = 0; i < this.palette.length; i++)
      this.palette[i] = Math.round(
        FLAMES_PALETTE[i]! + (FROST_PALETTE[i]! - FLAMES_PALETTE[i]!) * k,
      );
    this.paintFlames();
  }

  /**
   * The red zone as a wall of fire: a glow from dark red behind to orange at the front, breathing;
   * flames licking past the front, each 2 art px band its own tongue, waving; embers flying off.
   * `front` and `leftEdge` in art px of the strip.
   */
  draw(front: number, leftEdge: number): void {
    this.sparks.setVisible(true);
    const now = performance.now();
    const dt = Math.min(0.1, (now - (this.lastFrame || now)) / 1000);
    this.lastFrame = now;
    const t = now / 1000;
    const h = ROWS * TILE;
    const shown = front + GLOW > leftEdge;
    this.heat.setVisible(shown);
    if (shown) {
      // the glow breathing
      const breath = 0.5 + 0.5 * Math.sin(t * 3.1);
      const reach = GLOW * (0.8 + 0.35 * breath);
      // the glow about the front (nothing behind the flames: only them)
      const glowAlpha = 0.8 + 0.2 * breath;
      this.heat
        .setPosition(front - FLAMES_BACK, 0)
        .setDisplaySize(FLAMES_BACK + reach, h)
        .setAlpha(glowAlpha * (1 - this.frost));
      this.coldHeat
        .setPosition(front - FLAMES_BACK, 0)
        .setDisplaySize(FLAMES_BACK + reach, h)
        .setAlpha(glowAlpha * this.frost);
      // the flames: their simulation stepped at its pace, drawn soft from their root
      // freezing: the flames' pace slowing down, to none once frozen (an ice statue)
      const rate = FLAMES_RATE * (1 - (1 - FROZEN_RATE) * this.frost);
      this.fireClock = rate > 0 ? this.fireClock + dt : 0;
      let stepped = false;
      while (this.fireClock >= 1 / rate) {
        this.fireClock -= 1 / rate;
        this.stepFlames();
        stepped = true;
      }
      if (stepped) this.paintFlames();
      this.flames
        .setPosition(front - FLAMES_BACK - FLAMES_BODY * 2, 0)
        .setDisplaySize(FLAMES_W * 2, h);
      // embers: born at the front, drifting right and up, fading (none once frozen)
      if (Math.random() < dt * 28 * (1 - this.frost))
        this.embers.push({
          x: front + Math.random() * 4,
          y: Math.random() * h,
          vx: 6 + Math.random() * 14,
          vy: -(8 + Math.random() * 18),
          life: 0,
          span: 0.6 + Math.random() * 0.8,
        });
    }
    this.flames.setVisible(shown);
    this.coldHeat.setVisible(shown && this.frost > 0);
    // the embers glow: a soft halo, then the spark itself (added light, so they shine)
    const s = this.sparks.clear();
    this.embers = this.embers.filter((e) => (e.life += dt) < e.span);
    for (const e of this.embers) {
      e.x += e.vx * dt;
      e.y += e.vy * dt;
      const k = e.life / e.span;
      const color = k < 0.4 ? FLAME[3] : k < 0.7 ? FLAME[2] : FLAME[1];
      s.fillStyle(FLAME[1], 0.25 * (1 - k)).fillCircle(e.x + 0.5, e.y + 0.5, 1.8);
      s.fillStyle(color, 1 - k).fillRect(e.x, e.y, 1, 1);
    }
  }

  /**
   * The tongues' strength along the height: a random walk, smoothed (patches, not single rows),
   * with now and then a patch flaring up or dying down at once. No sines: nothing regular.
   */
  private stepSpots(s: Float32Array): void {
    for (let y = 0; y < FLAMES_H; y++) s[y] = s[y]! + (Math.random() - 0.5) * 0.35;
    if (Math.random() < 0.2) {
      const c = Math.random() * FLAMES_H;
      const r = 2 + Math.random() * 7;
      const v = Math.random();
      for (let y = Math.max(0, Math.floor(c - r)); y < Math.min(FLAMES_H, c + r); y++) s[y] = v;
    }
    for (let pass = 0; pass < 2; pass++) {
      let prev = s[0]!;
      for (let y = 0; y < FLAMES_H; y++) {
        const here = s[y]!;
        const next = y + 1 < FLAMES_H ? s[y + 1]! : here;
        s[y] = Math.min(1, Math.max(0, (prev + 2 * here + next) / 4));
        prev = here;
      }
    }
  }

  /**
   * One step of the flames (the classic "fire" effect, turned to burn rightwards): the window's
   * edge hot, and each cell takes its left neighbour's heat, from a row or so up or down, blurred
   * with its neighbours, cooled at random. Over the body (behind the front) it hardly cools: a
   * mass of fire flowing to the front. There each row's heat is cut by the spots: tongues of
   * every length, flickering and breaking off.
   */
  private stepFlames(): void {
    const heat = this.fireHeat;
    this.stepSpots(this.fireSpots);
    this.stepSpots(this.fireBody);
    // the body: patches from red to yellow flowing to the front (its own random field), flickering
    for (let y = 0; y < FLAMES_H; y++)
      heat[y * FLAMES_W] = Math.round(12 + 20 * this.fireBody[y]!) + ((Math.random() * 4) | 0);
    const row = (y: number) => Math.min(FLAMES_H - 1, Math.max(0, y)) * FLAMES_W;
    for (let x = FLAMES_W - 1; x > 0; x--)
      for (let y = 0; y < FLAMES_H; y++) {
        const sy = y + ((Math.random() * 3) | 0) - 1;
        const c = x - 1;
        const avg = (heat[row(sy - 1) + c]! + 2 * heat[row(sy) + c]! + heat[row(sy + 1) + c]!) / 4;
        // the body: hardly cooling (~0.1 a cell); the tongues: 0 to 4 (~2) a cell, ~20 art px
        let v =
          Math.round(avg) - (x < FLAMES_BODY ? +(Math.random() < 0.08) : (Math.random() * 5) | 0);
        // the tongues' foot: fanned by the spots, from dying down to white hot
        if (x === FLAMES_BODY)
          v = Math.min(FLAMES_MAX, Math.round((v + 6) * (0.45 + 1.0 * this.fireSpots[y]!)));
        heat[y * FLAMES_W + x] = v > 0 ? v : 0;
      }
  }

  /** The flames' heat through their palette into their texture (smoothed by the GPU). */
  private paintFlames(): void {
    const tex = this.scene.textures.get(FLAMES_TEX) as Phaser.Textures.CanvasTexture;
    const img = tex.getContext().createImageData(FLAMES_W, FLAMES_H);
    const heat = this.fireHeat;
    for (let i = 0; i < heat.length; i++)
      img.data.set(this.palette.subarray(heat[i]! * 4, heat[i]! * 4 + 4), i * 4);
    tex.getContext().putImageData(img, 0, 0);
    tex.refresh();
  }

  /**
   * The flames' canvas, and the fire's glow: dark red at the back, orange towards the front,
   * fading out past it. Made once for the game.
   */
  private static makeTextures(scene: Phaser.Scene): void {
    if (!scene.textures.exists(FLAMES_TEX)) {
      scene.textures
        .createCanvas(FLAMES_TEX, FLAMES_W, FLAMES_H)!
        .setFilter(Phaser.Textures.FilterMode.LINEAR);
    }
    // from the flames' root (clear: only the flames behind the front), the front at
    // FLAMES_BACK / (FLAMES_BACK + GLOW) of the way, fading out past it; warm, and frozen (cold)
    const f = FLAMES_BACK / (FLAMES_BACK + GLOW);
    const glow = (key: string, [back, atFront, past]: [string, string, string]) => {
      if (scene.textures.exists(key)) return;
      const w = 64;
      const tex = scene.textures.createCanvas(key, w, 4)!;
      const ctx = tex.getContext();
      const grad = ctx.createLinearGradient(0, 0, w, 0);
      grad.addColorStop(0, `rgba(${back}, 0)`);
      grad.addColorStop(f, `rgba(${atFront}, 0.45)`);
      grad.addColorStop(1, `rgba(${past}, 0)`);
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, 4);
      tex.refresh();
    };
    glow(FIRE_TEX, ['255, 120, 35', '255, 130, 40', '255, 110, 30']);
    glow(FIRE_COLD_TEX, ['110, 200, 255', '130, 210, 255', '100, 190, 255']);
  }
}
