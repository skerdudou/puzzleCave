import type { Box } from './input/tapZones';

/** A window of cells on the screen: `scale` px a cell, its box (in the space's units). */
export interface ArcadeWindow extends Box {
  scale: number;
}

/**
 * The arcade's window of `cols` × `rows` cells (any fraction of a cell) as large as fits in the
 * `free` space, its aspect kept, centred in it. Whatever the screen, every player sees the same
 * cells: only their size changes.
 */
export function fitWindow(free: Box, cols: number, rows: number): ArcadeWindow {
  const scale = Math.min(free.w / cols, free.h / rows);
  const w = cols * scale;
  const h = rows * scale;
  return { scale, x: free.x + (free.w - w) / 2, y: free.y + (free.h - h) / 2, w, h };
}

/** The share of the zone, at each end, where the view stays put. */
export const CAMERA_EDGE = 0.2;

/**
 * Where the view stands in the play zone, columns from the zone's left edge: the zone is
 * `zoneCols` wide from `zoneLeft` (the fire's side), the view `viewCols` (less). It leans
 * gently towards the side the player is on (at `px`, its sprite's place: fractional while it
 * walks): still at the zone's left with the player in its first CAMERA_EDGE (the fire in sight,
 * the player's start included), at its right in its last (the limit and what lies past it in
 * sight), a smooth curve (smoothstep) in between, half way in the middle: it leaves and reaches
 * its ends softly, no kink.
 */
export function cameraOffset(
  px: number,
  zoneLeft: number,
  zoneCols: number,
  viewCols: number,
): number {
  const room = zoneCols - viewCols;
  if (room <= 0) return 0;
  const f = (px - zoneLeft) / zoneCols;
  const t = Math.min(1, Math.max(0, (f - CAMERA_EDGE) / (1 - 2 * CAMERA_EDGE)));
  return t * t * (3 - 2 * t) * room;
}

/** The view's glide towards its place: its time constant, ms. */
const FOLLOW_MS = 400;

/**
 * The view's offset in the zone a frame later (`dt` ms): eased towards `target` (an exponential
 * follow, the same whatever the frame rate), kept within the zone's `room` (it changes with the
 * reach) and within [`low`, `high`], the offsets that keep the player in sight: the glide never
 * lags so much the player leaves the view.
 */
export function followOffset(
  current: number,
  target: number,
  dt: number,
  room: number,
  low: number,
  high: number,
): number {
  const eased = current + (target - current) * (1 - Math.exp(-dt / FOLLOW_MS));
  const kept = Math.min(high, Math.max(low, eased));
  return Math.min(Math.max(0, room), Math.max(0, kept));
}

/** Room kept between the player and the view's left edge before the view goes back, columns. */
export const RATCHET_ROOM = 1;

/**
 * The view's left edge (columns) as a ratchet: where it glides to (`followed`), but never back
 * left of where it stands (`current`), so that walking back and forth does not swing the cave
 * (the user, 2026-12-18: a view going back made one sick); it goes back only as far as keeps the
 * player (at `px`, its sprite's place) RATCHET_ROOM in from its left edge.
 */
export function ratchetLeft(current: number, followed: number, px: number): number {
  return Math.max(followed, Math.min(current, px - RATCHET_ROOM));
}

/** Columns past the view's left edge where the fire's glow at that edge is gone. */
export const FIRE_GLOW_FADE = 20;
/** Columns over which it comes on as the fire's front leaves the view. */
const FIRE_GLOW_IN = 0.75;

/**
 * The red glow on the view's left edge while the fire is out of sight, 0 to 1: `behind` is how
 * far the fire's front is left of the view's left edge, columns (≤ 0: the fire in sight, no
 * glow). Strongest just out of sight (it comes on smoothly there: the fire's own glow is still
 * in sight), fading to nothing FIRE_GLOW_FADE columns off.
 */
export function fireGlow(behind: number): number {
  if (behind <= 0) return 0;
  const k = Math.min(1, behind / FIRE_GLOW_IN);
  const on = k * k * (3 - 2 * k);
  return on * Math.max(0, 1 - behind / FIRE_GLOW_FADE);
}

/** Moves `from` towards `to` by at most `step` (a fade coming and going). */
export const approach = (from: number, to: number, step: number): number =>
  from < to ? Math.min(to, from + step) : Math.max(to, from - step);
