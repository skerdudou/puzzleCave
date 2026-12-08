// The body of POST /stats, checked (design: docs/superpowers/specs/2026-12-08-stats-in-save-design.md).

export type Medal = 'gold' | 'silver' | 'bronze';
export type MasterMedal = 'master' | 'grandMaster';

/** One level's progress as this id's save has it now, with its total attempts. */
export interface LevelTotals {
  level: string;
  completed: boolean;
  bestMoves?: number;
  bestTimeMs?: number;
  masterBestMoves?: number;
  masterBestTimeMs?: number;
  medals: { moves?: Medal; time?: Medal; master?: MasterMedal };
  /** total attempts of this id's save on the level */
  attempts: number;
  /** the attempts up to and including the first win (needs completed) */
  firstWin?: number;
}

/** The totals of a stats id: they replace the stored ones, unless the stored stamp is newer. */
export interface Totals {
  id: string;
  version: string;
  /** freshness of the save these totals come from (ms) */
  stamp: number;
  launches: number;
  playMs: number;
  levels: LevelTotals[];
}

export const ID_RE = /^[A-Za-z0-9_-]{22}$/;

const MAX_LAUNCHES = 100_000;
const MAX_PLAY_MS = 36_000_000_000; // 10 000 h
const MAX_ATTEMPTS = 100_000;
const MAX_VERSION = 32;
const MEDALS = ['gold', 'silver', 'bronze'];
const MASTER_MEDALS = ['master', 'grandMaster'];
const NUMBERS = ['bestMoves', 'bestTimeMs', 'masterBestMoves', 'masterBestTimeMs'] as const;

type Obj = Record<string, unknown>;

const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const isCount = (v: unknown, max = Number.MAX_SAFE_INTEGER): v is number =>
  typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 && v <= max;
const isOptEnum = (v: unknown, values: string[]): boolean =>
  v === undefined || (typeof v === 'string' && values.includes(v));

function parseLevel(raw: unknown): LevelTotals | null {
  if (!isObj(raw) || typeof raw.level !== 'string' || typeof raw.completed !== 'boolean') {
    return null;
  }
  if (!isCount(raw.attempts, MAX_ATTEMPTS)) return null;
  if (raw.firstWin !== undefined && !(isCount(raw.firstWin, MAX_ATTEMPTS) && raw.firstWin >= 1)) {
    return null;
  }
  for (const k of NUMBERS) {
    if (raw[k] !== undefined && !isCount(raw[k])) return null;
  }
  // a first win needs the level completed; it may exceed attempts (a win on another device)
  if (raw.firstWin !== undefined && raw.completed !== true) return null;
  if (!isObj(raw.medals)) return null;
  const m = raw.medals;
  if (!isOptEnum(m.moves, MEDALS) || !isOptEnum(m.time, MEDALS)) return null;
  if (!isOptEnum(m.master, MASTER_MEDALS)) return null;
  const level: LevelTotals = {
    level: raw.level,
    completed: raw.completed,
    medals: {},
    attempts: raw.attempts,
  };
  if (m.moves !== undefined) level.medals.moves = m.moves as Medal;
  if (m.time !== undefined) level.medals.time = m.time as Medal;
  if (m.master !== undefined) level.medals.master = m.master as MasterMedal;
  for (const k of NUMBERS) if (raw[k] !== undefined) level[k] = raw[k] as number;
  if (raw.firstWin !== undefined) level.firstWin = raw.firstWin as number;
  return level;
}

/**
 * The totals, or null for a bad shape. A level `known` does not tell of is dropped and the rest
 * kept: a new level reaches the preview before the Worker is redeployed.
 */
export function parseTotals(raw: unknown, known: (level: string) => boolean): Totals | null {
  if (!isObj(raw)) return null;
  if (typeof raw.id !== 'string' || !ID_RE.test(raw.id)) return null;
  // a v1.1.2 delta batch (numbered per device) is not totals
  if ('seq' in raw || 'device' in raw) return null;
  if (!isCount(raw.stamp)) return null;
  if (typeof raw.version !== 'string' || raw.version.length > MAX_VERSION) return null;
  if (!isCount(raw.launches, MAX_LAUNCHES) || !isCount(raw.playMs, MAX_PLAY_MS)) return null;
  if (!Array.isArray(raw.levels)) return null;
  const seen = new Set<string>();
  const levels: LevelTotals[] = [];
  for (const r of raw.levels) {
    const l = parseLevel(r);
    if (!l || seen.has(l.level)) return null;
    seen.add(l.level);
    if (known(l.level)) levels.push(l);
  }
  return {
    id: raw.id,
    version: raw.version,
    stamp: raw.stamp,
    launches: raw.launches,
    playMs: raw.playMs,
    levels,
  };
}
