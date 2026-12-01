// A refused move on the board (pure, no Phaser): the hero, and the barrel he pushed, give 1 px
// toward the obstacle and come back; at the contact, pebbles kicked out of gravel, or a choc.
// BoardView draws them. Values from the mock-up Steven chose
// (docs/superpowers/specs/2026-12-01-gravel-mockup.html).
import { DELTA, type Dir, type Pos } from '@puzzlecave/core';

/** How far the recoil goes, art px. */
export const BUMP_PX = 1;
/** The recoil out (ease-out), then back (ease-in-out), ms. */
export const BUMP_OUT_MS = 70;
export const BUMP_BACK_MS = 130;
/** The pebbles' life, ms (from the contact). */
export const PEBBLES_MS = 600;
/** The choc's life, ms (from the contact). */
export const CHOC_MS = 150;

const TILE = 16;

/** The recoil `ms` after the bump: 0 (at rest) → 1 (BUMP_PX out) → 0. */
export function recoil(ms: number): number {
  if (ms <= 0 || ms >= BUMP_OUT_MS + BUMP_BACK_MS) return 0;
  if (ms < BUMP_OUT_MS) return 1 - (1 - ms / BUMP_OUT_MS) ** 2;
  const p = (ms - BUMP_OUT_MS) / BUMP_BACK_MS;
  return 1 - (p < 0.5 ? 2 * p * p : 1 - (-2 * p + 2) ** 2 / 2);
}

/**
 * Where the barrel at cell `barrel`, pushed `dir`, meets what refused it, art px on the board:
 * the middle of the border between the two cells, centred on the barrel (so the pebbles stay inside
 * the gravel's cell, not on a wall next to it).
 */
export function contactPoint(barrel: Pos, dir: Dir): Pos {
  const d = DELTA[dir];
  return {
    x: barrel.x * TILE + 8 + d.x * 8,
    y: barrel.y * TILE + 8 + d.y * 8,
  };
}

/** side along the contact, speed forward (px/ms), hop height (px): the mock-up's three */
const PEBBLES: readonly [number, number, number][] = [
  [-1, 0.022, 3],
  [1, 0.016, 2],
  [0.2, 0.03, 4],
];

/**
 * The pebbles at `t` (0..1 of PEBBLES_MS), px from the contact point: where each lies (x, y), how
 * high it is in the air (z) and how visible (alpha). They hop forward into the gravel for
 * 200–260 ms, then lie there and fade.
 */
export function pebbles(dir: Dir, t: number): { x: number; y: number; z: number; alpha: number }[] {
  const d = DELTA[dir];
  const q = { x: -d.y, y: d.x };
  const age = t * PEBBLES_MS;
  return PEBBLES.map(([s, sp, h], i) => {
    const fly = 200 + i * 30;
    const k = Math.min(1, Math.max(0, age / fly));
    const moved = Math.min(age, fly);
    return {
      x: q.x * s * 4 + d.x * 2 + (d.x * sp + q.x * s * 0.01) * moved,
      y: q.y * s * 4 + d.y * 2 + (d.y * sp + q.y * s * 0.01) * moved,
      z: Math.round(h * 4 * k * (1 - k)),
      alpha: age < fly ? 1 : Math.max(0, 1 - (age - fly) / (PEBBLES_MS - fly)),
    };
  });
}

/**
 * The choc at `t` (0..1 of CHOC_MS), px from the contact point: four strokes of 2 px around it on
 * the barrel's side, 2 px away then 3 px (fainter) for the second half.
 */
export function chocPixels(dir: Dir, t: number): { x: number; y: number; alpha: number }[] {
  const f = DELTA[dir];
  const q = { x: -f.y, y: f.x };
  const k = t < 0.5 ? 2 : 3;
  const alpha = t < 0.5 ? 1 : 0.6;
  const rays = [
    q,
    { x: -q.x, y: -q.y },
    { x: q.x - f.x, y: q.y - f.y },
    { x: -q.x - f.x, y: -q.y - f.y },
  ];
  return rays.flatMap((r) =>
    [0, 1].map((i) => ({ x: r.x * (k + i) || 0, y: r.y * (k + i) || 0, alpha })),
  );
}
