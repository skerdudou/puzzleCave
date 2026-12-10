// What the records Worker pays to check a long run: MAX_RUN_TICKS ticks of a run, the player
// walking right (up or down when blocked) whenever it may move. A replay cannot hold the fire
// back, so no real 15-minute run can be recorded by a bot: the bench holds it back itself, 5
// columns behind the player, and does the work a replay of such a run would do.
//
// Run: npx tsx packages/core/src/arcade/replay.bench.ts (budget: a mean of at most 4 ms).
import { ArcadeRun, MAX_RUN_TICKS } from './world';

function play(seed: number): number {
  const t0 = performance.now();
  const run = new ArcadeRun(seed);
  while (run.tick < MAX_RUN_TICKS) {
    run.redX = Math.min(run.redX, run.player.x - 5);
    if (run.canMove() && !run.move('right').length && !run.move('up').length) run.move('down');
    run.advance();
    if (run.status !== 'playing') {
      // crushed or drowned: the bench goes on (a replay would have ended, but costs the same)
      run.status = 'playing';
      run.cause = null;
    }
  }
  return performance.now() - t0;
}

// the first run cold (a Worker just started: nothing optimised yet), then warmed up, measured
console.log(`15 min of play, cold: ${play(69).toFixed(2)} ms`);
for (let i = 0; i < 5; i++) play(70 + i);
const times = Array.from({ length: 20 }, (_, i) => play(77 + i));
const mean = times.reduce((a, b) => a + b, 0) / times.length;
console.log(
  `15 min of play: mean ${mean.toFixed(2)} ms, min ${Math.min(...times).toFixed(2)} ms, ` +
    `max ${Math.max(...times).toFixed(2)} ms`,
);
