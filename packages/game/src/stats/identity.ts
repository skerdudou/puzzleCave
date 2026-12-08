import type { SaveData } from '../save';

/**
 * The anonymous id the play statistics are filed under, kept in the save. It lives as long as the
 * save: an Erase draws a new one, nothing else does (no renewal on a timer).
 */
export interface StatsIdentity {
  /** the random id (22 base64url chars); null: the player opted out of the statistics */
  id: string | null;
  /** when this id was drawn (ms since 1970) */
  since: number;
  /** when the id or the opt-out last changed (ms since 1970): the cloud sync's order */
  changed: number;
  /**
   * the id of a device split off from a shared save (a Drive disconnect or the Drive save
   * deleted): its sends carry only the levels this device played itself
   */
  split?: true;
}

/** A random id of 16 bytes as 22 base64url characters (no padding). */
export function newStatsId(
  random: (n: number) => Uint8Array = (n) => crypto.getRandomValues(new Uint8Array(n)),
): string {
  const bytes = random(16);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** The id's shape: 22 base64url characters. */
export const ID_SHAPE = /^[A-Za-z0-9_-]{22}$/;

/** The identity read from a saved value, or undefined when it is malformed. */
export function sanitiseStats(raw: unknown): StatsIdentity | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined;
  const r = raw as Record<string, unknown>;
  const idOk = r.id === null || (typeof r.id === 'string' && ID_SHAPE.test(r.id));
  if (!idOk) return undefined;
  if (typeof r.since !== 'number' || !Number.isFinite(r.since)) return undefined;
  if (typeof r.changed !== 'number' || !Number.isFinite(r.changed)) return undefined;
  const s: StatsIdentity = { id: r.id as string | null, since: r.since, changed: r.changed };
  if (r.split === true) s.split = true;
  return s;
}

/**
 * The save's identity, created on first use. Its `changed` is 0: drawing it is not a decision of
 * the player, so any explicit one on another device (an opt-out, an opt-in, an erase) wins the
 * cloud merge over it.
 */
export function ensureStats(data: SaveData, now: number): StatsIdentity {
  data.stats ??= { id: newStatsId(), since: now, changed: 0 };
  return data.stats;
}

/** Opts out: the id is dropped; returns the old one (to have the Worker forget it). */
export function optOut(data: SaveData, now: number): string | null {
  const s = ensureStats(data, now);
  const old = s.id;
  if (old !== null) {
    s.id = null;
    s.changed = now;
  }
  return old;
}

/** Opts back in, under a new id. */
export function optIn(data: SaveData, now: number): void {
  data.stats = { id: newStatsId(), since: now, changed: now };
}

/** An Erase draws a new id, unless the player opted out. */
export function renewOnErase(data: SaveData, now: number): void {
  if (data.stats?.id === null) return;
  optIn(data, now);
}

/**
 * This device leaves a shared save (a Drive disconnect): a new id of its own, marked split and
 * temporary (`changed: -1` loses any merge, so a reconnect takes the shared id back). An opt-out
 * stays one.
 */
export function splitStats(data: SaveData, now: number): void {
  if (data.stats?.id === null) return;
  data.stats = { id: newStatsId(), since: now, changed: -1, split: true };
}

/**
 * Of two identities the one changed last; an opt-out wins like any change. On an equal `changed`
 * (two ids drawn at boot, at 0) every device must pick the same one, whatever side it holds, or
 * each sync would write its own back: an opt-out wins, else the smaller id.
 */
export function mergeStats(a?: StatsIdentity, b?: StatsIdentity): StatsIdentity | undefined {
  if (!a) return b;
  if (!b) return a;
  if (a.changed !== b.changed) return b.changed > a.changed ? b : a;
  if (a.id === null || b.id === null) return a.id === null ? a : b;
  return b.id < a.id ? b : a;
}
