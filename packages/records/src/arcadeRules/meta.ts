// What the arcade rules' registry (index.ts) and the freeze script (scripts/freezeArcade.ts)
// share: an engine's shape, the files of a frozen copy, its print, how long it is accepted.
import type { arcade } from '@puzzlecave/core';

/** An arcade engine, the core's or a frozen copy of older rules (the same functions in each). */
export interface RulesEngine {
  RULES: number;
  parseArcadeRun(text: string): arcade.ParsedArcadeRun | null;
  replayParsed(p: arcade.ParsedArcadeRun): arcade.ReplayedArcadeRun | null;
}

/** A frozen copy's record in frozen.json. */
export interface FrozenMeta {
  /** the last day (UTC, YYYY-MM-DD) its runs are accepted, with ARCADE_GRACE on */
  acceptUntil: string;
  /** its files' print (rulesPrint): a frozen copy is never edited */
  print: string;
}

/** The files of a frozen copy (shared.ts: what the engine takes from the rest of the core). */
export const FROZEN_FILES = ['world.ts', 'chunks.ts', 'rng.ts', 'shared.ts'] as const;

/** How long older rules are accepted after they are frozen (the user, 2026-12-15: a week). */
export const GRACE_DAYS = 7;

/** A frozen copy's print: FNV-1a of its files, line ends made LF. */
export function rulesPrint(read: (file: string) => string): string {
  let h = 0x811c9dc5;
  for (const f of FROZEN_FILES) {
    const text = `${f}\n${read(f).replace(/\r\n/g, '\n')}`;
    for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}
