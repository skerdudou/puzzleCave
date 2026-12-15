// FROZEN: the arcade rules 1, copied from packages/core/src/arcade/shared.ts by
// `npm run arcade:freeze`. Never edit: the records Worker replays the runs of rules 1 with it.
export type Dir = 'up' | 'down' | 'left' | 'right';
export interface Pos {
  readonly x: number;
  readonly y: number;
}
export const DELTA: Record<Dir, Pos> = {
  up: { x: 0, y: -1 },
  down: { x: 0, y: 1 },
  left: { x: -1, y: 0 },
  right: { x: 1, y: 0 },
};
