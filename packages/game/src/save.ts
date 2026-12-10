import {
  bestMasterMedal,
  bestMedal,
  isTrigramAllowed,
  medalFor,
  type LevelRecord,
  type MasterMedal,
  type Medal,
  type Mode,
  type Thresholds,
  type Tier,
} from '@puzzlecave/core';
import { isLang, type Lang } from './i18n';
import {
  DRAG_STEP_DEFAULT,
  OLD_DRAG_STEP_DEFAULT,
  isDragMode,
  nearestDragStep,
  type DragMode,
} from './input/drag';
import { isTouchControl, type TouchControl } from './input/tapZones';
import { sanitiseRanking, type RankingIdentity } from './records/identity';
import { sanitiseStats, type StatsIdentity } from './stats/identity';
import { sanitisePlay, type PlayData } from './stats/play';
import { cleanVolume } from './volume';

export interface Settings {
  /** the music (the name is older than the sound effects) */
  sound: boolean;
  /** the music's volume when on, % (10–100, by tens) */
  musicVolume: number;
  /** sound effects */
  sfx: boolean;
  /** the sound effects' volume when on, % (10–100, by tens) */
  sfxVolume: number;
  lang: Lang | null;
  /** continuous drag: a move per board cell on the screen (dynamic), or per `dragStep` (fixed) */
  dragMode: DragMode;
  /** continuous drag, fixed mode: CSS pixels per move (one of DRAG_STEPS) */
  dragStep: number;
  /**
   * The default dragStep when this save was written: a dragStep still equal to it follows the
   * default when it changes (a value the player chose stays).
   */
  dragStepDefault: number;
  vibration: boolean;
  repeatRate: number;
  /** touch control: continuous drag (default) or tap zones; the d-pad works with both */
  touchControl: TouchControl;
  /** cave ambience: the torch's light around the player */
  torchlight: boolean;
  /** cave ambience: drifting dust motes */
  dust: boolean;
  /** cave ambience: the screen's edges darkened */
  vignette: boolean;
  /** the board's art smoothed (xBR), or drawn as it is */
  smoothing: boolean;
  /** a barrel pushed into the water stays there, its lid above the surface; off: the cell drawn as floor */
  floatingBlocks: boolean;
}
/** A level's saved replay: the moves as letters (UDLR, no newline) and the mode they were played in. */
export interface SavedReplay {
  mode: Mode;
  moves: string;
  /** when it was saved (ms since 1970, this device's clock; 0: unknown): the cloud sync's order */
  savedAt: number;
}
export interface SaveData {
  version: 5;
  settings: Settings;
  levels: Record<string, LevelRecord>;
  /** the achievements earned: id → when (ms since 1970) */
  achievements: Record<string, number>;
  /** the replays kept: level id → replay (one per level) */
  replays: Record<string, SavedReplay>;
  /**
   * the replays deleted: level id → when (ms since 1970). The cloud sync carries a deletion to the
   * other devices instead of bringing the replay back from them; saving a replay removes its entry.
   */
  replayDeletions: Record<string, number>;
  /**
   * when the progress was last replaced wholesale by an Erase or an Import while connected to the
   * cloud (ms since 1970; 0: never): the other devices take such a save as it is, not merged
   */
  resetAt: number;
  /** the player's initials for the records they send (`ABC` or `J.P`, not blocked) */
  trigram?: string;
  /**
   * the player's accepted ranking entries (level, and the entry's date as the Worker stored it),
   * highlighted on the ranking screen; the newest SENT_MAX are kept
   */
  sent?: SentEntry[];
  /** the anonymous id of the play statistics (src/stats); absent until first needed */
  stats?: StatsIdentity;
  /** how the player takes part in the rankings, and their ranking id (src/records/identity) */
  ranking?: RankingIdentity;
  /** the play counters, one compartment per device (src/stats/play.ts); absent until counted */
  play?: PlayData;
  /** the player's best arcade run: ms survived, and when it was played (ms since 1970) */
  arcade?: { best: number; at: number };
  /** when the welcome screen was completed (ms since 1970); absent: it is shown */
  welcomed?: number;
}
export interface SentEntry {
  level: string;
  at: number;
}
/** How many sent entries the save keeps (the newest). */
export const SENT_MAX = 200;
export interface KV {
  getItem(k: string): string | null;
  setItem(k: string, v: string): void;
}

export const SAVE_KEY = 'puzzlecave.save.v1';
export const CORRUPT_KEY = 'puzzlecave.save.corrupt';
/**
 * Where a save lives in the storage, where an unreadable one is copied, where the cloud sync keeps
 * its connection (src/cloud), and the name of the save's file on the player's Google Drive.
 */
export interface SaveKeys {
  save: string;
  corrupt: string;
  cloud: string;
  driveFile: string;
}
export const RELEASE_KEYS: SaveKeys = {
  save: SAVE_KEY,
  corrupt: CORRUPT_KEY,
  cloud: 'puzzlecave.cloud.v1',
  driveFile: 'puzzlecave.save.json',
};
/**
 * The keys of the preview of `main` (src/preview.ts, which chooses): the preview shares the
 * release's origin, so keys of its own keep it off the player's real progress (on the Drive too).
 */
export const PREVIEW_KEYS: SaveKeys = {
  save: 'puzzlecave.preview.save.v1',
  corrupt: 'puzzlecave.preview.save.corrupt',
  cloud: 'puzzlecave.preview.cloud.v1',
  driveFile: 'puzzlecave.preview.save.json',
};
/** The save format written by this version of the game. */
export const SAVE_VERSION = 5;

/** What the migrations may need to know about the game's levels. */
export interface SaveContext {
  /** a level's thresholds when it has master mode; undefined otherwise (or an unknown level) */
  masterThresholds(levelId: string): Thresholds | undefined;
  /** a level's time medal thresholds (seconds); undefined without time medals (or unknown) */
  timeTier?(levelId: string): Tier | undefined;
}
/** No level known: a migration derives nothing from the thresholds. */
export const NO_LEVELS: SaveContext = { masterThresholds: () => undefined };

/**
 * Turns a save of version `n` (the key) into one of version `n + 1`. A new format adds its step
 * here and raises SAVE_VERSION (and SaveData's `version`): older saves are carried over, never
 * reset. A field added with a default needs no step: the sanitising fills it in.
 */
export type Migration = (
  save: Record<string, unknown>,
  ctx: SaveContext,
) => Record<string, unknown>;
export const MIGRATIONS: Readonly<Record<number, Migration>> = {
  1: masterMedals,
  2: datedReplays,
  // version 3 → 4 changes nothing: it marks the saves that may hold `ranking` and `welcomed`
  // (v1.1.2), so that a v1.1.1 game syncing through Drive finds a newer save and asks for its
  // update (cloudSync's 'updateNeeded') instead of writing the save back without those fields
  3: (save) => save,
  // version 4 → 5 changes nothing either: it marks the saves that may hold `play` (v1.1.3), so
  // that a v1.1.2 game gets 'updateNeeded' instead of writing the save back without the counters
  4: (save) => save,
};

/**
 * Version 2 → 3, for the cloud sync: the replays kept get a date (now: their real one is unknown,
 * and a later sync orders them by it), no deletion is known yet, the save was never reset.
 */
function datedReplays(save: Record<string, unknown>): Record<string, unknown> {
  const now = Date.now();
  const replays: Record<string, unknown> = {};
  if (isRecord(save.replays))
    for (const [id, r] of Object.entries(save.replays))
      replays[id] = isRecord(r) ? { ...r, savedAt: now } : r;
  return { ...save, replays, replayDeletions: {}, resetAt: 0 };
}

/**
 * Version 1 → 2: master mode's single platinum medal (`medals.platinum: true`) became two,
 * master and grand master (`medals.master`). A platinum is a grand master; a level's best master
 * run (`masterBestMoves`) also earns the medal it qualifies for under the level's current limits
 * (a master run within gold, short of platinum, earns master). That run's time is unknown
 * (`masterBestTimeMs` is a separate minimum, maybe of another run): on a level with time medals it
 * earns master at most, as grand master then also needed the silver time. (The rules of that
 * version, kept here: master mode's medals now both need the gold time, which the migration
 * cannot check.)
 */
function migratedMasterMedal(th: Thresholds, moves: number): MasterMedal | undefined {
  if (!th.time && th.grandMasterMoves !== undefined && moves <= th.grandMasterMoves)
    return 'grandMaster';
  if (th.masterMoves !== undefined && moves <= th.masterMoves) return 'master';
  return undefined;
}

function masterMedals(save: Record<string, unknown>, ctx: SaveContext): Record<string, unknown> {
  if (!isRecord(save.levels)) return save;
  const levels: Record<string, unknown> = {};
  for (const [id, raw] of Object.entries(save.levels)) {
    if (!isRecord(raw) || !isRecord(raw.medals)) {
      levels[id] = raw;
      continue;
    }
    const { platinum, ...medals } = raw.medals;
    const th = ctx.masterThresholds(id);
    const derived =
      th && isCount(raw.masterBestMoves) ? migratedMasterMedal(th, raw.masterBestMoves) : undefined;
    const master = bestMasterMedal(platinum === true ? 'grandMaster' : undefined, derived);
    if (master) medals.master = master;
    levels[id] = { ...raw, medals };
  }
  return { ...save, levels };
}

/** A parsed save brought to version `target`; throws on an unknown (or newer) version. */
export function migrate(
  save: Record<string, unknown>,
  migrations: Readonly<Record<number, Migration>> = MIGRATIONS,
  target: number = SAVE_VERSION,
  ctx: SaveContext = NO_LEVELS,
): Record<string, unknown> {
  let s = save;
  for (;;) {
    const v = s.version;
    if (typeof v !== 'number' || !Number.isInteger(v) || v < 1 || v > target)
      throw new Error('version');
    if (v === target) return s;
    const step = migrations[v];
    if (!step) throw new Error(`no migration from version ${v}`);
    s = { ...step(s, ctx), version: v + 1 };
  }
}

/**
 * The time medals a save's best times are worth under the levels' current thresholds: when a
 * level's times are loosened (a new version of the game), a best time already played earns the
 * better medal at once. Never a lesser one than the save holds.
 */
export function refreshTimeMedals(
  levels: Record<string, LevelRecord>,
  ctx: SaveContext,
): Record<string, LevelRecord> {
  const out: Record<string, LevelRecord> = {};
  for (const [id, rec] of Object.entries(levels)) {
    const tier = ctx.timeTier?.(id);
    const now =
      tier && rec.bestTimeMs !== undefined ? medalFor(tier, rec.bestTimeMs / 1000) : undefined;
    const time = bestMedal(rec.medals.time, now);
    out[id] = time === rec.medals.time ? rec : { ...rec, medals: { ...rec.medals, time } };
  }
  return out;
}

/** A save read from its JSON text (stored, or a file the player imports); throws if unusable. */
export function parseSave(raw: string, ctx: SaveContext = NO_LEVELS): SaveData {
  const parsed: unknown = JSON.parse(raw);
  if (!isRecord(parsed)) throw new Error('format');
  const obj = migrate(parsed, MIGRATIONS, SAVE_VERSION, ctx);
  if (!isRecord(obj.levels)) throw new Error('format');
  const save: SaveData = {
    version: 5,
    settings: sanitiseSettings(obj.settings),
    levels: refreshTimeMedals(sanitiseLevels(obj.levels), ctx),
    achievements: sanitiseDates(obj.achievements),
    replays: sanitiseReplays(obj.replays),
    replayDeletions: sanitiseDates(obj.replayDeletions),
    resetAt: typeof obj.resetAt === 'number' && Number.isFinite(obj.resetAt) ? obj.resetAt : 0,
  };
  // not initials, or blocked ones: dropped (asked again at the next record)
  if (typeof obj.trigram === 'string' && isTrigramAllowed(obj.trigram)) save.trigram = obj.trigram;
  const sent = sanitiseSent(obj.sent);
  if (sent.length > 0) save.sent = sent;
  const stats = sanitiseStats(obj.stats);
  if (stats) save.stats = stats;
  const ranking = sanitiseRanking(obj.ranking);
  if (ranking) save.ranking = ranking;
  const play = sanitisePlay(obj.play);
  if (play) save.play = play;
  const arcade = sanitiseArcade(obj.arcade);
  if (arcade) save.arcade = arcade;
  if (typeof obj.welcomed === 'number' && Number.isFinite(obj.welcomed) && obj.welcomed >= 0)
    save.welcomed = obj.welcomed;
  return save;
}

/** The well-formed sent entries, the newest SENT_MAX of them (oldest first, as saved). */
export function sanitiseSent(raw: unknown): SentEntry[] {
  if (!Array.isArray(raw)) return [];
  const ok = raw.filter(
    (e): e is SentEntry =>
      isRecord(e) &&
      typeof e.level === 'string' &&
      typeof e.at === 'number' &&
      Number.isFinite(e.at),
  );
  const keep = ok
    .map((e, i) => ({ e, i }))
    .sort((a, b) => b.e.at - a.e.at || b.i - a.i)
    .slice(0, SENT_MAX)
    .sort((a, b) => a.i - b.i);
  return keep.map(({ e }) => ({ level: e.level, at: e.at }));
}

/** First line of an exported file; the encoded save follows on the next one. */
export const EXPORT_HEADER = 'puzzlecave-save-1';

/**
 * The save as a file for the player to keep (Options › Export), and as the browser's storage holds
 * it: not readable as it is, and with a hash that importSave checks. It stops a quick edit by hand
 * (of the file, or of the storage from the browser's console), nothing more: the key is in the
 * game's code.
 */
export function exportSave(d: SaveData): string {
  return encodeSave(JSON.stringify(d));
}

/**
 * The save as its file on the player's Google Drive (src/cloud): the export format without the
 * settings, which stay on each device.
 */
export function exportCloud(d: SaveData): string {
  const { settings: _settings, ...rest } = d;
  return encodeSave(JSON.stringify(rest));
}

/** A save's JSON text in the export format (exportSave; the tests encode older saves with it). */
export function encodeSave(text: string): string {
  const json = new TextEncoder().encode(text);
  const bytes = new Uint8Array(4 + json.length);
  new DataView(bytes.buffer).setUint32(0, fnv1a(json));
  bytes.set(json, 4);
  scramble(bytes);
  return `${EXPORT_HEADER}\n${toBase64(bytes)}\n`;
}

/** The JSON text of the export format (encodeSave undone), not parsed; throws if unusable or changed. */
export function decodeSave(text: string): string {
  const [head, body, ...rest] = text.trim().split(/\r?\n/);
  if (head !== EXPORT_HEADER || body === undefined || rest.length > 0) throw new Error('format');
  const bytes = fromBase64(body);
  if (bytes.length < 4) throw new Error('format');
  scramble(bytes);
  const json = bytes.subarray(4);
  if (new DataView(bytes.buffer).getUint32(0) !== fnv1a(json)) throw new Error('hash');
  return new TextDecoder('utf-8', { fatal: true }).decode(json);
}

/** A file from Export read back (Options › Import); throws if unusable or changed. */
export function importSave(text: string, ctx: SaveContext = NO_LEVELS): SaveData {
  return parseSave(decodeSave(text), ctx);
}

/** 32-bit FNV-1a of the bytes, salted so that a plain FNV-1a does not match. */
function fnv1a(bytes: Uint8Array): number {
  let h = 0x811c9dc5 ^ 0x5ca1ab1e;
  for (const b of bytes) h = Math.imul(h ^ b, 0x01000193);
  return h >>> 0;
}

/** XORs the bytes with a fixed xorshift32 stream, in place: applied twice, it gives them back. */
function scramble(bytes: Uint8Array): void {
  let x = 0x9e3779b9;
  for (let i = 0; i < bytes.length; i++) {
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    bytes[i]! ^= x & 0xff;
  }
}

function toBase64(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}

/** Throws on text that is not base64 (atob does). */
function fromBase64(text: string): Uint8Array {
  return Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
}

export function defaultSave(): SaveData {
  return {
    version: 5,
    settings: {
      sound: true,
      sfx: true,
      musicVolume: 100,
      sfxVolume: 100,
      lang: null,
      dragMode: 'dynamic',
      dragStep: DRAG_STEP_DEFAULT,
      dragStepDefault: DRAG_STEP_DEFAULT,
      repeatRate: 10,
      vibration: true,
      touchControl: 'drag',
      torchlight: true,
      dust: true,
      vignette: true,
      smoothing: true,
      floatingBlocks: true,
    },
    levels: {},
    achievements: {},
    replays: {},
    replayDeletions: {},
    resetAt: 0,
  };
}

export function browserStorage(): KV | null {
  try {
    const s = globalThis.localStorage;
    s.setItem('__pc_test', '1');
    s.removeItem('__pc_test');
    return s;
  } catch {
    return null;
  }
}

function clampNumber(v: unknown, lo: number, hi: number, fallback: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : fallback;
}

function sanitiseSettings(raw: unknown): Settings {
  const d = defaultSave().settings;
  const s: Record<string, unknown> =
    typeof raw === 'object' && raw !== null && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : {};
  const lang = isLang(s.lang) || s.lang === null ? s.lang : d.lang;
  const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
  // the default the save was written with (saves from before the field: the old one)
  const savedDefault = isNum(s.dragStepDefault) ? s.dragStepDefault : OLD_DRAG_STEP_DEFAULT;
  const chosenStep = isNum(s.dragStep) && s.dragStep !== savedDefault;
  return {
    sound: typeof s.sound === 'boolean' ? s.sound : d.sound,
    sfx: typeof s.sfx === 'boolean' ? s.sfx : d.sfx,
    musicVolume: cleanVolume(s.musicVolume),
    sfxVolume: cleanVolume(s.sfxVolume),
    lang,
    // older saves had a swipe threshold instead: they get the default distance; a distance
    // left at the default of its time follows the current default
    dragStep: chosenStep ? nearestDragStep(s.dragStep as number) : d.dragStep,
    // saves from before the mode: a distance the player chose stays (fixed), else dynamic
    dragMode: isDragMode(s.dragMode) ? s.dragMode : chosenStep ? 'fixed' : d.dragMode,
    dragStepDefault: d.dragStepDefault,
    repeatRate: clampNumber(s.repeatRate, 4, 20, d.repeatRate),
    vibration: typeof s.vibration === 'boolean' ? s.vibration : d.vibration,
    touchControl: touchControlOf(s),
    torchlight: typeof s.torchlight === 'boolean' ? s.torchlight : d.torchlight,
    dust: typeof s.dust === 'boolean' ? s.dust : d.dust,
    vignette: typeof s.vignette === 'boolean' ? s.vignette : d.vignette,
    smoothing: typeof s.smoothing === 'boolean' ? s.smoothing : d.smoothing,
    floatingBlocks: typeof s.floatingBlocks === 'boolean' ? s.floatingBlocks : d.floatingBlocks,
  };
}

/**
 * The touch control of a save. Older saves had optional tap zones next to the drag (`tapZones`:
 * 'off', or centred on the screen or on the player): any zones on → tap zones; else the drag.
 */
function touchControlOf(s: Record<string, unknown>): TouchControl {
  if (isTouchControl(s.touchControl)) return s.touchControl;
  return s.tapZones === 'screen' || s.tapZones === 'player' ? 'tap' : 'drag';
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const isMedal = (v: unknown): v is Medal => v === 'gold' || v === 'silver' || v === 'bronze';
const isMasterMedal = (v: unknown): v is MasterMedal => v === 'master' || v === 'grandMaster';
const isCount = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0;

/** The arcade best (both whole, not negative); a malformed one is dropped. */
function sanitiseArcade(raw: unknown): SaveData['arcade'] {
  if (!isRecord(raw)) return undefined;
  const whole = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 0;
  const { best, at } = raw;
  return whole(best) && whole(at) ? { best, at } : undefined;
}

function sanitiseRecord(raw: unknown): LevelRecord | null {
  if (!isRecord(raw)) return null;
  const m = isRecord(raw.medals) ? raw.medals : {};
  const medals: LevelRecord['medals'] = {};
  if (isMedal(m.moves)) medals.moves = m.moves;
  if (isMedal(m.time)) medals.time = m.time;
  if (isMasterMedal(m.master)) medals.master = m.master;
  const rec: LevelRecord = { completed: raw.completed === true, medals };
  if (isCount(raw.bestMoves)) rec.bestMoves = raw.bestMoves;
  if (isCount(raw.bestTimeMs)) rec.bestTimeMs = raw.bestTimeMs;
  if (isCount(raw.masterBestMoves)) rec.masterBestMoves = raw.masterBestMoves;
  if (isCount(raw.masterBestTimeMs)) rec.masterBestTimeMs = raw.masterBestTimeMs;
  return rec;
}

function sanitiseLevels(raw: Record<string, unknown>): Record<string, LevelRecord> {
  const out: Record<string, LevelRecord> = {};
  for (const [id, r] of Object.entries(raw)) {
    const rec = sanitiseRecord(r);
    if (rec) out[id] = rec;
  }
  return out;
}

/**
 * An id → date map (the achievements earned, the replays deleted; saves from before them: none);
 * an id the game does not know stays, a date that is not a count is dropped.
 */
function sanitiseDates(raw: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  if (!isRecord(raw)) return out;
  for (const [id, when] of Object.entries(raw)) if (isCount(when)) out[id] = when;
  return out;
}

/** The replays kept (saves from before them: none); an entry that is not readable is dropped. */
function sanitiseReplays(raw: unknown): Record<string, SavedReplay> {
  const out: Record<string, SavedReplay> = {};
  if (!isRecord(raw)) return out;
  for (const [id, r] of Object.entries(raw)) {
    if (!isRecord(r)) continue;
    const { mode, moves, savedAt } = r;
    if (
      (mode === 'normal' || mode === 'master') &&
      typeof moves === 'string' &&
      /^[UDLR]+$/.test(moves)
    )
      out[id] = { mode, moves, savedAt: isCount(savedAt) ? savedAt : 0 };
  }
  return out;
}

export class SaveStore {
  private readonly storage: KV | null;
  private readonly ctx: SaveContext;
  private readonly keys: SaveKeys;
  constructor(storage: KV | null, ctx: SaveContext = NO_LEVELS, keys = RELEASE_KEYS) {
    this.storage = storage;
    this.ctx = ctx;
    this.keys = keys;
  }

  load(): SaveData {
    if (!this.storage) return defaultSave();
    let raw: string | null = null;
    try {
      raw = this.storage.getItem(this.keys.save);
      if (raw === null) return defaultSave();
      // the export format only: a save stored as JSON (before 2026-11) is set aside like any
      // unreadable one
      return importSave(raw, this.ctx);
    } catch {
      try {
        if (raw !== null) this.storage.setItem(this.keys.corrupt, raw);
      } catch {
        /* storage unusable: no copy */
      }
      return defaultSave();
    }
  }

  save(d: SaveData): boolean {
    if (!this.storage) return false;
    try {
      this.storage.setItem(this.keys.save, exportSave(d));
      return true;
    } catch {
      return false;
    }
  }
}
