import { arcade, resolveThresholds, type Chapter, type LevelData } from '@puzzlecave/core';

/** A histogram: [value, count] pairs, value ascending. */
export type Histogram = [number, number][];

/** A figure by device form: touch screens, desktops, and the devices that did not tell. */
export interface Forms<T> {
  touch: T;
  desktop: T;
  unknown: T;
}

/** The body of GET /stats, mirrored from packages/records/src/statsStore.ts. */
export interface StatsAggregates {
  players: { active7: number; active30: number; total: number };
  /** over the players active in 30 days */
  medianLaunches: number | null;
  medianPlayMs: number | null;
  levels: Record<
    string,
    {
      players: number;
      completed: number;
      firstWinMedian: number | null;
      grandMasters: number;
      moves: Histogram;
      /** the best times in tenths of a second (truncated) */
      timeDs: Histogram;
      /** `timeDs` by the device each time was set on (missing from an older cached result) */
      timeDsForms?: Forms<Histogram>;
      masterMoves: Histogram;
      firstWin: Histogram;
    }
  >;
  chapters: { first: string; any: number; all: number }[];
  // those below can be missing: a result cached by an older Worker (up to 10 minutes)
  /** over the players active in 30 days: 7 counts, in the order of LAUNCH_BUCKETS */
  launchesHist?: number[];
  /** over the players active in 30 days: 7 counts, in the order of PLAY_BUCKETS */
  playHist?: number[];
  /**
   * playHist split by the device form of each player: the one they played the most on, else that of
   * their last send; unknown: an older game
   */
  playHistForms?: Forms<number[]>;
  /** the players active in 30 days by their device form (as in playHistForms) */
  activeForms?: Forms<number>;
  /** the play time (ms) on each device form, summed over the players active in 30 days */
  formsMs?: { touch: number; desktop: number };
  /** setting key → value (as a string) → players active in 30 days; includes 'platform' */
  settings?: Record<string, Record<string, number>>;
  /** the players active each UTC day: the last 30 days ending today, oldest first (0 if none) */
  activeDays?: [string, number][];
  /** activeDays by the form of the device used that day */
  activeDaysForms?: Forms<number[]>;
  /** the arcade runs of the players active in 30 days (missing from an older cached result) */
  arcade?: {
    /** the players with at least one run */
    players: number;
    /** players by their best, 15 s buckets (40, the last taking the longer ones) */
    best: number[];
    /** `best` by the players' device form */
    bestForms?: Forms<number[]>;
    /** the runs each UTC day, the last 30 days ending today, oldest first */
    runsByDay: { day: string; runs: number }[];
    /** the runs by duration, 15 s buckets like `best` (missing from an older cached result) */
    durations?: number[];
    /** `durations` by the device of each run */
    durationsForms?: Forms<number[]>;
    /** the median run's 15 s bucket, as its start (ms); null without runs */
    medianMs: number | null;
    /** `${cause}:${phase}` → deaths */
    deaths: Record<string, number>;
    /**
     * `${cause}:${bucket}` → deaths, the 15 s buckets of `durations`; only the runs counted since
     * the game counts it (missing from an older Worker)
     */
    deathTimes?: Record<string, number>;
    /** the 15 deadliest pieces, the deadliest first */
    pieces: { id: string; deaths: number }[];
  };
}

/** The arcade's duration buckets (ms); the last of ARCADE_BUCKETS takes every longer run. */
export const ARCADE_BUCKET_MS = 15_000;
export const ARCADE_BUCKETS = 40;

/** A time as m:ss. */
export const minSec = (ms: number): string => {
  const s = Math.round(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

/** A duration bucket's axis label (its start) and its range ("1:15–1:30"; the last: "9:45 et plus"). */
export function arcadeBucket(i: number): { tick: string; range: string } {
  const start = minSec(i * ARCADE_BUCKET_MS);
  if (i >= ARCADE_BUCKETS - 1) return { tick: `${start}+`, range: `${start} et plus` };
  return { tick: start, range: `${start}–${minSec((i + 1) * ARCADE_BUCKET_MS)}` };
}

/**
 * The arcade's phases after the first (the bands of the cave: arcade.BANDS) and the causes a run
 * ends by (the deaths, a run given up), in French.
 */
export const ARCADE_PHASES = ['Eau', 'Clés et portes', '13 rangées'] as const;
export const ARCADE_CAUSES = [
  { cause: 'red', label: 'feu' },
  { cause: 'water', label: 'eau' },
  { cause: 'rock', label: 'rocher' },
  // not a death: a run given up (Escape, the heading's ✕), its own line
  { cause: 'quit', label: 'abandon' },
] as const;
export type ArcadeCause = (typeof ARCADE_CAUSES)[number]['cause'];

/** What the page's Arcade section shows. */
export interface ArcadeView {
  players: number;
  /** the runs of the 30 days */
  runs: number;
  /** the median run's bucket ("0:45–1:00"), null without runs */
  median: string | null;
  /** the deaths by the time into the run; null when the aggregates lack them (an older Worker) */
  deathTimes: DeathTimes | null;
  /** the deadliest pieces; `label` the id, or a name for the open column */
  pieces: { id: string; label: string; deaths: number }[];
  /**
   * The two windows of the figures: the runs (per day) are those of the last 30 days; the rest
   * (best, median, deaths, pieces) adds up every run of the players active in 30 days.
   */
  scope: { days: string; lifetime: string };
}

/** The scopes of the Arcade section's figures (ArcadeView.scope). */
export const ARCADE_SCOPE = {
  days: 'sur les 30 derniers jours',
  lifetime: 'toutes les parties des joueurs actifs sur 30 jours',
} as const;

/**
 * The arcade's deaths by the time into the run: per 15 s bucket, those of each cause and the
 * runs still going at its start. Each run counted ends in one death, so the runs that reach a
 * bucket are the deaths in it and after it.
 */
export interface DeathTimes {
  /** the runs counted (each one death) */
  runs: number;
  /** the buckets shown, 0 to buckets − 1: up to the last death, and past the phases' marks */
  buckets: number;
  /** the runs still going at each bucket's start */
  alive: number[];
  series: {
    cause: ArcadeCause;
    label: string;
    counts: number[];
    /** the share of the runs going at the bucket's start that die there of this; null: none */
    rates: (number | null)[];
  }[];
  /** where the fire enters each phase after the first (no clock picked), in buckets */
  phases: { name: string; at: number }[];
}

/**
 * The fewest runs going for a rate to be drawn: below, one death makes it jump (the last runs
 * give 100 %); the tooltip and the table still give it.
 */
export const RATE_MIN_RUNS = 10;

/** The deaths by time, from `${cause}:${bucket}` counts. */
export function deathTimes(counts: Record<string, number>): DeathTimes {
  const phases = ARCADE_PHASES.map((name, i) => ({
    name,
    at: arcade.redReachesMs(arcade.BANDS[i + 1]![0]) / ARCADE_BUCKET_MS,
  }));
  const raw = ARCADE_CAUSES.map(({ cause }) =>
    Array.from({ length: ARCADE_BUCKETS }, (_, b) => counts[`${cause}:${b}`] ?? 0),
  );
  const total = (b: number) => raw.reduce((s, c) => s + c[b]!, 0);
  let lastDeath = -1;
  for (let b = 0; b < ARCADE_BUCKETS; b++) if (total(b) > 0) lastDeath = b;
  const buckets = Math.min(ARCADE_BUCKETS, Math.max(lastDeath, Math.floor(phases.at(-1)!.at)) + 1);
  const alive = new Array<number>(buckets).fill(0);
  let going = 0;
  for (let b = ARCADE_BUCKETS - 1; b >= 0; b--) {
    going += total(b);
    if (b < buckets) alive[b] = going;
  }
  return {
    runs: going,
    buckets,
    alive,
    series: ARCADE_CAUSES.map(({ cause, label }, i) => {
      const c = raw[i]!.slice(0, buckets);
      return {
        cause,
        label,
        counts: c,
        rates: c.map((n, b) => (alive[b]! > 0 ? n / alive[b]! : null)),
      };
    }),
    phases,
  };
}

/** The open column laid when no piece fits (world.ts OPEN_PIECE): not a piece, named for what it is. */
const PIECE_LABELS: Record<string, string> = { open: 'raccord (colonne ouverte)' };

/** The Arcade section's figures, or null when the aggregates have none (an older Worker). */
export function arcadeView(a: StatsAggregates['arcade']): ArcadeView | null {
  if (!a) return null;
  return {
    players: a.players,
    runs: a.runsByDay.reduce((s, d) => s + d.runs, 0),
    median: a.medianMs === null ? null : arcadeBucket(a.medianMs / ARCADE_BUCKET_MS).range,
    deathTimes: a.deathTimes ? deathTimes(a.deathTimes) : null,
    pieces: a.pieces.map((p) => ({ ...p, label: PIECE_LABELS[p.id] ?? p.id })),
    scope: { ...ARCADE_SCOPE },
  };
}

/**
 * The share of the play time on each device form (that of the devices that did not tell left
 * out); null when there is none.
 */
export function formShares(ms: StatsAggregates['formsMs']): string | null {
  if (!ms || !(ms.touch + ms.desktop > 0)) return null;
  const touch = Math.round((ms.touch / (ms.touch + ms.desktop)) * 100);
  // (no line break inside a share)
  return `${touch}\u00a0%\u00a0tactile · ${100 - touch}\u00a0%\u00a0desktop`;
}

/** The players on each device form ("3 tactile · 2 desktop · 1 inconnu"); '' when unknown to us. */
export function formCounts(f: Forms<number> | undefined): string {
  if (!f) return '';
  const unknown = f.unknown > 0 ? ` · ${f.unknown} ${f.unknown > 1 ? 'inconnus' : 'inconnu'}` : '';
  return `${f.touch} tactile · ${f.desktop} desktop${unknown}`;
}

/** The share of gold times on each device form ("12 % tactile (4 j.) · 45 % desktop (9 j.)"). */
export function goldTimeByForm(f: Forms<Histogram> | undefined, goldS: number): string {
  if (!f) return '';
  const part = (h: Histogram, name: string) => {
    const share = shareAtMost(h, goldTimeLimitDs(goldS));
    return share === null ? null : `${Math.round(share * 100)} % ${name} (${total(h)} j.)`;
  };
  return [part(f.touch, 'tactile'), part(f.desktop, 'desktop')].filter(Boolean).join(' · ');
}

/** The players a split histogram counts, on each device form. */
export function formTotals(f: Forms<number[]> | undefined): Forms<number> | undefined {
  if (!f) return undefined;
  const sum = (a: number[]) => a.reduce((s, n) => s + n, 0);
  return { touch: sum(f.touch), desktop: sum(f.desktop), unknown: sum(f.unknown) };
}

/** The buckets of launchesHist (an edge belongs to the bucket it opens). */
export const LAUNCH_BUCKETS = ['1', '2', '3–5', '6–10', '11–20', '21–50', '51+'] as const;
/** The buckets of playHist. */
export const PLAY_BUCKETS = [
  '< 5 min',
  '5–15 min',
  '15–30 min',
  '30 min–1 h',
  '1–2 h',
  '2–5 h',
  '5 h+',
] as const;

/** A value of a setting and its share of the players who sent that setting. */
export interface Share {
  value: string;
  label: string;
  count: number;
  share: number;
}

/**
 * The shares of a setting's values over the players counted for it (those who sent it), the
 * largest first; null when nobody did.
 */
export function settingShares(
  counts: Record<string, number> | undefined,
  label: (value: string) => string = (v) => v,
): Share[] | null {
  if (!counts) return null;
  const entries = Object.entries(counts).filter(([, c]) => c > 0);
  const n = entries.reduce((s, [, c]) => s + c, 0);
  if (n === 0) return null;
  return entries
    .sort(([a, x], [b, y]) => y - x || (a < b ? -1 : a > b ? 1 : 0))
    .map(([value, count]) => ({ value, label: label(value), count, share: count / n }));
}

/** A setting the page shows: its key in GET /stats, its French name, its values' names. */
export interface SettingDef {
  key: string;
  name: string;
  label?: (value: string) => string;
}

const named =
  (names: Record<string, string>) =>
  (v: string): string =>
    names[v] ?? v;
const yesNo = named({ true: 'oui', false: 'non' });
const percent = (v: string) => `${v} %`;

/** The settings of the page's compact block (the ranking: its choice only, never initials). */
export const SUMMARY_SETTINGS: readonly SettingDef[] = [
  {
    key: 'lang',
    name: 'Langue',
    label: named({ en: 'anglais', fr: 'français', de: 'allemand', es: 'espagnol', it: 'italien' }),
  },
  { key: 'repeatRate', name: 'Répétition', label: (v) => `${v} coups/s` },
  { key: 'cloud', name: 'Drive', label: named({ true: 'connecté', false: 'non connecté' }) },
  {
    key: 'ranking',
    name: 'Classement',
    label: named({
      initials: 'initiales',
      anonymous: 'anonyme',
      off: 'ne participe pas',
      none: 'sans réponse',
    }),
  },
];

/** Every other setting and the platform, for the details dialog. */
export const DETAIL_SETTINGS: readonly SettingDef[] = [
  { key: 'music', name: 'Musique', label: yesNo },
  { key: 'musicVolume', name: 'Volume musique', label: percent },
  { key: 'sfx', name: 'Bruitages', label: yesNo },
  { key: 'sfxVolume', name: 'Volume bruitages', label: percent },
  { key: 'vibration', name: 'Vibrations', label: yesNo },
  {
    key: 'touchControl',
    name: 'Contrôle tactile',
    label: named({ drag: 'glisser', tap: 'zones de toucher' }),
  },
  { key: 'dragMode', name: 'Glissé', label: named({ dynamic: 'dynamique', fixed: 'fixe' }) },
  { key: 'dragStep', name: 'Glissé fixe', label: (v) => `${v} px/coup` },
  { key: 'torchlight', name: 'Lueur', label: yesNo },
  { key: 'dust', name: 'Poussière', label: yesNo },
  { key: 'vignette', name: 'Vignettage', label: yesNo },
  { key: 'smoothing', name: 'Lissage', label: yesNo },
  { key: 'platform', name: 'Plateforme' },
];

/** A setting's row: its name and its values' shares. */
export interface SettingRow {
  key: string;
  name: string;
  shares: Share[];
}

/**
 * The rows of the settings `defs` that have counts, in their order; null when the aggregates have
 * no settings at all (an older Worker).
 */
export function settingRows(
  settings: StatsAggregates['settings'],
  defs: readonly SettingDef[],
): SettingRow[] | null {
  if (!settings) return null;
  const rows: SettingRow[] = [];
  for (const d of defs) {
    const shares = settingShares(settings[d.key], d.label);
    if (shares) rows.push({ key: d.key, name: d.name, shares });
  }
  return rows;
}

export interface LevelRow {
  id: string;
  title: string;
  finished: number;
  firstWinMedian: number | null;
  movesMedian: number | null;
  goldMovesShare: number | null;
  timeMedianS: number | null;
  goldTimeShare: number | null;
  platinumShare: number | null;
  grandMasterShare: number | null;
  warnMoves: boolean;
  warnTime: boolean;
  fewData: boolean;
}

/** Below this share of finishers with gold, a level is flagged as perhaps too hard. */
export const WARN_SHARE = 0.15;
/** Below this many finishers, a level's figures are flagged as few data. */
export const FEW_DATA = 10;

const total = (h: Histogram): number => h.reduce((s, [, c]) => s + c, 0);

/**
 * The value at index floor(count × q) of the values a histogram counts (the last for q = 1), or
 * null if empty.
 */
export function quantile(h: Histogram, q: number): number | null {
  const n = total(h);
  if (n === 0) return null;
  let index = Math.min(n - 1, Math.floor(n * q));
  for (const [v, c] of h) {
    if (index < c) return v;
    index -= c;
  }
  return null;
}

/** The median of the values a histogram counts (the one at index count/2), or null if empty. */
export function median(h: Histogram): number | null {
  return quantile(h, 0.5);
}

/**
 * The last `timeDs` bucket (tenths of a second, truncated) wholly within a gold time in seconds:
 * 16.6 s counts the bucket 165 (16.5 to 16.599 s), not 166.
 */
export function goldTimeLimitDs(goldS: number): number {
  return Math.round(goldS * 10) - 1;
}

/** The values lo to hi (both included) of a histogram, grouped. */
export interface Bin {
  lo: number;
  hi: number;
  count: number;
}

export interface Binned {
  /** the width of every bin, in the histogram's unit */
  step: number;
  /** contiguous, empty ones included */
  bins: Bin[];
  /** the values past the last bin (past the cap), counted together */
  over: { from: number; count: number } | null;
}

export interface BinOptions {
  /** at most this many bins */
  maxBins: number;
  /** the smallest step (5 for tenths of a second: half seconds) */
  minStep?: number;
  /** a bin edge falls on anchor + k × step (default 0) */
  anchor?: number;
  /** values the bins cover even without data (the thresholds) */
  extent?: [number, number];
  /** the values past the bin holding the cap go to the overflow bin */
  cap?: number;
}

/** The steps 1, 2, 5, 10, 20, 50… from `min` up. */
function* niceSteps(min: number): Generator<number> {
  for (let p = 1; ; p *= 10) {
    for (const m of [1, 2, 5]) if (m * p >= min) yield m * p;
  }
}

/**
 * Groups a histogram of integer values into contiguous bins of a 1-2-5 step (the smallest that
 * fits in maxBins), their edges on anchor + k × step. Every count lands in one bin or in the
 * overflow.
 */
export function binHistogram(h: Histogram, o: BinOptions): Binned {
  if (h.length === 0) return { step: o.minStep ?? 1, bins: [], over: null };
  const anchor = o.anchor ?? 0;
  let lo = h[0]![0];
  let hi = h.at(-1)![0];
  if (o.extent) {
    lo = Math.min(lo, o.extent[0]);
    hi = Math.max(hi, o.extent[1]);
  }
  if (o.cap !== undefined) hi = Math.min(hi, Math.max(o.cap, lo));
  const index = (v: number, step: number) => Math.floor((v - anchor) / step);
  let step = 1;
  for (step of niceSteps(o.minStep ?? 1)) {
    if (index(hi, step) - index(lo, step) + 1 <= Math.max(1, o.maxBins)) break;
  }
  const first = index(lo, step);
  const bins: Bin[] = [];
  for (let k = first; k <= index(hi, step); k++) {
    const start = anchor + k * step;
    bins.push({ lo: start, hi: start + step - 1, count: 0 });
  }
  const end = bins.at(-1)!.hi;
  let past = 0;
  for (const [v, c] of h) {
    if (v > end) past += c;
    else bins[index(v, step) - first]!.count += c;
  }
  return { step, bins, over: past > 0 ? { from: end + 1, count: past } : null };
}

/**
 * Where a chart's scale ends when the histogram has a long tail (a player who left the level
 * running): 1.5 × the 90th percentile, or the extent (the highest threshold) if higher. Undefined
 * when the values do not reach far past it.
 */
export function displayCap(h: Histogram, extentHi: number): number | undefined {
  const q = quantile(h, 0.9);
  if (q === null) return undefined;
  const cap = Math.max(extentHi, Math.ceil(q * 1.5));
  return h.at(-1)![0] > cap * 1.25 ? cap : undefined;
}

/** The share of the histogram's total whose value is at most `limit`, or null if it is empty. */
export function shareAtMost(h: Histogram, limit: number): number | null {
  const n = total(h);
  if (n === 0) return null;
  return h.reduce((s, [v, c]) => (v <= limit ? s + c : s), 0) / n;
}

/**
 * The rows of a chapter's table, against the thresholds of the bundle that serves the page (the
 * current ones: the histograms hold raw scores, not the medals of their day). The time thresholds
 * are in seconds, while the histogram's `timeDs` buckets are tenths of a second (truncated): a
 * bucket counts as gold only when all of it is within the gold time, so a gold time of 16.6 s
 * counts the bucket 165 (16.5 to 16.599 s) but not 166. The share may be up to 0.1 s short, never
 * over.
 */
export function levelRows(
  agg: StatsAggregates,
  chapter: Chapter,
  levelOf: (id: string) => LevelData,
): LevelRow[] {
  return chapter.levels.map((id) => {
    const level = levelOf(id);
    const th = resolveThresholds(level.thresholds);
    const s = agg.levels[id];
    const finished = s?.completed ?? 0;
    const goldMovesShare = s && th.moves ? shareAtMost(s.moves, th.moves.gold) : null;
    // a bucket of tenths counts as gold only when all of it is within the gold time
    const goldTimeShare =
      s && th.time ? shareAtMost(s.timeDs, goldTimeLimitDs(th.time.gold)) : null;
    const timeMedianDs = s ? median(s.timeDs) : null;
    return {
      id,
      title: `${level.name} (${id})`,
      finished,
      firstWinMedian: s?.firstWinMedian ?? null,
      movesMedian: s ? median(s.moves) : null,
      goldMovesShare,
      timeMedianS: timeMedianDs === null ? null : timeMedianDs / 10,
      goldTimeShare,
      platinumShare:
        s && th.grandMasterMoves !== undefined ? shareAtMost(s.moves, th.grandMasterMoves) : null,
      grandMasterShare: s && finished > 0 ? s.grandMasters / finished : null,
      warnMoves: goldMovesShare !== null && goldMovesShare < WARN_SHARE,
      warnTime: goldTimeShare !== null && goldTimeShare < WARN_SHARE,
      fewData: finished < FEW_DATA,
    };
  });
}
