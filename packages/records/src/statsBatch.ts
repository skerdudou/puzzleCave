// The body of POST /stats, checked (design: docs/superpowers/specs/2026-12-08-stats-in-save-design.md).

export type Medal = 'gold' | 'silver' | 'bronze';
export type MasterMedal = 'master' | 'grandMaster';

/** One level's progress as this id's save has it now, with its total attempts. */
export interface LevelTotals {
  level: string;
  completed: boolean;
  bestMoves?: number;
  bestTimeMs?: number;
  /** the device the best time was set on (absent: not noted, or an older client) */
  timeForm?: 'touch' | 'desktop';
  masterBestMoves?: number;
  masterBestTimeMs?: number;
  medals: { moves?: Medal; time?: Medal; master?: MasterMedal };
  /** total attempts of this id's save on the level */
  attempts: number;
  /** the attempts up to and including the first win (needs completed) */
  firstWin?: number;
}

/** The game's settings worth counting; every key is optional, a bad one is dropped on parsing. */
export interface StatsSettings {
  /** what the sending device is played with: a touch screen, or a mouse and keyboard */
  form?: 'touch' | 'desktop';
  lang?: string;
  repeatRate?: number;
  cloud?: boolean;
  ranking?: 'initials' | 'anonymous' | 'off' | 'none';
  music?: boolean;
  musicVolume?: number;
  sfx?: boolean;
  sfxVolume?: number;
  vibration?: boolean;
  touchControl?: string;
  dragMode?: string;
  dragStep?: number;
  torchlight?: boolean;
  dust?: boolean;
  vignette?: boolean;
  smoothing?: boolean;
  /** Kept for older clients (v1.1.x still send it); the current game no longer does. */
  floatingBlocks?: boolean;
}

/** The arcade runs of every device of the save, added up (the arcade design, decision 11). */
export interface ArcadeTotals {
  runs: number;
  /** the longest run, ms */
  bestMs: number;
  /** 'YYYY-MM-DD' (UTC) → runs that day */
  byDay: Record<string, number>;
  /** runs by 15 s bucket, the last taking every longer run */
  durations: number[];
  /** `durations` of the touch devices and of the desktop ones; the rest did not tell */
  durationsForms?: { touch: number[]; desktop: number[] };
  /** `${cause}:${phase}` → deaths; cause red | water | rock | quit (a run given up), phase 0 to 3 */
  deaths: Record<string, number>;
  /** piece id → deaths on it */
  pieces: Record<string, number>;
  /**
   * `${cause}:${bucket}` → deaths, the bucket that of `durations`; only the runs counted since the
   * game counts it (absent from older clients)
   */
  deathTimes?: Record<string, number>;
}

/** The totals of a stats id: they replace the stored ones, unless the stored stamp is newer. */
export interface Totals {
  id: string;
  version: string;
  /** freshness of the save these totals come from (ms) */
  stamp: number;
  launches: number;
  /**
   * the time in levels and arcade runs; absent from older clients, whose `playMs` (the page open,
   * menus included) is ignored
   */
  gameMs?: number;
  levels: LevelTotals[];
  /**
   * the game time (ms) of the save's touch devices and of its desktop ones; the rest of gameMs is
   * from devices that did not tell (absent from older clients)
   */
  forms?: { touch: number; desktop: number };
  /** absent from older clients */
  settings?: StatsSettings;
  platform?: string;
  /** absent: none, or unchanged since the last acknowledged (the stored row stays) */
  arcade?: ArcadeTotals;
}

export const ID_RE = /^[A-Za-z0-9_-]{22}$/;

const MAX_LAUNCHES = 100_000;
const MAX_PLAY_MS = 36_000_000_000; // 10 000 h
const MAX_ATTEMPTS = 100_000;
const MAX_VERSION = 32;
const MEDALS = ['gold', 'silver', 'bronze'];
const MASTER_MEDALS = ['master', 'grandMaster'];
const NUMBERS = ['bestMoves', 'bestTimeMs', 'masterBestMoves', 'masterBestTimeMs'] as const;

/** The caps on the arcade totals: the game's buckets, its days kept, the deaths' keys, pieces. */
export const ARCADE_BUCKETS = 40;
export const ARCADE_DAYS = 30;
/** the causes: the three deaths and a run given up */
const ARCADE_CAUSES = 4;
const ARCADE_DEATH_KEYS = ARCADE_CAUSES * 4;
const ARCADE_PIECES = 120;
const MAX_ARCADE_RUNS = 10_000_000;
const DEATH_KEY = /^(red|water|rock|quit):[0-3]$/;
/** a cause and a duration bucket, 0 to ARCADE_BUCKETS − 1 */
const DEATH_TIME_KEY = /^(red|water|rock|quit):([0-9]|[1-3][0-9])$/;
const ARCADE_DEATH_TIME_KEYS = ARCADE_CAUSES * ARCADE_BUCKETS;
const DAY_KEY = /^\d{4}-\d{2}-\d{2}$/;
const PIECE_KEY = /^[A-Za-z0-9_-]{1,32}$/;

const MAX_SETTING_STRING = 16;
const MAX_SETTING_NUMBER = 1000;
const PLATFORM_RE = /^[a-z0-9-]{1,16}$/;
const RANKINGS = ['initials', 'anonymous', 'off', 'none'];
const FORMS = ['touch', 'desktop'];
/** A setting's type, or the values it may have. */
const SETTING_TYPES: Record<keyof StatsSettings, 'string' | 'number' | 'boolean' | string[]> = {
  form: FORMS,
  lang: 'string',
  repeatRate: 'number',
  cloud: 'boolean',
  ranking: RANKINGS,
  music: 'boolean',
  musicVolume: 'number',
  sfx: 'boolean',
  sfxVolume: 'number',
  vibration: 'boolean',
  touchControl: 'string',
  dragMode: 'string',
  dragStep: 'number',
  torchlight: 'boolean',
  dust: 'boolean',
  vignette: 'boolean',
  smoothing: 'boolean',
  // kept for older clients (v1.1.x still send it); the current game no longer does
  floatingBlocks: 'boolean',
};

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
  // an extra: a bad one is dropped
  if (level.bestTimeMs !== undefined && FORMS.includes(raw.timeForm as string))
    level.timeForm = raw.timeForm as 'touch' | 'desktop';
  if (raw.firstWin !== undefined) level.firstWin = raw.firstWin as number;
  return level;
}

/**
 * A record of counts (each at most MAX_ARCADE_RUNS) whose keys match `key`, at most `max` of
 * them, its keys sorted (a resend in another order compares equal); null otherwise.
 */
function keyedCounts(raw: unknown, key: RegExp, max: number): Record<string, number> | null {
  if (!isObj(raw)) return null;
  const entries = Object.entries(raw);
  if (entries.length > max) return null;
  const out: [string, number][] = [];
  for (const [k, v] of entries) {
    if (!key.test(k) || !isCount(v, MAX_ARCADE_RUNS)) return null;
    out.push([k, v]);
  }
  return Object.fromEntries(out.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}

/** The durations per device form, parts of `durations`; dropped (an extra) when they are not. */
function parseDurationsForms(
  raw: unknown,
  durations: number[],
): { touch: number[]; desktop: number[] } | undefined {
  if (!isObj(raw)) return undefined;
  const { touch, desktop } = raw;
  for (const a of [touch, desktop])
    if (!Array.isArray(a) || a.length > durations.length || !a.every((n) => isCount(n)))
      return undefined;
  const forms = { touch: touch as number[], desktop: desktop as number[] };
  return durations.every((n, i) => (forms.touch[i] ?? 0) + (forms.desktop[i] ?? 0) <= n)
    ? forms
    : undefined;
}

/** The arcade totals, or null for a bad shape (the whole body is then refused). */
function parseArcade(raw: unknown): ArcadeTotals | null {
  if (!isObj(raw)) return null;
  if (!isCount(raw.runs, MAX_ARCADE_RUNS) || !isCount(raw.bestMs, MAX_PLAY_MS)) return null;
  const { durations } = raw;
  if (!Array.isArray(durations) || durations.length > ARCADE_BUCKETS) return null;
  if (!durations.every((n) => isCount(n, MAX_ARCADE_RUNS))) return null;
  const byDay = keyedCounts(raw.byDay, DAY_KEY, ARCADE_DAYS);
  const deaths = keyedCounts(raw.deaths, DEATH_KEY, ARCADE_DEATH_KEYS);
  const pieces = keyedCounts(raw.pieces, PIECE_KEY, ARCADE_PIECES);
  if (!byDay || !deaths || !pieces) return null;
  const durationsForms = parseDurationsForms(raw.durationsForms, durations as number[]);
  // an extra: a bad one is dropped, as are more deaths than runs
  const times = keyedCounts(raw.deathTimes, DEATH_TIME_KEY, ARCADE_DEATH_TIME_KEYS);
  const deathTimes =
    times && Object.values(times).reduce((s, n) => s + n, 0) <= raw.runs ? times : null;
  return {
    runs: raw.runs,
    bestMs: raw.bestMs,
    byDay,
    durations: durations as number[],
    ...(durationsForms ? { durationsForms } : {}),
    deaths,
    pieces,
    ...(deathTimes ? { deathTimes } : {}),
  };
}

/** The settings that are known keys of the right type and size; the others are dropped. */
function parseSettings(raw: unknown): StatsSettings | undefined {
  if (!isObj(raw)) return undefined;
  const out: Record<string, unknown> = {};
  for (const [key, type] of Object.entries(SETTING_TYPES)) {
    const v = raw[key];
    const ok =
      type === 'boolean'
        ? typeof v === 'boolean'
        : type === 'number'
          ? typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= MAX_SETTING_NUMBER
          : Array.isArray(type)
            ? typeof v === 'string' && type.includes(v)
            : typeof v === 'string' && v.length <= MAX_SETTING_STRING;
    if (ok) out[key] = v;
  }
  return out as StatsSettings;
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
  if (!isCount(raw.launches, MAX_LAUNCHES)) return null;
  if (raw.gameMs !== undefined && !isCount(raw.gameMs, MAX_PLAY_MS)) return null;
  if (!Array.isArray(raw.levels)) return null;
  const seen = new Set<string>();
  const levels: LevelTotals[] = [];
  for (const r of raw.levels) {
    const l = parseLevel(r);
    if (!l || seen.has(l.level)) return null;
    seen.add(l.level);
    if (known(l.level)) levels.push(l);
  }
  const totals: Totals = {
    id: raw.id,
    version: raw.version,
    stamp: raw.stamp,
    launches: raw.launches,
    levels,
  };
  if (raw.gameMs !== undefined) totals.gameMs = raw.gameMs;
  // the game time per device form: parts of gameMs (without it, parts of an older client's playMs)
  if (raw.forms !== undefined && totals.gameMs !== undefined) {
    if (!isObj(raw.forms)) return null;
    const { touch, desktop } = raw.forms;
    if (!isCount(touch) || !isCount(desktop) || touch + desktop > totals.gameMs) return null;
    totals.forms = { touch, desktop };
  }
  // the arcade totals are counts like the rest: a bad shape refuses the body
  if (raw.arcade !== undefined) {
    const arcade = parseArcade(raw.arcade);
    if (!arcade) return null;
    totals.arcade = arcade;
  }
  // the settings and platform are extras: bad ones are dropped, the totals kept
  const settings = parseSettings(raw.settings);
  if (settings) totals.settings = settings;
  if (typeof raw.platform === 'string' && PLATFORM_RE.test(raw.platform)) {
    totals.platform = raw.platform;
  }
  return totals;
}
