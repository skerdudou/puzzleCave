/**
 * The arcade run: an endless strip of cave, STRIP_ROWS high, made of hand-drawn pieces
 * (chunks.ts) as the player goes right, with a red zone coming from the left, faster and faster.
 * Entering the red zone, the water, or standing under a falling rock ends the run (a fallen rock
 * bars its cell a while, then breaks); its score is how long it lasted.
 *
 * Time goes in ticks of TICK_MS: the world (the red zone, the rocks) moves once a tick. The
 * player's moves come between ticks, at most one every MOVE_TICKS, so two moves never share a
 * tick. A run is its seed and its moves `(tick, dir)`: replayArcade plays it again exactly (the
 * records Worker scores a ranked run so, never trusting the client's).
 */
import { DELTA } from '../state';
import type { Dir } from '../types';
import {
  CHUNKS,
  FAMILY_SIZES,
  MAX_FILL,
  STRIP_ROWS,
  familyOf,
  flipped,
  leftDoors,
  rightDoors,
  type ChunkDef,
} from './chunks';
import { Rng } from './rng';

/**
 * The rules' number: what a list of moves does (the pieces, the fire, the reach, the rocks, the
 * bonuses). A run's text carries it; the records Worker replays an older run with a frozen copy of
 * its rules (packages/records/src/arcadeRules). Any change to what a run plays like takes a new
 * number, a frozen copy of the old rules first (DEVELOPMENT.md › Arcade rules).
 */
export const RULES = 2;

export const TICK_MS = 25;
/** The longest run the records Worker replays (15 min): its CPU is bounded. */
export const MAX_RUN_TICKS = 36000;
/** Ticks between two moves (MOVE_TICKS × TICK_MS = the fastest walk). */
export const MOVE_TICKS = 4;
export const ROWS = STRIP_ROWS;
/**
 * How far ahead of the red front the player may go, columns: past it, the way is barred like a
 * wall (the screen's right edge). The run goes on at the fire's pace, not the player's. REACH at
 * first, growing with the cave to REACH_MAX: 60 all along for now (the user, 2026-12-15, a test:
 * 40 to 60 still left good players waiting at the edge). The screen shows part of it at a time
 * and scrolls along with the player.
 */
export const REACH = 60;
export const REACH_MAX = 60;
/** Where the reach is the widest: about where the cave is (BANDS' last step). */
const REACH_FULL_AT = 170;

/** The reach with the red front at `redX` (fractional: it grows smoothly). */
export function reachAt(redX: number): number {
  return REACH + (REACH_MAX - REACH) * Math.min(1, Math.max(0, redX / REACH_FULL_AT));
}

export type Cell = 'floor' | 'gravel' | 'wall' | 'water' | 'rock';
/**
 * What stands on a cell: a barrel, a key, a door (the game's own rules, step.ts), or a clock (the
 * arcade's own: picked, it stops the fire a while).
 */
export type Thing = 'block' | 'key' | 'door' | 'clock';
const THING_OF: Record<string, Thing> = { B: 'block', k: 'key', D: 'door', c: 'clock' };

/**
 * The bonuses on the way (the user, 2026-12-15): on the entry cell of the first piece laid from
 * column BONUS_EVERY × k (k = 1, 2, …), a key for k odd, a clock for k even. The player walks
 * over that cell anyway: they are free. A cell that cannot take one (not floor, or a thing on it)
 * hands it to the next piece.
 */
export const BONUS_EVERY = 100;
/** The bonus of the k-th step (k from 1): a key, then a clock, in turn. */
export const bonusOf = (k: number): Thing => (k % 2 === 1 ? 'key' : 'clock');
/** How long a clock stops the fire (the reach's edge goes on: ArcadeRun.gained): 5 s. */
export const CLOCK_TICKS = 200;
export type DeathCause = 'red' | 'water' | 'rock';
export interface Pos {
  x: number;
  y: number;
}
export interface ArcadeMove {
  tick: number;
  dir: Dir;
}
/** A rock about to fall at (x, y), at tick `impact`; its shadow shows from tick `warned`. */
export interface FallingRock extends Pos {
  warned: number;
  impact: number;
}
export type ArcadeEvent =
  | { type: 'moved'; from: Pos; to: Pos }
  | { type: 'pushed'; from: Pos; to: Pos }
  | { type: 'sank'; at: Pos }
  | { type: 'keyPicked'; at: Pos }
  /** a clock picked: the fire stands still until tick `until` */
  | { type: 'clockPicked'; at: Pos; until: number }
  | { type: 'doorOpened'; at: Pos }
  /** a wave of rocks starts: the cave rumbles */
  | { type: 'quake' }
  | { type: 'rockWarned'; rock: FallingRock }
  /** `landed`: it bars its cell a while; otherwise it fell on the player or on a barrel */
  | { type: 'rockFell'; at: Pos; landed: boolean }
  | { type: 'rockBroke'; at: Pos }
  | { type: 'died'; cause: DeathCause; at: Pos };

/** A piece as drawn or upside down: its left doors, and its columns top to bottom. */
interface Variant {
  def: ChunkDef;
  doors: readonly number[];
  columns: readonly string[];
}
/** Every piece both ways, in CHUNKS' order (as drawn first): made once, not at each piece laid. */
const VARIANTS: readonly Variant[] = CHUNKS.flatMap((def) =>
  [def.rows, flipped(def.rows)].map((rows) => ({
    def,
    doors: leftDoors(rows),
    columns: Array.from({ length: rows[0]!.length }, (_, x) => rows.map((r) => r[x]).join('')),
  })),
);

/**
 * A piece's weight in the draw: a family weighs as one piece, shared among its variants. In
 * whole numbers (the least common multiple of the families' sizes over its own), for a replay
 * exact everywhere.
 */
const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);
const SHARES = [...FAMILY_SIZES.values()].reduce((m, n) => (m * n) / gcd(m, n), 1);
const weightOf = (def: ChunkDef): number => SHARES / FAMILY_SIZES.get(familyOf(def))!;

/** No event (shared: a tick or a refused move makes no list). */
const NONE: readonly ArcadeEvent[] = Object.freeze([]);

/** Where the player starts, and the red zone's front at first (columns). */
const START: Pos = { x: 4, y: Math.floor(STRIP_ROWS / 2) };
const RED_START = -3;
/**
 * Columns kept made past the player or the reach's limit, whichever is further: the screen shows
 * at most a few columns past the limit (its preview), so this leaves a wide margin.
 */
const AHEAD = 40;
/** The open stretch the run starts on (columns). */
const START_COLS = 10;
/** pieceAt's id of the start's columns, and of an open column laid when no piece fit. */
export const START_PIECE = 'start';
export const OPEN_PIECE = 'open';

/** The phase of the pieces made from column `x`: walls first, then water, then harder pieces. */
export function phaseAt(x: number): number {
  return x < 36 ? 0 : x < 110 ? 1 : 2;
}

/**
 * The band column `x` is in: its index in BANDS (0 walls, 1 water, 2 keys and doors, 3 the 13
 * rows). Behind the start (x < 0): the first.
 */
export function phaseOfColumn(x: number): 0 | 1 | 2 | 3 {
  let phase = 0;
  for (let i = 0; i < BANDS.length; i++) if (x >= BANDS[i]![0]) phase = i;
  return phase as 0 | 1 | 2 | 3;
}

/**
 * The strip's open band from column `x`: `rows` high (7, then 9, 11, 13 as the run goes), from
 * row `top`, in the middle of the strip; the rows above and below it are rock.
 */
export function bandAt(x: number): { rows: number; top: number } {
  let rows = BANDS[0]![1];
  for (const [from, r] of BANDS) if (x >= from) rows = r;
  return { rows, top: (STRIP_ROWS - rows) / 2 };
}

/** The open band's steps: from which column, how many rows. */
export const BANDS: readonly (readonly [number, number])[] = [
  [0, 7],
  [36, 9],
  [110, 11],
  [180, 13],
];

/**
 * The red zone's speed, columns a second (the user's choice, 2026-12-15): RED_START_SPEED at GO,
 * up to RED_SPEED in a straight line over the first RED_START_S, then RED_RAMP more each minute,
 * growing smoothly up to RED_SPEED_MAX (about 2.3 at 2 min, 2.7 at 5 min, 3 from 6 min 45 s on).
 * Before: 1.8, then up to 2.2 between 2 and 4 min. The late pieces take about 2.9 steps a
 * column: 3 asks some 8.7 steps a second of the 10 a player can walk (3.5 asked more than 10:
 * impossible).
 */
export const RED_START_SPEED = 1.5;
const RED_START_S = 5;
export const RED_SPEED = 2;
export const RED_SPEED_MAX = 3;
/** columns a second gained each minute after RED_START_S */
const RED_RAMP = 0.15;
/** The red zone's speed at `seconds` into the run. */
export function redSpeed(seconds: number): number {
  if (seconds < RED_START_S)
    return RED_START_SPEED + ((RED_SPEED - RED_START_SPEED) * Math.max(0, seconds)) / RED_START_S;
  return Math.min(RED_SPEED_MAX, RED_SPEED + (RED_RAMP * (seconds - RED_START_S)) / 60);
}

/**
 * When the red zone reaches column `x` (ms into the run), no clock picked: it advances as in
 * ArcadeWorld.advance. A player still alive there went past it earlier (a clock delays it).
 */
export function redReachesMs(x: number): number {
  let red = RED_START;
  let tick = 0;
  while (red < x) {
    tick++;
    red += redSpeed((tick * TICK_MS) / 1000) * (TICK_MS / 1000);
  }
  return tick * TICK_MS;
}

/** Rocks start falling at this many seconds into the run. */
export const ROCKS_FROM_S = 60;
/** How long a fallen rock bars its cell before it breaks, ticks (1 s). */
export const ROCK_TICKS = 40;
/**
 * The rocks come in waves (from ROCKS_FROM_S on), each announced by a quake QUAKE_TICKS before
 * its first rock; nothing falls between two waves. A wave ROCK_WAVE_S long every ROCK_CYCLE_S,
 * then, from ROCKS_MORE_FROM_S over ROCKS_MORE_S, longer and closer: ROCK_WAVE_MAX_S every
 * ROCK_CYCLE_MIN_S (the run held hard once its fire is steady).
 */
export const ROCK_WAVE_S = 5;
export const ROCK_CYCLE_S = 16;
const ROCK_WAVE_MAX_S = 8;
const ROCK_CYCLE_MIN_S = 10;
const ROCKS_MORE_FROM_S = 300;
const ROCKS_MORE_S = 180;
const QUAKE_TICKS = 20;
const TICKS_A_SECOND = 1000 / TICK_MS;

/** Each wave's first tick and length (ticks), for the longest run: made once. */
const WAVES: readonly { start: number; length: number }[] = (() => {
  const out: { start: number; length: number }[] = [];
  let start = ROCKS_FROM_S * TICKS_A_SECOND;
  while (start < MAX_RUN_TICKS) {
    const k = Math.min(1, Math.max(0, (start / TICKS_A_SECOND - ROCKS_MORE_FROM_S) / ROCKS_MORE_S));
    const length = Math.round((ROCK_WAVE_S + (ROCK_WAVE_MAX_S - ROCK_WAVE_S) * k) * TICKS_A_SECOND);
    const cycle = Math.round(
      (ROCK_CYCLE_S + (ROCK_CYCLE_MIN_S - ROCK_CYCLE_S) * k) * TICKS_A_SECOND,
    );
    out.push({ start, length });
    start += cycle;
  }
  return out;
})();

/** How many ticks into its rock wave tick `tick` is, or null between two waves (or before). */
export function rockWave(tick: number): number | null {
  // the last wave started at or before `tick` (a binary search: the replay asks at every tick)
  let lo = 0;
  let hi = WAVES.length - 1;
  if (hi < 0 || tick < WAVES[0]!.start) return null;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (WAVES[mid]!.start <= tick) lo = mid;
    else hi = mid - 1;
  }
  const w = WAVES[lo]!;
  const phase = tick - w.start;
  return phase < w.length ? phase : null;
}

/** Ticks between two rocks of a wave, and between a rock's shadow and its fall, at `seconds`. */
export function rockTimes(seconds: number): { every: number; warning: number } {
  const t = Math.max(0, seconds - ROCKS_FROM_S);
  return {
    every: Math.max(30, Math.round(120 - t * 0.9)),
    warning: Math.max(28, Math.round(44 - t * 0.12)),
  };
}

export class ArcadeRun {
  readonly seed: number;
  tick = 0;
  player: Pos = { ...START };
  facing: Dir = 'right';
  status: 'playing' | 'dead' = 'playing';
  cause: DeathCause | null = null;
  /** the red zone's front: the columns left of it are red (fractional) */
  redX = RED_START;
  readonly moves: ArcadeMove[] = [];
  /** the rocks about to fall (their shadows) */
  rocks: FallingRock[] = [];
  /** the rocks fallen, each barring its cell until its tick `breaks` */
  fallen: (Pos & { breaks: number })[] = [];
  /** the keys carried (from piece to piece: one opens a door, anywhere further on) */
  keys = 0;
  /** the fire stands still up to this tick (clocks picked), included */
  stillUntil = 0;
  /**
   * Columns the reach has gained on the fire, for good: while the fire stands still (a clock),
   * the reach's edge goes on at the fire's pace (the user, 2026-12-18: the first clock above all
   * helps the player ahead, who gained nothing when the edge stood still too).
   */
  gained = 0;
  /** the next bonus step (BONUS_EVERY × it is the column its piece is laid from) */
  private nextBonus = 1;
  /** the strip, column by column: cells[x][y], and what stands on them, things[x][y] */
  private readonly cells: Cell[][] = [];
  private readonly things: (Thing | null)[][] = [];
  /** the id of the piece each column belongs to (START_PIECE, OPEN_PIECE or a piece's id) */
  private readonly pieces: string[] = [];
  private readonly gen: Rng;
  private readonly fall: Rng;
  private lastFamily: string | null = null;
  /** pieces laid, and the open columns laid instead when none met the strip's end (tested rare) */
  chunksLaid = 0;
  fallbacks = 0;
  private nextMoveTick = 0;
  private nextRockTick = 0;
  /**
   * The rocks' own time, ticks: it stands still with the fire (a clock), so that no rock comes
   * while the fire stands still, the waves' calendar going on after it (the user, 2026-12-18);
   * the rocks already warned fall, the fallen ones break, as ever. The waves and the next rock go
   * by it (rockWave, nextRockTick); a rock's warning, fall and break by the run's ticks.
   */
  private rockTick = 0;
  /** the events of the move or tick at hand (emit), null until one comes */
  private events: ArcadeEvent[] | null = null;

  constructor(seed: number) {
    this.seed = seed >>> 0;
    this.gen = new Rng(this.seed ^ 0x9e3779b9);
    this.fall = new Rng(this.seed ^ 0x85ebca6b);
    this.makeStart();
    this.extend();
  }

  /** Columns made so far (0 to width − 1). */
  get width(): number {
    return this.cells.length;
  }
  get seconds(): number {
    return (this.tick * TICK_MS) / 1000;
  }
  /** The run's length so far, ms (its score). */
  get elapsedMs(): number {
    return this.tick * TICK_MS;
  }

  cell(x: number, y: number): Cell {
    if (y <= 0 || y >= ROWS - 1) return 'wall';
    if (x < 0) {
      // behind the start (in the fire): the first band, open
      const { rows, top } = bandAt(0);
      return y >= top && y < top + rows ? 'floor' : 'wall';
    }
    if (x >= this.cells.length) return 'wall';
    return this.cells[x]![y]!;
  }
  /** What stands on cell (x, y): a barrel, a key, a door, or nothing. */
  thing(x: number, y: number): Thing | null {
    return x >= 0 && y >= 0 && y < ROWS && x < this.things.length ? this.things[x]![y]! : null;
  }
  block(x: number, y: number): boolean {
    return this.thing(x, y) === 'block';
  }

  /**
   * The id of the piece laid over column `x` (the statistics' deadliest pieces): START_PIECE for
   * the start's columns (and behind them), OPEN_PIECE for an open column laid when no piece fit,
   * '' past the strip's end.
   */
  pieceAt(x: number): string {
    if (x < 0) return START_PIECE;
    return this.pieces[x] ?? '';
  }

  /** The time left with the fire standing still (a clock picked), ms; 0: it comes on. */
  get stillMs(): number {
    return Math.max(0, this.stillUntil - this.tick) * TICK_MS;
  }

  /** The first column the player may not enter yet (reachAt and what the clocks gained, ahead of the red front). */
  get limitX(): number {
    return Math.floor(this.redX + reachAt(this.redX) + this.gained);
  }

  /** A move may be made now (alive, and the last one far enough back). */
  canMove(): boolean {
    return this.status === 'playing' && this.tick >= this.nextMoveTick;
  }

  /** The player tries to go `dir` (now, at this tick); its events, none if it was refused. */
  move(dir: Dir): readonly ArcadeEvent[] {
    if (!this.canMove()) return NONE;
    this.facing = dir;
    const d = DELTA[dir];
    // in numbers first: a refused move (most of a held key's tries) makes no object
    const tx = this.player.x + d.x;
    const ty = this.player.y + d.y;
    const c = this.cell(tx, ty);
    const limit = this.limitX;
    if (c === 'wall' || c === 'rock' || tx >= limit) return NONE;
    const thing = this.thing(tx, ty);
    // a door takes a key; a barrel goes onto floor or into water, never onto gravel (it may
    // leave gravel, never come back: the game's rule)
    if (thing === 'door' && this.keys <= 0) return NONE;
    if (thing === 'block') {
      const bx = tx + d.x;
      const by = ty + d.y;
      const b = this.cell(bx, by);
      if (bx < 0 || bx >= limit || (b !== 'floor' && b !== 'water') || this.thing(bx, by))
        return NONE;
    }
    const from = { ...this.player };
    const to = { x: tx, y: ty };
    this.events = null;
    if (thing === 'block') {
      const behind = { x: tx + d.x, y: ty + d.y };
      const b = this.cell(behind.x, behind.y);
      this.things[to.x]![to.y] = null;
      this.emit({ type: 'pushed', from: to, to: behind });
      if (b === 'water') {
        this.cells[behind.x]![behind.y] = 'floor';
        this.emit({ type: 'sank', at: behind });
      } else this.things[behind.x]![behind.y] = 'block';
    } else if (thing === 'key') {
      this.things[to.x]![to.y] = null;
      this.keys++;
      this.emit({ type: 'keyPicked', at: to });
    } else if (thing === 'clock') {
      this.things[to.x]![to.y] = null;
      // a clock picked while the fire stands still adds its time to what is left
      this.stillUntil = Math.max(this.stillUntil, this.tick) + CLOCK_TICKS;
      this.emit({ type: 'clockPicked', at: to, until: this.stillUntil });
    } else if (thing === 'door') {
      this.things[to.x]![to.y] = null;
      this.keys--;
      this.emit({ type: 'doorOpened', at: to });
    }
    this.player = to;
    this.moves.push({ tick: this.tick, dir });
    this.nextMoveTick = this.tick + MOVE_TICKS;
    this.emit({ type: 'moved', from, to });
    if (c === 'water') this.die('water');
    else this.checkRed();
    this.extend();
    return this.events ?? NONE;
  }

  /**
   * One tick of the world: the red zone comes on, rocks warn, fall and break. Most ticks have no
   * event, and make no list nor any function: the records Worker replays whole runs, and what is
   * made each tick costs it the most (a function made in a loop even more, once bundled).
   */
  advance(): readonly ArcadeEvent[] {
    if (this.status !== 'playing') return NONE;
    this.events = null;
    this.tick++;
    // a clock picked: the fire stands still (the time, the rocks go on)
    const step = redSpeed(this.seconds) * (TICK_MS / 1000);
    const moving = this.tick > this.stillUntil;
    if (moving) {
      this.redX += step;
      this.rockTick++;
    } else this.gained += step;
    if (this.rocks.length) this.landRocks();
    if (this.fallen.length) this.breakRocks();
    this.checkRed();
    // no wave, no rock while the fire stands still (the rocks' time with it)
    const wave = moving ? rockWave(this.rockTick) : null;
    if (this.status === 'playing' && wave !== null) {
      // a wave starts: the cave rumbles, the first rock a moment after
      if (wave === 0) {
        this.emit({ type: 'quake' });
        this.nextRockTick = this.rockTick + QUAKE_TICKS;
      }
      if (this.rockTick >= this.nextRockTick) {
        const times = rockTimes(this.seconds);
        this.nextRockTick = this.rockTick + times.every;
        const rock = this.aim(times.warning);
        if (rock) {
          this.rocks.push(rock);
          this.emit({ type: 'rockWarned', rock });
        }
      }
    }
    this.extend();
    return this.events ?? NONE;
  }

  /** An event of the move or tick at hand (its list made with the first). */
  private emit(e: ArcadeEvent): void {
    if (this.events) this.events.push(e);
    else this.events = [e];
  }

  private die(cause: DeathCause): void {
    this.status = 'dead';
    this.cause = cause;
    this.emit({ type: 'died', cause, at: { ...this.player } });
  }

  /** The red zone has reached the middle of the player's cell. */
  private checkRed(): void {
    if (this.status === 'playing' && this.redX >= this.player.x + 0.5) this.die('red');
  }

  // ---- rocks

  /** A rock aimed near the player (sometimes right at it), on a free floor cell; null if none. */
  private aim(warning: number): FallingRock | null {
    const p = this.player;
    const x0 = Math.max(Math.ceil(this.redX) + 1, p.x - 2);
    const options: Pos[] = [];
    let onPlayer: Pos | undefined;
    for (let x = x0; x <= Math.min(p.x + 5, this.limitX - 1); x++)
      for (let y = 1; y < ROWS - 1; y++) {
        if (this.cell(x, y) !== 'floor' || this.thing(x, y)) continue;
        let aimed = false;
        for (const r of this.rocks) if (r.x === x && r.y === y) aimed = true;
        if (aimed) continue;
        const o = { x, y };
        options.push(o);
        if (x === p.x && y === p.y) onPlayer = o;
      }
    if (!options.length) return null;
    const at = onPlayer && this.fall.next() < 0.4 ? onPlayer : this.fall.pick(options);
    return { ...at, warned: this.tick, impact: this.tick + warning };
  }

  /**
   * The rock comes down: it crushes the player there; on a free floor cell it bars the way
   * ROCK_TICKS, then breaks (on a barrel pushed under it meanwhile, it breaks at once).
   */
  private land(r: FallingRock): void {
    const at = { x: r.x, y: r.y };
    if (this.player.x === r.x && this.player.y === r.y) {
      this.emit({ type: 'rockFell', at, landed: false });
      this.die('rock');
      return;
    }
    const landed = this.cell(r.x, r.y) === 'floor' && !this.thing(r.x, r.y);
    if (landed) {
      this.cells[r.x]![r.y] = 'rock';
      this.fallen.push({ x: r.x, y: r.y, breaks: this.tick + ROCK_TICKS });
    }
    this.emit({ type: 'rockFell', at, landed });
  }

  /** The rocks whose time is up come down, in the order they were aimed (none: nothing made). */
  private landRocks(): void {
    let due = false;
    for (const r of this.rocks) if (r.impact <= this.tick) due = true;
    if (!due) return;
    const falling = this.rocks;
    this.rocks = [];
    for (const r of falling) if (r.impact > this.tick) this.rocks.push(r);
    for (const r of falling) if (r.impact <= this.tick && this.status === 'playing') this.land(r);
  }

  /** The fallen rocks whose time is up break: floor again (none: nothing made). */
  private breakRocks(): void {
    let due = false;
    for (const f of this.fallen) if (f.breaks <= this.tick) due = true;
    if (!due) return;
    const fallen = this.fallen;
    this.fallen = [];
    for (const f of fallen)
      if (f.breaks > this.tick) this.fallen.push(f);
      else {
        this.cells[f.x]![f.y] = 'floor';
        this.emit({ type: 'rockBroke', at: { x: f.x, y: f.y } });
      }
  }

  // ---- the strip

  /** Pieces laid on until the strip goes AHEAD columns past the player. */
  private extend(): void {
    this.makeUpTo(Math.max(this.player.x, this.limitX) + AHEAD);
  }

  /** Pieces laid on until the strip is at least `cols` columns long. */
  makeUpTo(cols: number): void {
    while (this.cells.length < cols) this.addChunk();
  }

  /**
   * The stretch the run starts on: straight ahead, but a cave, not a hall. Its top and bottom
   * walls jut in and back (0 to 2 cells, a step at most from one column to the next) and a rock
   * stands here and there; the three middle rows (the player's and its neighbours) stay open all
   * along, and the last column wholly (any first piece joins it). Its own generator: the pieces
   * that follow are the same for a seed as without it.
   */
  private makeStart(): void {
    const { rows, top } = bandAt(0);
    const look = new Rng(this.seed ^ 0x27d4eb2f);
    const step = (d: number) => Math.min(2, Math.max(0, d + look.int(3) - 1));
    let up = look.int(3);
    let down = look.int(3);
    for (let x = 0; x < START_COLS; x++) {
      const last = x === START_COLS - 1;
      const col = [...('#'.repeat(top) + '.'.repeat(rows) + '#'.repeat(ROWS - top - rows))];
      if (!last) {
        up = step(up);
        down = step(down);
        for (let i = 0; i < up; i++) col[top + i] = '#';
        for (let i = 0; i < down; i++) col[top + rows - 1 - i] = '#';
        // a rock standing alone, off the middle rows, now and then (not on the player's cell)
        const y = look.pick([top + 1, top + rows - 2]);
        if (x !== START.x && look.int(5) === 0 && col[y - 1] === '.' && col[y + 1] === '.')
          col[y] = '#';
      }
      this.addColumn(col.join(''), START_PIECE);
    }
  }

  /** A column laid at the strip's end, `piece` the id of the piece it belongs to. */
  private addColumn(column: string, piece: string): void {
    this.pieces.push(piece);
    const col: Cell[] = [];
    const things: (Thing | null)[] = [];
    for (const ch of column) {
      col.push(ch === '#' ? 'wall' : ch === '~' ? 'water' : ch === ',' ? 'gravel' : 'floor');
      things.push(THING_OF[ch] ?? null);
    }
    this.cells.push(col);
    this.things.push(things);
  }

  /** The open rows (strip rows) of the last column made: floor or gravel, nothing on it. */
  private openEnd(): Set<number> {
    const col = this.cells[this.cells.length - 1]!;
    const things = this.things[this.things.length - 1]!;
    const open = new Set<number>();
    for (let y = 1; y < ROWS - 1; y++)
      if ((col[y] === 'floor' || col[y] === 'gravel') && !things[y]) open.add(y);
    return open;
  }

  /**
   * The next piece: one of this phase's (most often of its own level), 0 to MAX_FILL rows lower
   * than the band, upside down or not, at a height in the band where at least one of its left
   * doors meets the strip's end (the rest of the band rock); never two of one family in a row,
   * a family weighing as one piece however many variants it has.
   * None fits (it should not happen): an open column, the way goes on.
   */
  private addChunk(): void {
    const at = this.cells.length;
    const phase = phaseAt(at);
    const band = bandAt(at);
    const end = this.openEnd();
    const fits: { def: ChunkDef; v: Variant; top: number }[] = [];
    for (const v of VARIANTS) {
      const def = v.def;
      const h = def.rows.length;
      if (def.level > phase || familyOf(def) === this.lastFamily) continue;
      if (h > band.rows || h < band.rows - MAX_FILL) continue;
      for (let top = band.top; top <= band.top + band.rows - h; top++) {
        let meets = false;
        for (const y of v.doors) if (end.has(top + y)) meets = true;
        if (meets) fits.push({ def, v, top });
      }
    }
    if (!fits.length) {
      this.fallbacks++;
      this.addColumn(
        '#'.repeat(band.top) + '.'.repeat(band.rows) + '#'.repeat(ROWS - band.top - band.rows),
        OPEN_PIECE,
      );
      return;
    }
    const own = fits.filter((f) => f.def.level === phase);
    const pool = own.length && this.gen.next() < 0.6 ? own : fits;
    let total = 0;
    for (const f of pool) total += weightOf(f.def);
    let left = this.gen.int(total);
    let choice = pool[0]!;
    for (const f of pool) {
      left -= weightOf(f.def);
      if (left < 0) {
        choice = f;
        break;
      }
    }
    this.lastFamily = familyOf(choice.def);
    this.chunksLaid++;
    // the piece's columns, the rock of the band around them
    const h = choice.def.rows.length;
    const above = '#'.repeat(choice.top);
    const below = '#'.repeat(ROWS - choice.top - h);
    for (const col of choice.v.columns) this.addColumn(above + col + below, choice.def.id);
    if (at >= this.nextBonus * BONUS_EVERY) this.layBonus(at, choice.top, choice.v.doors, end);
  }

  /**
   * The bonus due on the piece just laid from column `at` (`top`: its first row): on its entry
   * cell, its first left door (from the top) that meets the strip's end `end`, if that cell is
   * bare floor; else it waits for the next piece.
   */
  private layBonus(at: number, top: number, doors: readonly number[], end: Set<number>): void {
    const y = [...doors]
      .map((d) => top + d)
      .sort((a, b) => a - b)
      .find((row) => end.has(row));
    if (y === undefined || this.cells[at]![y] !== 'floor' || this.things[at]![y]) return;
    this.things[at]![y] = bonusOf(this.nextBonus);
    this.nextBonus++;
  }
}

/**
 * A run played again from its seed and its moves, up to tick `end` (or until it ends): the same
 * world, the same moves at the same ticks. A move that could not be made then makes it null.
 */
export function replayArcade(
  seed: number,
  moves: readonly ArcadeMove[],
  end: number,
): ArcadeRun | null {
  // longer than the Worker replays: refused before any work
  if (end > MAX_RUN_TICKS) return null;
  const run = new ArcadeRun(seed);
  let i = 0;
  for (;;) {
    while (i < moves.length && moves[i]!.tick === run.tick) {
      const before = run.moves.length;
      run.move(moves[i++]!.dir);
      if (run.moves.length === before) return null;
    }
    if (i < moves.length && moves[i]!.tick < run.tick) return null;
    if (run.status !== 'playing' || run.tick >= end) return run;
    run.advance();
  }
}

const DIR_CHAR: Record<Dir, string> = { up: 'u', down: 'd', left: 'l', right: 'r' };
const CHAR_DIR: Record<string, Dir> = { u: 'up', d: 'down', l: 'left', r: 'right' };

/**
 * A run as text, to send (a ranked run to the records Worker, a bug to look at): `arcade/<rules>
 * <seed> <end tick> <moves>`, each move its tick and its direction's letter (`12r`),
 * comma-separated. (The texts written before the rules' number, `arcade <seed> …`, are rules 1.)
 */
export function formatArcadeRun(run: ArcadeRun): string {
  const moves = run.moves.map((m) => `${m.tick}${DIR_CHAR[m.dir]}`).join(',');
  return `arcade/${RULES} ${run.seed} ${run.tick} ${moves}`.trimEnd();
}

/** A run's text read back: its rules' number, seed, end tick and moves. */
export interface ParsedArcadeRun {
  rules: number;
  seed: number;
  end: number;
  moves: ArcadeMove[];
}

/** formatArcadeRun's text read back (of any rules' number), or null if it is not one. */
export function parseArcadeRun(text: string): ParsedArcadeRun | null {
  const m = /^arcade(?:\/([1-9]\d{0,5}))? (\d+) (\d+)(?: ([\dudlr,]*))?$/.exec(text.trim());
  if (!m) return null;
  const moves: ArcadeMove[] = [];
  for (const part of (m[4] ?? '').split(',').filter(Boolean)) {
    const mv = /^(\d+)([udlr])$/.exec(part);
    if (!mv) return null;
    moves.push({ tick: Number(mv[1]), dir: CHAR_DIR[mv[2]!]! });
  }
  return { rules: Number(m[1] ?? 1), seed: Number(m[2]), end: Number(m[3]), moves };
}

/** A run replayed by replayParsed: what the records Worker ranks and keeps. */
export interface ReplayedArcadeRun {
  seed: number;
  /** the ticks it lasted: its score */
  ticks: number;
  /** whether it ended (a run still going at its end tick is no run) */
  dead: boolean;
  /** the run as this rules' formatArcadeRun writes it */
  text: string;
}

/**
 * A parsed run played again with these rules (the records Worker's entry point, the same in each
 * frozen copy of older rules): null for a move refused, or a run longer than MAX_RUN_TICKS.
 */
export function replayParsed(p: ParsedArcadeRun): ReplayedArcadeRun | null {
  const run = replayArcade(p.seed, p.moves, p.end);
  if (!run) return null;
  return {
    seed: run.seed,
    ticks: run.tick,
    dead: run.status === 'dead',
    text: formatArcadeRun(run),
  };
}
