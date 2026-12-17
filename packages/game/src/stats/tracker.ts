import type { LevelRecord } from '@puzzlecave/core';
import type { KV, SaveData } from '../save';
import {
  MAX_ATTEMPTS,
  MAX_LAUNCHES,
  MAX_PLAY_MS,
  type ArcadeTotals,
  type LevelTotals,
  type StatsSettings,
  type Totals,
} from './api';
import { ID_SHAPE, newStatsId } from './identity';
import { arcadeDurationsForms, arcadeTotals, playStamp, playTotals, type DeviceForm } from './play';

/** Where this device's id and what the Worker acknowledged are kept (per device, never synced). */
export const STATS_KEYS = {
  release: 'puzzlecave.stats.v1',
  preview: 'puzzlecave.preview.stats.v1',
};

/** A game left without a key, a tap or a mouse move this long stops counting until the next one. */
export const IDLE_MS = 2 * 60 * 1000;

/** What the Worker last acknowledged for an id: the next send carries only what changed since. */
interface Acked {
  id: string;
  stamp: number;
  launches: number;
  gameMs: number;
  /** level id → fingerprint of the values sent */
  levels: Record<string, string>;
  /** fingerprint of the game time per device form sent (absent: none acknowledged yet) */
  forms?: string;
  /** fingerprint of the settings and platform sent (absent: none acknowledged yet) */
  setup?: string;
  /** fingerprint of the arcade totals sent (absent: none acknowledged yet) */
  arcade?: string;
}

/** What a send says about this device beside the save (settingsOf). */
export interface SendEnv {
  /** the language the UI uses (the setting, else the detected one) */
  lang: string;
  /** this device is connected to the Drive save */
  cloud: boolean;
  /** the build's platform (VITE_PLATFORM, 'web' by default) */
  platform: string;
  /** what this device is (absent: not known) */
  form?: DeviceForm;
}

interface State {
  /** this device's random id (22 base64url chars): its compartment's key in the save's counters */
  device: string;
  acked: Acked | null;
  /** an id whose rows the Worker has still to delete (the player opted out, the id changed) */
  forget: string | null;
}

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const isCount = (v: unknown): v is number =>
  typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;

function parseAcked(raw: unknown): Acked | null {
  if (!isObj(raw) || typeof raw.id !== 'string' || !ID_SHAPE.test(raw.id)) return null;
  if (!isCount(raw.stamp) || !isCount(raw.launches)) return null;
  if (!isObj(raw.levels)) return null;
  const levels: Record<string, string> = {};
  for (const [l, f] of Object.entries(raw.levels)) {
    if (typeof f !== 'string') return null;
    levels[l] = f;
  }
  const acked: Acked = {
    id: raw.id,
    stamp: raw.stamp,
    launches: raw.launches,
    // absent from an acknowledgement of v1.1.4: none sent yet
    gameMs: isCount(raw.gameMs) ? raw.gameMs : 0,
    levels,
  };
  if (typeof raw.forms === 'string') acked.forms = raw.forms;
  if (typeof raw.setup === 'string') acked.setup = raw.setup;
  if (typeof raw.arcade === 'string') acked.arcade = raw.arcade;
  return acked;
}

/**
 * The state read from its stored text, or null for none or a malformed one. A state of v1.1.2
 * (numbered delta batches) keeps its device id and its forget slot; the rest is dropped (the
 * counts it held were sent or are lost: the next send carries the save's totals).
 */
function parseState(raw: string | null): State | null {
  if (raw === null) return null;
  try {
    const s = JSON.parse(raw) as unknown;
    if (!isObj(s) || typeof s.device !== 'string' || !ID_SHAPE.test(s.device)) return null;
    return {
      device: s.device,
      acked: parseAcked(s.acked),
      forget: typeof s.forget === 'string' ? s.forget : null,
    };
  } catch {
    return null;
  }
}

/** A short fingerprint of values as sent (FNV-1a, 32 bits). */
function fingerprint(v: unknown): string {
  const text = JSON.stringify(v);
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

/**
 * The device's settings worth counting, as the save and `env` have them. The ranking is the
 * save's choice only ('none' before the player answered), never the initials.
 */
export function settingsOf(data: SaveData, env: SendEnv): StatsSettings {
  const s = data.settings;
  return {
    ...(env.form ? { form: env.form } : {}),
    lang: env.lang,
    repeatRate: s.repeatRate,
    cloud: env.cloud,
    ranking: data.ranking?.choice ?? 'none',
    music: s.sound,
    musicVolume: s.musicVolume,
    sfx: s.sfx,
    sfxVolume: s.sfxVolume,
    vibration: s.vibration,
    touchControl: s.touchControl,
    dragMode: s.dragMode,
    dragStep: s.dragStep,
    torchlight: s.torchlight,
    dust: s.dust,
    vignette: s.vignette,
    smoothing: s.smoothing,
  };
}

/** The fingerprint of what totals say about the device, undefined when they say nothing. */
const setupOf = (t: Totals): string | undefined =>
  t.settings === undefined && t.platform === undefined
    ? undefined
    : fingerprint({ settings: t.settings, platform: t.platform });

/** A level's progress as the save has it, with its total attempts and its first win. */
function levelTotals(
  level: string,
  rec: LevelRecord | undefined,
  attempts: number,
  firstWin: number | undefined,
): LevelTotals {
  const l: LevelTotals = {
    level,
    completed: rec?.completed === true,
    medals: {},
    attempts: Math.min(attempts, MAX_ATTEMPTS),
  };
  if (rec) {
    if (rec.bestMoves !== undefined) l.bestMoves = rec.bestMoves;
    if (rec.bestTimeMs !== undefined) l.bestTimeMs = rec.bestTimeMs;
    if (rec.bestTimeForm !== undefined) l.timeForm = rec.bestTimeForm;
    if (rec.masterBestMoves !== undefined) l.masterBestMoves = rec.masterBestMoves;
    if (rec.masterBestTimeMs !== undefined) l.masterBestTimeMs = rec.masterBestTimeMs;
    if (rec.medals.moves !== undefined) l.medals.moves = rec.medals.moves;
    if (rec.medals.time !== undefined) l.medals.time = rec.medals.time;
    if (rec.medals.master !== undefined) l.medals.master = rec.medals.master;
  }
  // the Worker wants a first win on a completed level (a save replaced since the win, by an
  // import, may no longer have it)
  if (firstWin !== undefined && firstWin >= 1 && l.completed)
    l.firstWin = Math.min(firstWin, MAX_ATTEMPTS);
  return l;
}

/**
 * This device's id, what the records Worker acknowledged, the id it has still to forget, and the
 * open stretch of game time, kept in a KV (every change written at once). The counters
 * themselves are in the save (src/stats/play.ts). Pure state: no timers, no fetch
 * (src/stats/index.ts sends). Design: docs/superpowers/specs/2026-12-08-stats-in-save-design.md.
 */
export class StatsTracker {
  private state: State;
  /** when the open stretch of game time began (not stored: a reload starts a new stretch) */
  private since: number | null = null;
  /** the player's last sign in the open stretch: it counts up to IDLE_MS after it */
  private lastInput = 0;
  /** counted in the open stretch before an idle time that cut it, not taken yet */
  private banked = 0;
  /** the totals the Worker refused (as sent): not sent again until something changes */
  private refusedBody: string | null = null;

  constructor(
    private readonly kv: KV | null,
    private readonly key: string,
  ) {
    let raw: string | null = null;
    try {
      raw = kv?.getItem(key) ?? null;
    } catch {
      // storage blocked: this page only
    }
    const read = parseState(raw);
    this.state = read ?? { device: newStatsId(), acked: null, forget: null };
    // a device id drawn now is kept at once: the save's compartment is filed under it
    if (!read) this.write();
  }

  private write(): void {
    try {
      this.kv?.setItem(this.key, JSON.stringify(this.state));
    } catch {
      // storage full or blocked: kept in memory for this page
    }
  }

  /** This device's id. */
  get device(): string {
    return this.state.device;
  }

  /** A game is on the screen: a stretch of game time begins (a stretch already open goes on). */
  open(now: number): void {
    if (this.since !== null) return;
    this.since = now;
    this.lastInput = now;
  }

  /** The player did something: the stretch goes on, the idle time before it left out. */
  input(now: number): void {
    if (this.since === null) return;
    if (now - this.lastInput > IDLE_MS) {
      this.banked += this.elapsed(now);
      this.since = now;
    }
    this.lastInput = now;
  }

  /** The time since `since` (ms), up to IDLE_MS after the last input. */
  private elapsed(now: number): number {
    if (this.since === null) return 0;
    return Math.max(0, Math.min(now, this.lastInput + IDLE_MS) - this.since);
  }

  /** No game on the screen any more: the stretch ends. Returns its time to count (ms). */
  close(now: number): number {
    const ms = this.take(now);
    this.since = null;
    return ms;
  }

  /** The time of the open stretch so far (0 when none); the stretch goes on from now. */
  take(now: number): number {
    const ms = this.banked + this.elapsed(now);
    this.banked = 0;
    if (this.since !== null) this.since = now;
    return Math.round(ms);
  }

  /** The stretch is dropped, not counted (the player opted out). */
  stopStretch(): void {
    this.since = null;
    this.banked = 0;
  }

  /**
   * The totals to send for the save's id, or null when there is nothing new (or the player opted
   * out). An id the Worker has not acknowledged gets every level; else only the levels whose
   * values changed since, with the totals. Null too while nothing was played (no level, no arcade
   * run): opening the page makes nobody a player. A split id (a device that left a shared save) only
   * ever sends the levels with attempts in the save's compartments: its inherited progress is
   * counted under the shared id. With `env`, every send carries the device's settings and the
   * platform (settingsOf): a change of them alone is something new to send.
   */
  next(data: SaveData, version: string, env?: SendEnv): Totals | null {
    const id = data.stats?.id ?? null;
    if (id === null) return null;
    const totals = playTotals(data.play);
    const firstWin = data.play?.firstWin ?? {};
    const played = Object.keys(totals.attempts).filter((l) => totals.attempts[l]! > 0);
    const ids = new Set(data.stats?.split ? played : [...Object.keys(data.levels), ...played]);
    const arcade: ArcadeTotals | undefined = arcadeTotals(data.play);
    const durationsForms = arcadeDurationsForms(data.play);
    if (arcade && durationsForms) arcade.durationsForms = durationsForms;
    if (ids.size === 0 && !arcade) return null;
    const acked = this.state.acked?.id === id ? this.state.acked : null;
    const gameMs = Math.min(totals.gameMs, MAX_PLAY_MS);
    // within the capped game time: the Worker refuses more
    const touch = Math.min(totals.forms.touch, gameMs);
    const desktop = Math.min(totals.forms.desktop, gameMs - touch);
    const body: Totals = {
      id,
      version,
      stamp: playStamp(data.play),
      launches: Math.min(totals.launches, MAX_LAUNCHES),
      gameMs,
      forms: { touch, desktop },
      levels: [...ids]
        .sort()
        .map((l) => levelTotals(l, data.levels[l], totals.attempts[l] ?? 0, firstWin[l]))
        .filter((l) => !acked || acked.levels[l.level] !== fingerprint(l)),
    };
    if (env) {
      body.settings = settingsOf(data, env);
      body.platform = env.platform;
    }
    // the arcade runs, unless the Worker holds them as they are (absent: the stored ones stay)
    if (arcade && (!acked || acked.arcade !== fingerprint(arcade))) body.arcade = arcade;
    if (
      acked &&
      body.levels.length === 0 &&
      body.arcade === undefined &&
      body.stamp === acked.stamp &&
      body.launches === acked.launches &&
      body.gameMs === acked.gameMs &&
      fingerprint(body.forms) === acked.forms &&
      setupOf(body) === acked.setup
    )
      return null;
    if (JSON.stringify(body) === this.refusedBody) return null;
    return body;
  }

  /** The Worker acknowledged these totals. */
  acknowledged(t: Totals): void {
    const previous = this.state.acked?.id === t.id ? this.state.acked : null;
    const levels = previous ? { ...previous.levels } : {};
    for (const l of t.levels) levels[l.level] = fingerprint(l);
    this.state.acked = {
      id: t.id,
      stamp: t.stamp,
      launches: t.launches,
      gameMs: t.gameMs,
      levels,
    };
    if (t.forms) this.state.acked.forms = fingerprint(t.forms);
    const setup = setupOf(t);
    if (setup !== undefined) this.state.acked.setup = setup;
    // arcade totals not sent: those acknowledged before still stand
    const arcade = t.arcade ? fingerprint(t.arcade) : previous?.arcade;
    if (arcade !== undefined) this.state.acked.arcade = arcade;
    this.refusedBody = null;
    this.write();
  }

  /** The Worker refused these totals for their content: not sent again until they change. */
  refused(t: Totals): void {
    this.refusedBody = JSON.stringify(t);
  }

  /** The id the Worker acknowledged totals for (it may hold rows for it), or null. */
  get heldId(): string | null {
    return this.state.acked?.id ?? null;
  }

  /**
   * The save's id is no longer the acknowledged one (an opt-out, a merge, an erase): forgets the
   * acknowledgement and returns its id, for the Worker to delete its rows.
   */
  abandon(): string | null {
    const held = this.heldId;
    this.state.acked = null;
    this.refusedBody = null;
    this.write();
    return held;
  }

  /** An id whose rows the Worker has still to delete, or null. */
  get forgetSlot(): string | null {
    return this.state.forget;
  }

  setForget(id: string | null): void {
    this.state.forget = id;
    this.write();
  }
}
