import Phaser from 'phaser';
import type { Dir } from '@puzzlecave/core';
import { arrowPixels } from '../render/frame';
import { dpadDirAt, dpadHitBox, dpadLayout, dpadLayoutSide, type Rect } from '../touch';
import { COLORS, dpr, hex, paintFrame, px } from '../ui';
import { DpadFinger } from './dpadFinger';
import type { Box } from './tapZones';

/** D-pad buttons on a touch screen, CSS px per side (above the 44 px minimum: the main control). */
export const DPAD = 56;

export interface DpadOptions {
  /** at the right side, vertically centred (touch in landscape); else at the bottom, centred */
  side: boolean;
  /**
   * The direction held changed: `dir` from now on (null: none, the finger at the centre, slid
   * off, lifted or the d-pad gone), held by finger `p`.
   */
  onDir: (dir: Dir | null, p: Phaser.Input.Pointer) => void;
}

/**
 * The on-screen d-pad of a touch screen: four framed arrow buttons, and one touch area for the
 * whole d-pad, a little bigger than its buttons and cut in an X from its centre (dpadDirAt):
 * corners count, and a finger slides from one direction to another without lifting. The button
 * of the direction held lights up. What a direction does is the scene's (`onDir`).
 */
export class DpadControl {
  /** the four buttons, device px */
  readonly pad: { up: Rect; down: Rect; left: Rect; right: Rect };
  /** its touch area, CSS px (for layouts to keep clear of) */
  readonly box: Box;
  /** what it draws, in drawing order: its touch area, then each button's frame and arrow */
  readonly objects: (Phaser.GameObjects.GameObject & Phaser.GameObjects.Components.Depth)[] = [];
  private readonly finger: DpadFinger<Phaser.Input.Pointer>;
  /** each button's frame, painted held or not */
  private readonly paints = new Map<Dir, (held: boolean) => void>();
  private readonly scene: Phaser.Scene;
  private readonly move = (p: Phaser.Input.Pointer) => this.finger.follow(p);
  // touchend and touchcancel both come as a pointer up (outside: released off the canvas)
  private readonly release = (p: Phaser.Input.Pointer) => {
    if (p.id === this.finger.pointer) this.finger.end();
  };

  /**
   * The touch area a d-pad would have on a `w` × `h` device-px screen (`side`: as DpadOptions),
   * CSS px: for a layout to keep its place before the d-pad shows.
   */
  static boxFor(w: number, h: number, side: boolean): Box {
    const pad = side ? dpadLayoutSide(w, h, px(DPAD), px(16)) : dpadLayout(w, h, px(DPAD));
    const hit = dpadHitBox(pad, w, h);
    return { x: hit.x / dpr(), y: hit.y / dpr(), w: hit.w / dpr(), h: hit.h / dpr() };
  }

  constructor(scene: Phaser.Scene, opts: DpadOptions) {
    this.scene = scene;
    const w = scene.scale.width;
    const h = scene.scale.height;
    const pad = opts.side ? dpadLayoutSide(w, h, px(DPAD), px(16)) : dpadLayout(w, h, px(DPAD));
    this.pad = pad;
    const hit = dpadHitBox(pad, w, h);
    this.box = { x: hit.x / dpr(), y: hit.y / dpr(), w: hit.w / dpr(), h: hit.h / dpr() };
    const zone = scene.add
      .rectangle(hit.x, hit.y, hit.w, hit.h, hex(COLORS.panel), 0)
      .setOrigin(0)
      .setInteractive();
    this.finger = new DpadFinger<Phaser.Input.Pointer>(
      (x, y) => (zone.active ? dpadDirAt(pad, hit, x, y) : undefined),
      opts.onDir,
      (dir) => {
        for (const [d, paint] of this.paints) paint(d === dir);
      },
    );
    zone.on('pointerdown', (p: Phaser.Input.Pointer) => this.finger.press(p));
    this.objects.push(zone);
    for (const dir of ['up', 'down', 'left', 'right'] as const) {
      const r = pad[dir];
      // the frame lights up while its direction is held
      const frame = scene.add.graphics().setPosition(r.x, r.y);
      const paint = (held: boolean) => paintFrame(frame, Math.round(r.w), Math.round(r.h), held);
      paint(false);
      this.paints.set(dir, paint);
      // a pixel arrow on a 7×7 grid, about 42 % of the button, centred
      const cell = Math.max(1, Math.round((0.42 * Math.min(r.w, r.h)) / 7 / px(2))) * px(2);
      const gx = r.x + (r.w - 7 * cell) / 2;
      const gy = r.y + (r.h - 7 * cell) / 2;
      const arrow = scene.add.graphics().fillStyle(hex(COLORS.text), 1);
      for (const [c, row] of arrowPixels(dir))
        arrow.fillRect(Math.round(gx + c * cell), Math.round(gy + row * cell), cell, cell);
      this.objects.push(frame, arrow);
    }
    scene.input.on('pointermove', this.move);
    scene.input.on('pointerup', this.release);
    scene.input.on('pointerupoutside', this.release);
  }

  /** The finger on the d-pad (its pointer id), if any. */
  get pointer(): number | null {
    return this.finger.pointer;
  }

  /** Finger `p` still holds `dir` on the d-pad (for a hold to repeat). */
  holding(p: Phaser.Input.Pointer, dir: Dir): boolean {
    return this.finger.holding(p, dir);
  }

  /** The finger on the d-pad lets go of it (its direction told to `onDir` as none). */
  end(): void {
    this.finger.end();
  }

  /** Each button's centre, CSS px (for the e2e tests). */
  centres(): Record<Dir, [number, number]> {
    const c = (r: Rect): [number, number] => [(r.x + r.w / 2) / dpr(), (r.y + r.h / 2) / dpr()];
    const p = this.pad;
    return { up: c(p.up), down: c(p.down), left: c(p.left), right: c(p.right) };
  }

  /**
   * Let go (told to `onDir`), then gone: its drawing and its listeners. The frames are not
   * repainted: the scene shutting down may have destroyed them already.
   */
  destroy(): void {
    this.paints.clear();
    this.end();
    this.scene.input.off('pointermove', this.move);
    this.scene.input.off('pointerup', this.release);
    this.scene.input.off('pointerupoutside', this.release);
    for (const o of this.objects) o.destroy();
  }
}
