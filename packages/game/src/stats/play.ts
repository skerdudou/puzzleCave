import { arcade, type DeviceForm } from '@puzzlecave/core';
import type { SaveData } from '../save';
import { ID_SHAPE } from './identity';

// The play counters kept in the save, one compartment per device (design:
// docs/superpowers/specs/2026-12-08-stats-in-save-design.md). Pure: the stats module counts and
// persists, the cloud merge merges.

/** What one device counted of the arcade runs (the arcade design, decision 11). */
export interface ArcadeCounts {
  runs: number;
  /** the longest run, ms */
  bestMs: number;
  /** 'YYYY-MM-DD' (UTC) → runs that day; only the last ARCADE_DAYS days are kept */
  byDay: Record<string, number>;
  /** runs by ARCADE_BUCKET_MS bucket: index min(floor(ms / ARCADE_BUCKET_MS), ARCADE_BUCKETS − 1) */
  durations: number[];
  /** `${cause}:${phase}` → deaths; cause red | water | rock, phase 0 to 3 (phaseOfColumn) */
  deaths: Record<string, number>;
  /** the id of the piece the player died on → deaths there */
  pieces: Record<string, number>;
  /**
   * `${cause}:${bucket}` → deaths, the bucket that of `durations`; absent before the first run
   * counted with it (2026-12-18), so it counts fewer runs than `durations`
   */
  deathTimes?: Record<string, number>;
}

export type { DeviceForm };

/** What one device counted in this save. Only that device changes it: it only grows. */
export interface DeviceCounts {
  launches: number;
  /**
   * The time the page was open, menus included, as counted until v1.1.4: no longer counted nor
   * sent, kept because those versions drop a compartment without it.
   */
  playMs: number;
  /** the time in a level or an arcade run, idle time left out (tracker.ts); absent before any */
  gameMs?: number;
  /** level id → attempts on this device */
  attempts: Record<string, number>;
  /** when this device last changed its compartment (ms): orders two copies of it */
  changed: number;
  /** the arcade runs ended on this device (absent before the first) */
  arcade?: ArcadeCounts;
  /** what the device is, as of its last launch (absent before the first launch that tells) */
  form?: DeviceForm;
}

/** The width of a duration bucket, and how many there are (the last takes every longer run). */
export const ARCADE_BUCKET_MS = 15_000;
export const ARCADE_BUCKETS = 40;
/** The days of `byDay` kept: today and the 29 before it. */
export const ARCADE_DAYS = 30;
/** At most this many piece ids in the totals (the Worker's cap; the game has far fewer pieces). */
export const ARCADE_MAX_PIECES = 120;
/** the causes a run ends by: the core's deaths, and a run given up (Escape, the heading's ✕) */
const DEATH_KEY = /^(red|water|rock|quit):[0-3]$/;
/** how many causes, for the caps on the keyed counts */
const CAUSES = 4;
/** a cause and a duration bucket, 0 to ARCADE_BUCKETS − 1 */
const DEATH_TIME_KEY = /^(red|water|rock|quit):([0-9]|[1-3][0-9])$/;
const DAY_KEY = /^\d{4}-\d{2}-\d{2}$/;
const PIECE_KEY = /^[A-Za-z0-9_-]{1,32}$/;

/** How an arcade run ended, as the statistics count it. */
export interface ArcadeRunEnd {
  ms: number;
  /** the core's death, or 'quit': the run given up */
  cause: arcade.DeathCause | 'quit';
  /** the band the player died in (phaseOfColumn) */
  phase: number;
  /** the id of the piece under the player (pieceAt) */
  piece: string;
}

export interface PlayData {
  /** one compartment per device, keyed by the device's random id (src/stats/tracker.ts) */
  devices: Record<string, DeviceCounts>;
  /** devices that left this save (split off at a disconnect): device id → when (ms) */
  gone: Record<string, number>;
  /** level id → attempts of every device, up to and including the level's first win; set once */
  firstWin: Record<string, number>;
}

/**
 * A compartment unchanged this long is an orphan (a device not played on any more): still kept
 * and counted in the totals, but not taken for another device sharing the save.
 */
export const ORPHAN_MS = 60 * 24 * 3600 * 1000;

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const isCount = (v: unknown): v is number =>
  typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;

/** The counts of a record whose values are all counts (≥ `min`), else undefined. */
function counts(raw: unknown, min = 0): Record<string, number> | undefined {
  if (!isObj(raw)) return undefined;
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (!isCount(v) || v < min) return undefined;
    out[k] = v;
  }
  return out;
}

/** The entries of a record that are counts (≥ `min`); the others dropped. */
function goodCounts(raw: unknown, min: number): Record<string, number> {
  const out: Record<string, number> = {};
  if (isObj(raw)) for (const [k, v] of Object.entries(raw)) if (isCount(v) && v >= min) out[k] = v;
  return out;
}

/** The counts of a record whose keys all match `key` (at most `max` of them), else undefined. */
function keyedCounts(raw: unknown, key: RegExp, max: number): Record<string, number> | undefined {
  const out = counts(raw);
  if (!out) return undefined;
  const keys = Object.keys(out);
  return keys.length <= max && keys.every((k) => key.test(k)) ? out : undefined;
}

/** A device's arcade counts, or undefined when malformed (dropped: they are statistics). */
function sanitiseArcade(raw: unknown): ArcadeCounts | undefined {
  if (!isObj(raw) || !isCount(raw.runs) || !isCount(raw.bestMs)) return undefined;
  const { durations } = raw;
  if (!Array.isArray(durations) || durations.length > ARCADE_BUCKETS) return undefined;
  if (!durations.every(isCount)) return undefined;
  // a device's own byDay is pruned to ARCADE_DAYS at each run: a few more are tolerated
  const byDay = keyedCounts(raw.byDay, DAY_KEY, 2 * ARCADE_DAYS);
  const deaths = keyedCounts(raw.deaths, DEATH_KEY, CAUSES * 4);
  const pieces = keyedCounts(raw.pieces, PIECE_KEY, ARCADE_MAX_PIECES);
  if (!byDay || !deaths || !pieces) return undefined;
  // added later: a bad one is dropped alone
  const deathTimes = keyedCounts(raw.deathTimes, DEATH_TIME_KEY, CAUSES * ARCADE_BUCKETS);
  return withoutStartRuns({
    runs: raw.runs,
    bestMs: raw.bestMs,
    byDay,
    durations: [...(durations as number[])],
    deaths,
    pieces,
    ...(deathTimes ? { deathTimes } : {}),
  });
}

/**
 * The counts less the runs ended on the start, which the game counted until 2026-12-12 (they
 * count nowhere since: countArcadeRun): each was a run, a death to the fire in phase 0, in the
 * first duration bucket, on a day among the oldest. Taken out where the save is read, so that the
 * saves sent to the stats send them clean (the user, 2026-12-15).
 */
function withoutStartRuns(a: ArcadeCounts): ArcadeCounts {
  const n = a.pieces[arcade.START_PIECE] ?? 0;
  if (n === 0) return a;
  delete a.pieces[arcade.START_PIECE];
  a.runs = Math.max(0, a.runs - n);
  const less = (rec: Record<string, number>, key: string, by: number): number => {
    const taken = Math.min(rec[key] ?? 0, by);
    if ((rec[key] ?? 0) - taken > 0) rec[key] = rec[key]! - taken;
    else delete rec[key];
    return taken;
  };
  less(a.deaths, 'red:0', n);
  if (a.durations.length > 0) a.durations[0] = Math.max(0, a.durations[0]! - n);
  let left = n;
  for (const day of Object.keys(a.byDay).sort()) if (left > 0) left -= less(a.byDay, day, left);
  return a;
}

function sanitiseCounts(raw: unknown): DeviceCounts | undefined {
  if (!isObj(raw) || !isCount(raw.launches) || !isCount(raw.playMs)) return undefined;
  if (typeof raw.changed !== 'number' || !Number.isFinite(raw.changed)) return undefined;
  const attempts = counts(raw.attempts);
  if (!attempts) return undefined;
  const c: DeviceCounts = {
    launches: raw.launches,
    playMs: raw.playMs,
    attempts,
    changed: raw.changed,
  };
  if (isCount(raw.gameMs)) c.gameMs = raw.gameMs;
  const arcadeCounts = sanitiseArcade(raw.arcade);
  if (arcadeCounts) c.arcade = arcadeCounts;
  if (raw.form === 'touch' || raw.form === 'desktop') c.form = raw.form;
  return c;
}

/** The counters read from a saved value; a malformed entry is dropped (they are statistics). */
export function sanitisePlay(raw: unknown): PlayData | undefined {
  if (!isObj(raw)) return undefined;
  const devices: Record<string, DeviceCounts> = {};
  if (isObj(raw.devices))
    for (const [id, c] of Object.entries(raw.devices)) {
      const ok = ID_SHAPE.test(id) ? sanitiseCounts(c) : undefined;
      if (ok) devices[id] = ok;
    }
  return { devices, gone: goodCounts(raw.gone, 0), firstWin: goodCounts(raw.firstWin, 1) };
}

/** Two copies of one compartment: the newer; equal dates, each counter's larger value. */
function mergeCounts(a: DeviceCounts, b: DeviceCounts): DeviceCounts {
  if (a.changed !== b.changed) return b.changed > a.changed ? b : a;
  const c: DeviceCounts = {
    launches: Math.max(a.launches, b.launches),
    playMs: Math.max(a.playMs, b.playMs),
    attempts: maxEach(a.attempts, b.attempts),
    changed: a.changed,
  };
  // the larger: a copy that went through a v1.1.4 device has lost it
  if (a.gameMs !== undefined || b.gameMs !== undefined)
    c.gameMs = Math.max(a.gameMs ?? 0, b.gameMs ?? 0);
  const arcadeCounts = mergeArcade(a.arcade, b.arcade);
  if (arcadeCounts) c.arcade = arcadeCounts;
  const form = a.form ?? b.form;
  if (form) c.form = form;
  return c;
}

/** Two records of counts, each key's larger value. */
function maxEach(a: Record<string, number>, b: Record<string, number>): Record<string, number> {
  const out = { ...a };
  for (const [k, n] of Object.entries(b)) out[k] = Math.max(out[k] ?? 0, n);
  return out;
}

/** Two records of counts, each key's sum. */
function addEach(into: Record<string, number>, b: Record<string, number>): void {
  for (const [k, n] of Object.entries(b)) into[k] = (into[k] ?? 0) + n;
}

/** Two copies of one device's arcade counts of the same date: each counter's larger value. */
function mergeArcade(a?: ArcadeCounts, b?: ArcadeCounts): ArcadeCounts | undefined {
  if (!a || !b) return copyArcade(a ?? b);
  return {
    runs: Math.max(a.runs, b.runs),
    bestMs: Math.max(a.bestMs, b.bestMs),
    byDay: maxEach(a.byDay, b.byDay),
    durations: Array.from({ length: Math.max(a.durations.length, b.durations.length) }, (_, i) =>
      Math.max(a.durations[i] ?? 0, b.durations[i] ?? 0),
    ),
    deaths: maxEach(a.deaths, b.deaths),
    pieces: maxEach(a.pieces, b.pieces),
    // a copy that went through an older game has lost it
    ...(a.deathTimes || b.deathTimes
      ? { deathTimes: maxEach(a.deathTimes ?? {}, b.deathTimes ?? {}) }
      : {}),
  };
}

/** A copy of arcade counts, sharing nothing with them. */
function copyArcade(a?: ArcadeCounts): ArcadeCounts | undefined {
  if (!a) return undefined;
  return {
    runs: a.runs,
    bestMs: a.bestMs,
    byDay: { ...a.byDay },
    durations: [...a.durations],
    deaths: { ...a.deaths },
    pieces: { ...a.pieces },
    ...(a.deathTimes ? { deathTimes: { ...a.deathTimes } } : {}),
  };
}

/**
 * Two saves' counters merged: each compartment's newer copy; a device marked gone after its
 * compartment last changed is dropped (the later of two marks), one that changed since comes back
 * and its mark goes; each level's lower first win (the earlier view of it).
 */
export function mergePlay(a?: PlayData, b?: PlayData): PlayData | undefined {
  if (!a) return b;
  if (!b) return a;
  const devices: Record<string, DeviceCounts> = { ...a.devices };
  for (const [id, c] of Object.entries(b.devices)) {
    const other = devices[id];
    devices[id] = other ? mergeCounts(other, c) : c;
  }
  const gone: Record<string, number> = { ...a.gone };
  for (const [id, at] of Object.entries(b.gone)) gone[id] = Math.max(gone[id] ?? at, at);
  for (const [id, at] of Object.entries(gone)) {
    const c = devices[id];
    if (!c) continue;
    if (c.changed > at) delete gone[id];
    else delete devices[id];
  }
  const firstWin: Record<string, number> = { ...a.firstWin };
  for (const [l, n] of Object.entries(b.firstWin)) firstWin[l] = Math.min(firstWin[l] ?? n, n);
  return { devices, gone, firstWin };
}

/**
 * The save's totals: the sum of its compartments (orphans included). `forms` splits the game time
 * by what the devices are; the rest of `gameMs` is from devices that did not tell.
 */
export function playTotals(p?: PlayData): {
  launches: number;
  gameMs: number;
  forms: Record<DeviceForm, number>;
  attempts: Record<string, number>;
} {
  let launches = 0;
  let gameMs = 0;
  const forms = { touch: 0, desktop: 0 };
  const attempts: Record<string, number> = {};
  for (const c of Object.values(p?.devices ?? {})) {
    launches += c.launches;
    gameMs += c.gameMs ?? 0;
    if (c.form) forms[c.form] += c.gameMs ?? 0;
    for (const [l, n] of Object.entries(c.attempts)) attempts[l] = (attempts[l] ?? 0) + n;
  }
  return { launches, gameMs, forms, attempts };
}

/**
 * The save's arcade totals: its compartments added up (orphans included), `bestMs` their largest;
 * the ARCADE_DAYS latest days of `byDay` (two devices' windows may differ), the ARCADE_MAX_PIECES
 * deadliest pieces. Undefined when no device ended a run.
 */
export function arcadeTotals(p?: PlayData): ArcadeCounts | undefined {
  let out: ArcadeCounts | undefined;
  for (const c of Object.values(p?.devices ?? {})) {
    const a = c.arcade;
    if (!a) continue;
    out ??= { runs: 0, bestMs: 0, byDay: {}, durations: [], deaths: {}, pieces: {} };
    out.runs += a.runs;
    out.bestMs = Math.max(out.bestMs, a.bestMs);
    addEach(out.byDay, a.byDay);
    a.durations.forEach((n, i) => (out!.durations[i] = (out!.durations[i] ?? 0) + n));
    addEach(out.deaths, a.deaths);
    addEach(out.pieces, a.pieces);
    if (a.deathTimes) addEach((out.deathTimes ??= {}), a.deathTimes);
  }
  if (!out) return undefined;
  // a shorter list filled with zeros (a device with fewer buckets)
  out.durations = Array.from(out.durations, (n) => n ?? 0);
  const days = Object.keys(out.byDay).sort();
  for (const d of days.slice(0, -ARCADE_DAYS)) delete out.byDay[d];
  const pieces = Object.entries(out.pieces);
  if (pieces.length > ARCADE_MAX_PIECES)
    out.pieces = Object.fromEntries(
      pieces.sort(([, x], [, y]) => y - x).slice(0, ARCADE_MAX_PIECES),
    );
  // keys sorted: the same totals give the same fingerprint whatever the devices' order (a merge)
  out.byDay = sortedKeys(out.byDay);
  out.deaths = sortedKeys(out.deaths);
  out.pieces = sortedKeys(out.pieces);
  if (out.deathTimes) out.deathTimes = sortedKeys(out.deathTimes);
  return out;
}

/** A record of counts with its keys in sorted order. */
const sortedKeys = (r: Record<string, number>): Record<string, number> =>
  Object.fromEntries(Object.entries(r).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));

/**
 * The arcade runs' durations of the devices of each form (the buckets of arcadeTotals' `durations`);
 * the rest of those is from devices that did not tell. Undefined when no device with a run told.
 */
export function arcadeDurationsForms(p?: PlayData): Record<DeviceForm, number[]> | undefined {
  const out = { touch: [] as number[], desktop: [] as number[] };
  let told = false;
  for (const c of Object.values(p?.devices ?? {})) {
    if (!c.arcade || !c.form) continue;
    told = true;
    const sum = out[c.form];
    c.arcade.durations.forEach((n, i) => (sum[i] = (sum[i] ?? 0) + n));
  }
  return told ? out : undefined;
}

/** The save's freshness: the latest compartment `changed` or `gone` date; 0 when none. */
export function playStamp(p?: PlayData): number {
  let stamp = 0;
  for (const c of Object.values(p?.devices ?? {})) stamp = Math.max(stamp, c.changed);
  for (const at of Object.values(p?.gone ?? {})) stamp = Math.max(stamp, at);
  return stamp;
}

/**
 * Whether the save holds a compartment of another device still sharing it: not marked gone, and
 * changed within ORPHAN_MS.
 */
export function hasOtherDevices(p: PlayData | undefined, device: string, now: number): boolean {
  if (!p) return false;
  return Object.entries(p.devices).some(
    ([id, c]) =>
      id !== device && !(id in p.gone && p.gone[id]! >= c.changed) && now - c.changed <= ORPHAN_MS,
  );
}

/**
 * The counters of a device split off: its own compartment only (the others belong to the shared
 * id), no gone marks, no first wins (the shared side keeps them: the lower value wins the merge).
 */
export function keepOnly(p: PlayData | undefined, device: string): PlayData | undefined {
  if (!p) return undefined;
  const own = p.devices[device];
  const copy: DeviceCounts | undefined = own && { ...own, attempts: { ...own.attempts } };
  if (copy && own?.arcade) copy.arcade = copyArcade(own.arcade);
  return {
    devices: copy ? { [device]: copy } : {},
    gone: {},
    firstWin: {},
  };
}

/** The counters with `device` gone from them: its compartment removed, the mark dated `at`. */
export function markGone(p: PlayData | undefined, device: string, at: number): PlayData {
  const devices = { ...p?.devices };
  delete devices[device];
  return { devices, gone: { ...p?.gone, [device]: at }, firstWin: { ...p?.firstWin } };
}

/** This device's compartment in the save (created when missing), dated `now` (never earlier). */
function own(d: SaveData, device: string, now: number): DeviceCounts {
  d.play ??= { devices: {}, gone: {}, firstWin: {} };
  const c = (d.play.devices[device] ??= { launches: 0, playMs: 0, attempts: {}, changed: now });
  c.changed = Math.max(c.changed, now);
  // counting again here: back in this save (a merge would bring the compartment back too)
  const gone = d.play.gone[device];
  if (gone !== undefined) {
    c.changed = Math.max(c.changed, gone + 1);
    delete d.play.gone[device];
  }
  return c;
}

/** A page load on this device, which is a `form` (undefined: not known, the last one stays). */
export function countLaunch(d: SaveData, device: string, now: number, form?: DeviceForm): void {
  const c = own(d, device, now);
  c.launches++;
  if (form) c.form = form;
}

/** Game time on this device (ms, rounded); nothing for none. */
export function countPlay(d: SaveData, device: string, ms: number, now: number): void {
  const n = Math.round(ms);
  if (n <= 0) return;
  const c = own(d, device, now);
  c.gameMs = (c.gameMs ?? 0) + n;
}

/** A run of `level` began on this device (its first move). */
export function countAttempt(d: SaveData, device: string, level: string, now: number): void {
  const c = own(d, device, now);
  c.attempts[level] = (c.attempts[level] ?? 0) + 1;
}

const DAY_MS = 24 * 3600 * 1000;
/** The UTC date of `ms`, YYYY-MM-DD. */
const dayOf = (ms: number): string => new Date(ms).toISOString().slice(0, 10);

/** How a run of the core ended (`quit`: given up): its length, its cause, where the player was. */
export function arcadeRunEnd(run: arcade.ArcadeRun, quit = false): ArcadeRunEnd {
  const x = run.player.x;
  return {
    ms: run.elapsedMs,
    cause: quit ? 'quit' : (run.cause ?? 'red'),
    phase: arcade.phaseOfColumn(x),
    piece: run.pieceAt(x),
  };
}

/**
 * An arcade run ended on this device: counted in its day (the days older than ARCADE_DAYS
 * dropped), its duration bucket, its death (cause and phase) and the piece it died on; the best
 * raised only when beaten. A run given up counts as a run with the cause 'quit', but never raises
 * the best nor counts on its piece (no death there). A run that ended on the start (the player
 * still on its open stretch: no game played) counts nowhere: no run, no duration, no death, no
 * piece.
 */
export function countArcadeRun(d: SaveData, device: string, run: ArcadeRunEnd, now: number): void {
  if (run.piece === arcade.START_PIECE) return;
  const c = own(d, device, now);
  const a = (c.arcade ??= { runs: 0, bestMs: 0, byDay: {}, durations: [], deaths: {}, pieces: {} });
  const ms = Math.max(0, Math.round(run.ms));
  a.runs++;
  if (run.cause !== 'quit') a.bestMs = Math.max(a.bestMs, ms);
  const today = dayOf(now);
  a.byDay[today] = (a.byDay[today] ?? 0) + 1;
  const oldest = dayOf(now - (ARCADE_DAYS - 1) * DAY_MS);
  for (const day of Object.keys(a.byDay)) if (day < oldest) delete a.byDay[day];
  const bucket = Math.min(Math.floor(ms / ARCADE_BUCKET_MS), ARCADE_BUCKETS - 1);
  while (a.durations.length <= bucket) a.durations.push(0);
  a.durations[bucket]!++;
  const death = `${run.cause}:${run.phase}`;
  if (DEATH_KEY.test(death)) a.deaths[death] = (a.deaths[death] ?? 0) + 1;
  const timed = `${run.cause}:${bucket}`;
  if (DEATH_TIME_KEY.test(timed)) (a.deathTimes ??= {})[timed] = (a.deathTimes[timed] ?? 0) + 1;
  if (run.cause !== 'quit' && PIECE_KEY.test(run.piece))
    a.pieces[run.piece] = (a.pieces[run.piece] ?? 0) + 1;
}

/**
 * The first win of `level`: the attempts every device of the save made on it so far (none
 * counted, none set). Set once: a later first win elsewhere keeps the lower value at the merge.
 */
export function countFirstWin(d: SaveData, level: string): void {
  if (!d.play || d.play.firstWin[level] !== undefined) return;
  const total = playTotals(d.play).attempts[level] ?? 0;
  if (total > 0) d.play.firstWin[level] = total;
}
