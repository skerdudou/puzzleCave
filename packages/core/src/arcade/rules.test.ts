// The rules' number (RULES) stands for what a list of moves does: the records Worker replays an
// older run with a frozen copy of its rules. This test pins a print of the rules with the number:
// a change to the engine fails it until it is looked at (DEVELOPMENT.md › Arcade rules).
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  ArcadeRun,
  RULES,
  ROWS,
  bandAt,
  phaseAt,
  reachAt,
  redSpeed,
  rockTimes,
  rockWave,
} from './world';

const here = fileURLToPath(new URL('.', import.meta.url));

/** FNV-1a of a text, hex. */
function fnv(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193) >>> 0;
  return h.toString(16).padStart(8, '0');
}

/** The cave of a seed, its first `cols` columns: cells and what stands on them. */
function cave(seed: number, cols: number): string {
  const run = new ArcadeRun(seed);
  run.makeUpTo(cols);
  let s = '';
  for (let x = 0; x < cols; x++)
    for (let y = 0; y < ROWS; y++) s += run.cell(x, y)[0]! + (run.thing(x, y)?.[0] ?? '.');
  return s;
}

/** What the rules do, sampled: the cave of a few seeds, the fire, the reach, the rocks. */
function behaviour(): string {
  const xs = [0, 20, 36, 60, 100, 110, 170, 180, 250, 400];
  const seconds = [0, 30, 60, 90, 120, 180, 240, 300, 400, 600];
  const ticks = [0, 1000, 2400, 2500, 3000, 6000, 12000, 20000, 30000];
  return JSON.stringify({
    caves: [1, 2, 3, 12345].map((seed) => fnv(cave(seed, 600))),
    reach: xs.map(reachAt),
    phase: xs.map(phaseAt),
    band: xs.map(bandAt),
    speed: seconds.map(redSpeed),
    rockTimes: seconds.map(rockTimes),
    rockWave: ticks.map(rockWave),
  });
}

/** The engine's code without its comments and spaces (a comment's edit changes nothing). */
function code(): string {
  return ['world.ts', 'chunks.ts', 'rng.ts']
    .map((f) =>
      readFileSync(`${here}/${f}`, 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/(^|[^:'"`])\/\/.*$/gm, '$1')
        .replace(/\s+/g, ''),
    )
    .join('\n');
}

describe('arcade rules', () => {
  it('play as pinned with their number (a change: freeze the old rules, a new RULES)', () => {
    expect(
      { rules: RULES, behaviour: fnv(behaviour()) },
      'the arcade rules play differently: freeze the old ones (npm run arcade:freeze), raise ' +
        'RULES, then pin the new print here (DEVELOPMENT.md › Arcade rules)',
    ).toEqual(PINNED);
  });

  it("are the pinned code (changed: if a run may play differently, it is a rules' change)", () => {
    expect(
      { rules: RULES, code: fnv(code()) },
      "the arcade engine's code changed: if any run may play differently, freeze the old rules " +
        '(npm run arcade:freeze) and raise RULES; else pin the new print here',
    ).toEqual(PINNED_CODE);
  });
});

const PINNED = { rules: 2, behaviour: '02ecf22a' };
// rules 2 changed in place on 2026-12-18 (a fallen rock bars its cell 1 s, not 2 s; a clock
// stops the fire, not the reach's edge, its gain kept, and the rocks' waves with it): the arcade
// is in the preview only, so no frozen copy of the 2 s rules (the user's choice)
// (2026-12-18: redReachesMs added, for the Stats page only: no run plays differently)
const PINNED_CODE = { rules: 2, code: 'ec9ab8e3' };
