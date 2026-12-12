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
