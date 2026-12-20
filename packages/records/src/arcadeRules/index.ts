// The arcade rules the records Worker replays a run with: the core's for the current rules
// (arcade.RULES), a frozen copy (vN/, made by `npm run arcade:freeze`) for older ones, each until
// its day in frozen.json, and only with the Worker's ARCADE_GRACE switch on (off until the arcade
// was in the release, the user, 2026-12-15; on since 1.2.0). Without it, only the current rules are accepted.
import { arcade } from '@puzzlecave/core';
import frozenMeta from './frozen.json';
import { FROZEN_ENGINES } from './frozen.gen';
import type { FrozenMeta, RulesEngine } from './meta';

export type { RulesEngine } from './meta';

const DAY_MS = 24 * 3600 * 1000;
const META = frozenMeta as Record<string, FrozenMeta>;

/** Which rules a run's text claims (a text from before the rules' number: 1), or null. */
export function rulesOf(text: string): number | null {
  const m = /^arcade(?:\/([1-9]\d{0,5}))? /.exec(text.trim());
  return m ? Number(m[1] ?? 1) : null;
}

/**
 * The engine to replay a run of `rules` with, at `now`: the core's for the current rules, an
 * older one's frozen copy while it is accepted (`grace` on, its day not over); 'newer' for rules
 * this Worker does not know yet (a game updated before the Worker: worth sending again later),
 * 'outdated' for older rules no longer accepted.
 */
export function engineFor(
  rules: number,
  now: number,
  grace: boolean,
  engines: Record<number, RulesEngine> = FROZEN_ENGINES,
  meta: Record<string, FrozenMeta> = META,
): RulesEngine | 'newer' | 'outdated' {
  if (rules === arcade.RULES) return arcade;
  if (rules > arcade.RULES) return 'newer';
  const engine = engines[rules];
  const until = meta[String(rules)]?.acceptUntil;
  if (!grace || !engine || !until) return 'outdated';
  return now < Date.parse(`${until}T00:00:00Z`) + DAY_MS ? engine : 'outdated';
}
