// A run is checked on the records Worker by replaying it: the game and the Worker must play it
// the same, whatever the machine. These tests pin that.
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { botRun } from './testBot';
import { type ArcadeRun, MAX_RUN_TICKS, ROWS, formatArcadeRun, replayArcade } from './world';

const here = fileURLToPath(new URL('.', import.meta.url));

/** A short fingerprint of the strip's first `cols` columns (FNV-1a over the cells). */
function stripPrint(run: ArcadeRun, cols: number): number {
  let h = 0x811c9dc5;
  for (let x = 0; x < cols; x++)
    for (let y = 0; y < ROWS; y++) {
      const c = run.block(x, y) ? 'B' : run.cell(x, y)[0]!;
      h = Math.imul(h ^ c.charCodeAt(0), 0x01000193) >>> 0;
    }
  return h;
}

describe('arcade determinism', () => {
  it('uses nothing that could differ between machines', () => {
    for (const f of readdirSync(here).filter(
      (f) => f.endsWith('.ts') && !/\.(test|bench)\./.test(f),
    )) {
      const src = readFileSync(`${here}/${f}`, 'utf8');
      for (const banned of ['Math.random', 'Date', 'performance', 'toLocale'])
        expect(src.includes(banned), `${f} uses ${banned}`).toBe(false);
    }
  });

  it('plays a reference run as it always has (a rules change breaks this on purpose)', () => {
    const run = botRun(12345, 4000);
    const again = replayArcade(12345, run.moves, run.tick)!;
    // pinned on 2026-12-09, the strip again on 2026-12-12 (variants and families), the run on 2026-12-15 (the fire from 1.5 to 2 in 5 s): a change of the pieces or rules changes them (on purpose or not)
    expect({
      tick: again.tick,
      player: again.player,
      status: again.status,
      cause: again.cause,
      moves: again.moves.length,
      // the cave's first 300 columns, laid out whatever the run reached: every phase's pieces
      strip: (again.makeUpTo(300), stripPrint(again, 300)),
    }).toEqual(REFERENCE);
  });

  it('refuses a run longer than the Worker replays', () => {
    expect(replayArcade(1, [], MAX_RUN_TICKS + 1)).toBeNull();
  });

  it('writes a run the same each time', () => {
    expect(formatArcadeRun(botRun(7, 800))).toBe(formatArcadeRun(botRun(7, 800)));
  });
});

const REFERENCE = {
  tick: 340,
  player: { x: 12, y: 9 },
  status: 'dead',
  cause: 'red',
  moves: 64,
  strip: 2655943592,
};
