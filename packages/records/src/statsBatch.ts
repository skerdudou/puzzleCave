// The body of POST /stats, checked (design: docs/superpowers/specs/2026-12-06-analytics-design.md).

export type Medal = 'gold' | 'silver' | 'bronze';
export type MasterMedal = 'master' | 'grandMaster';

/** One level's progress as the player has it now, with the attempts since the last batch. */
export interface LevelDelta {
  level: string;
  completed: boolean;
  bestMoves?: number;
  bestTimeMs?: number;
  masterBestMoves?: number;
  masterBestTimeMs?: number;
  medals: { moves?: Medal; time?: Medal; master?: MasterMedal };
  attempts: number;
  /** the attempt (1-based, among this batch's) that was the first win */
  winAt?: number;
}

export interface Batch {
  id: string;
  /** the sending device's random id: `seq` counts that device's batches */
  device: string;
  seq: number;
  version: string;
  launches: number;
  playMs: number;
  levels: LevelDelta[];
}

export const ID_RE = /^[A-Za-z0-9_-]{22}$/;

const MAX_LAUNCHES = 50;
const MAX_PLAY_MS = 24 * 3600 * 1000;
const MAX_ATTEMPTS = 500;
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

function parseLevel(raw: unknown): LevelDelta | null {
  if (!isObj(raw) || typeof raw.level !== 'string' || typeof raw.completed !== 'boolean') {
    return null;
  }
  if (!isCount(raw.attempts, MAX_ATTEMPTS)) return null;
  if (raw.winAt !== undefined && !(isCount(raw.winAt, MAX_ATTEMPTS) && raw.winAt >= 1)) return null;
  for (const k of NUMBERS) {
    if (raw[k] !== undefined && !isCount(raw[k])) return null;
  }
  // a first win is among the batch's attempts, and the level is then completed
  if (raw.winAt !== undefined && (raw.completed !== true || raw.winAt > raw.attempts)) return null;
  if (!isObj(raw.medals)) return null;
  const m = raw.medals;
  if (!isOptEnum(m.moves, MEDALS) || !isOptEnum(m.time, MEDALS)) return null;
  if (!isOptEnum(m.master, MASTER_MEDALS)) return null;
  const level: LevelDelta = {
    level: raw.level,
    completed: raw.completed,
    medals: {},
    attempts: raw.attempts,
  };
  if (m.moves !== undefined) level.medals.moves = m.moves as Medal;
  if (m.time !== undefined) level.medals.time = m.time as Medal;
  if (m.master !== undefined) level.medals.master = m.master as MasterMedal;
  for (const k of NUMBERS) if (raw[k] !== undefined) level[k] = raw[k] as number;
  if (raw.winAt !== undefined) level.winAt = raw.winAt as number;
  return level;
}

/**
 * The batch, or null for a bad shape. A level `known` does not tell of is dropped and the rest
 * kept: a new level reaches the preview before the Worker is redeployed.
 */
export function parseBatch(raw: unknown, known: (level: string) => boolean): Batch | null {
  if (!isObj(raw)) return null;
  if (typeof raw.id !== 'string' || !ID_RE.test(raw.id)) return null;
  if (typeof raw.device !== 'string' || !ID_RE.test(raw.device)) return null;
  if (!isCount(raw.seq) || raw.seq < 1) return null;
  if (typeof raw.version !== 'string' || raw.version.length > MAX_VERSION) return null;
  if (!isCount(raw.launches, MAX_LAUNCHES) || !isCount(raw.playMs, MAX_PLAY_MS)) return null;
  if (!Array.isArray(raw.levels)) return null;
  const seen = new Set<string>();
  const levels: LevelDelta[] = [];
  for (const r of raw.levels) {
    const l = parseLevel(r);
    if (!l || seen.has(l.level)) return null;
    seen.add(l.level);
    if (known(l.level)) levels.push(l);
  }
  return {
    id: raw.id,
    device: raw.device,
    seq: raw.seq,
    version: raw.version,
    launches: raw.launches,
    playMs: raw.playMs,
    levels,
  };
}
