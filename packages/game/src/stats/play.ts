import type { SaveData } from '../save';
import { ID_SHAPE } from './identity';

// The play counters kept in the save, one compartment per device (design:
// docs/superpowers/specs/2026-12-08-stats-in-save-design.md). Pure: the stats module counts and
// persists, the cloud merge merges.

/** What one device counted in this save. Only that device changes it: it only grows. */
export interface DeviceCounts {
  launches: number;
  playMs: number;
  /** level id → attempts on this device */
  attempts: Record<string, number>;
  /** when this device last changed its compartment (ms): orders two copies of it */
  changed: number;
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

function sanitiseCounts(raw: unknown): DeviceCounts | undefined {
  if (!isObj(raw) || !isCount(raw.launches) || !isCount(raw.playMs)) return undefined;
  if (typeof raw.changed !== 'number' || !Number.isFinite(raw.changed)) return undefined;
  const attempts = counts(raw.attempts);
  if (!attempts) return undefined;
  return { launches: raw.launches, playMs: raw.playMs, attempts, changed: raw.changed };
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
  const attempts = { ...a.attempts };
  for (const [l, n] of Object.entries(b.attempts)) attempts[l] = Math.max(attempts[l] ?? 0, n);
  return {
    launches: Math.max(a.launches, b.launches),
    playMs: Math.max(a.playMs, b.playMs),
    attempts,
    changed: a.changed,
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

/** The save's totals: the sum of its compartments (orphans included). */
export function playTotals(p?: PlayData): {
  launches: number;
  playMs: number;
  attempts: Record<string, number>;
} {
  let launches = 0;
  let playMs = 0;
  const attempts: Record<string, number> = {};
  for (const c of Object.values(p?.devices ?? {})) {
    launches += c.launches;
    playMs += c.playMs;
    for (const [l, n] of Object.entries(c.attempts)) attempts[l] = (attempts[l] ?? 0) + n;
  }
  return { launches, playMs, attempts };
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
  return {
    devices: own ? { [device]: { ...own, attempts: { ...own.attempts } } } : {},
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

/** A page load on this device. */
export function countLaunch(d: SaveData, device: string, now: number): void {
  own(d, device, now).launches++;
}

/** Play time on this device (ms, rounded); nothing for none. */
export function countPlay(d: SaveData, device: string, ms: number, now: number): void {
  const n = Math.round(ms);
  if (n <= 0) return;
  own(d, device, now).playMs += n;
}

/** A run of `level` began on this device (its first move). */
export function countAttempt(d: SaveData, device: string, level: string, now: number): void {
  const c = own(d, device, now);
  c.attempts[level] = (c.attempts[level] ?? 0) + 1;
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
