import type { MessageKey } from '../i18n';
import type { SaveData } from '../save';
import { ID_SHAPE, newStatsId } from '../stats/identity';

/**
 * How the player takes part in the rankings (docs/superpowers/specs/2026-12-07-ranking-id-design.md):
 * signed with their initials, anonymously (`???`), or not at all.
 */
export type RankingChoice = 'initials' | 'anonymous' | 'off';

/**
 * The player's ranking identity, kept in the save. The id is a second random id, never the stats
 * one: the Worker keeps only its SHA-256, which owns the player's entries (one per level).
 */
export interface RankingIdentity {
  choice: RankingChoice;
  /** the random id (22 base64url chars) while taking part; null with `off` */
  id: string | null;
  /** when the choice or the id last changed (ms since 1970): the cloud sync's order */
  changed: number;
}

/** The signature of an anonymous entry. */
export const ANONYMOUS = '???';

const CHOICES: readonly RankingChoice[] = ['initials', 'anonymous', 'off'];

/**
 * The three choices as the welcome screen and the options show them, in that order: each one's
 * button id and the key of its words.
 */
export const RANKING_CHOICES: readonly [id: string, choice: RankingChoice, label: MessageKey][] = [
  ['rankInitials', 'initials', 'rankingInitials'],
  ['rankAnonymous', 'anonymous', 'rankingAnonymous'],
  ['rankOff', 'off', 'rankingOff'],
];

/** The identity read from a saved value, or undefined when it is malformed or inconsistent. */
export function sanitiseRanking(raw: unknown): RankingIdentity | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined;
  const r = raw as Record<string, unknown>;
  if (!CHOICES.includes(r.choice as RankingChoice)) return undefined;
  const choice = r.choice as RankingChoice;
  // an id exactly while taking part
  const idOk = choice === 'off' ? r.id === null : typeof r.id === 'string' && ID_SHAPE.test(r.id);
  if (!idOk) return undefined;
  if (typeof r.changed !== 'number' || !Number.isFinite(r.changed)) return undefined;
  return { choice, id: r.id as string | null, changed: r.changed };
}

/**
 * Sets the player's choice: taking part draws an id when there is none, leaving drops it. Returns
 * the id held before (to rename its entries, or to have the Worker forget them). The same choice
 * again changes nothing.
 */
export function setRankingChoice(
  data: SaveData,
  choice: RankingChoice,
  now: number,
): { oldId: string | null } {
  const oldId = data.ranking?.id ?? null;
  if (data.ranking?.choice === choice) return { oldId };
  const id = choice === 'off' ? null : (oldId ?? newStatsId());
  data.ranking = { choice, id, changed: now };
  return { oldId };
}

/**
 * What the player's entries are signed with: the initials (anonymous when none are saved), `???`,
 * or null when the player does not take part (or has not chosen yet).
 */
export function rankingBy(data: SaveData): string | null {
  const r = data.ranking;
  if (!r || r.id === null || r.choice === 'off') return null;
  if (r.choice === 'initials' && data.trigram !== undefined) return data.trigram;
  return ANONYMOUS;
}

/**
 * Of two identities the one changed last. On an equal `changed` every device must pick the same
 * one, whatever side it holds, or each sync would write its own back: leaving wins, else the
 * smaller id (the stats identity's rule).
 */
export function mergeRanking(
  a?: RankingIdentity,
  b?: RankingIdentity,
): RankingIdentity | undefined {
  if (!a) return b;
  if (!b) return a;
  if (a.changed !== b.changed) return b.changed > a.changed ? b : a;
  if (a.id === null || b.id === null) return a.id === null ? a : b;
  return b.id < a.id ? b : a;
}

/**
 * An imported save that has no ranking identity or welcome date (a file from before them) takes
 * the current ones: importing an old file never leaves the ranking nor shows the welcome again.
 */
export function keepRankingOnImport(imported: SaveData, current: SaveData): void {
  if (imported.ranking === undefined && current.ranking !== undefined)
    imported.ranking = { ...current.ranking };
  if (imported.welcomed === undefined && current.welcomed !== undefined)
    imported.welcomed = current.welcomed;
}

let bound: (() => SaveData) | null = null;
/** Called once by the app, with its save: until then, the player takes part in nothing. */
export function bindRankingSave(data: () => SaveData): void {
  bound = data;
}
/** The app's save, once bound. */
export const rankingSave = (): SaveData | null => bound?.() ?? null;
