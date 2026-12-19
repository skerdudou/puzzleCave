import Phaser from 'phaser';
import { arcade, type Dir } from '@puzzlecave/core';
import { KeyHunt, arcadeEarned, atTheEdge } from '../achievements';
import { app } from '../app';
import { ArcadeClock, type CountStep } from '../arcadeClock';
import { ArcadeInput } from '../arcadeInput';
import {
  approach,
  cameraOffset,
  fireGlow,
  fitWindow,
  followOffset,
  ratchetLeft,
} from '../arcadeView';
import { setDebug } from '../debug';
import { formatTime } from '../format';
import { prefersReducedMotion } from '../medalReveal';
import { getLang, t, type MessageKey } from '../i18n';
import { fullscreenEnv, isFullscreen, offersFullscreen, toggleFullscreen } from '../fullscreen';
import { DpadControl } from '../input/dpadControl';
import { onSceneKeyDown } from '../input/sceneKeys';
import { syncMusic } from '../music';
import { showNotice } from '../notice';
import { PREVIEW } from '../preview';
import { fetchArcadeBoard, lastArcadeRanked, type ArcadeBoardRow } from '../records/arcadeApi';
import { arcadeRows } from '../records/arcadeBoard';
import { arcadeSubmission, sendArcadeRun, type ArcadeSendOutcome } from '../records/arcadeSend';
import { ArcadeFire, FIRE_SLIDE } from '../render/arcadeFire';
import { ArcadePages } from '../render/arcadePages';
import { iconPixels } from '../render/frame';
import { playerArt } from '../render/playerArt';
import { SunkBarrels } from '../render/sunkBarrels';
import { SMOOTH_FACTOR, SPRITE_PAD, addPixels, smoothKey, smoothSprite } from '../render/smoothing';
import { type Rgba } from '../render/upscale';
import { playSfx, type Sfx } from '../sfx';
import { statsArcadeRun, statsGame } from '../stats';
import { arcadeRunEnd } from '../stats/play';
import { isLandscape, isTouchDevice } from '../touch';
import {
  COLORS,
  KeyFocus,
  copyToClipboard,
  dpr,
  hex,
  makeButton,
  px,
  sameWidth,
  textStyle,
} from '../ui';

const { ArcadeRun, ROWS, TICK_MS, MOVE_TICKS, BANDS, bandAt, reachAt } = arcade;
type Run = InstanceType<typeof ArcadeRun>;

const TILE = 16;
const MOVE_MS = MOVE_TICKS * TICK_MS;
/** A rock's fall from the top of the screen, its last ms before the impact. */
const FALL_MS = 260;
/** A run given up (Escape): its rock's shadow grows this long over the player, then it lands. */
const QUIT_WARN_MS = 450;
/** The crushed player shown this long before the menu comes over the cave. */
const QUIT_SHOW_MS = 600;
const ROCK_TEX = 'ARCADE_ROCK';
/** The art of what stands on a cell. */
const THING_TEX: Record<arcade.Thing, string> = {
  block: 'BLOCK',
  key: 'KEY',
  door: 'DOOR',
  clock: 'CLOCK',
};
/** The heading's icons (the keys carried, the clock while the fire stands still), CSS px. */
const HUD_ICON = 16;
const HUD_H = 40;
/** Columns of fire in view behind its front, the view at the play zone's left edge. */
const BEHIND = 0.5;
/**
 * The play zone (the fire's BEHIND columns, the whole reach and the preview) is this many times
 * as wide as the view's reach: the view shows part of it, scrolling with the player.
 */
const ZONE = 2;
/**
 * The reach the view is made for (its width: 1 / ZONE of it), as the reach was before it was 60
 * all along: 40 at first, 60 once the cave is at its widest. The view keeps its size so; the
 * play zone (the run's reach) is wider at first, the view scrolling further in it.
 */
const VIEW_REACH = 40;
const VIEW_REACH_MAX = 60;
const viewReach = (redX: number): number =>
  VIEW_REACH + (VIEW_REACH_MAX - VIEW_REACH) * Math.min(1, Math.max(0, redX / PREVIEW_FULL_AT));
/** The red glow on the view's left edge while the fire is out of sight: its width, cells. */
const GLOW_CELLS = 2.5;
/** Its strongest alpha, at the view's very edge. */
const GLOW_ALPHA = 0.6;
/** Its texture: a smooth gradient (orange at the edge, red, fading into the cave), stretched. */
const GLOW_TEX = 'ARCADE_EDGE_GLOW';
/** The same, cold: while a clock holds the fire (master mode's colour). */
const GLOW_COLD_TEX = 'ARCADE_EDGE_GLOW_COLD';
/** Master mode's colour: the cold of a clock holding the fire (the seconds left, the player's trail). */
const FROST_COLOR = '#9be7ff';
/** The cold comes and goes over this long, ms (a clock picked, the fire on again). */
const FROST_FADE_MS = 300;
/**
 * While a clock holds the fire the player moves as if time stood still for all else: a trail of
 * afterimages behind them, cold, one every GHOST_EVERY art px walked, each fading over GHOST_MS.
 */
const GHOST_EVERY = 4;
const GHOST_MS = 280;
const GHOST_ALPHA = 0.5;
const GHOST_TINT = 0x9be7ff;
/**
 * Columns shown past the reach (darkened: a glimpse of what comes), none at first, PREVIEW_MAX
 * once the cave is at its widest (where the reach stops growing too).
 */
const PREVIEW_MAX = 5;
const PREVIEW_FULL_AT = 170;
const preview = (redX: number): number =>
  PREVIEW_MAX * Math.min(1, Math.max(0, redX / PREVIEW_FULL_AT));
/** Around the window of cells: opaque, the deep rock's colour (arcadePages' rockFill). */
const DEEP_ROCK = 0x16141d;
/** The words of each cause of death, on the run's end screen. */
const CAUSE: Record<arcade.DeathCause, MessageKey> = {
  red: 'arcadeCaught',
  water: 'arcadeDrowned',
  rock: 'arcadeCrushed',
};

/**
 * A rock, 16×16 art px, in the cave's own slate (the walls' and pebbles' greys), its shading
 * dithered, lit from the top left: o outline (the barrel's), d dark, m mid, l light.
 */
const ROCK_ART = [
  '................',
  '................',
  '......ooo.......',
  '....oollloo.....',
  '..oollllllloo...',
  '..ollllllllllo..',
  '.ollllllllmlmmo.',
  '.olllllllllmmmo.',
  '.ollllllmlmmmmo.',
  '..ollllmlmmmmdo.',
  '..olmlmmmmdmddo.',
  '..omlmlmmmmddo..',
  '..ommmmmddddo...',
  '...ommmdmdoo....',
  '....oooooo......',
  '................',
];
const ROCK_COLORS: Record<string, number> = {
  o: 0x28252f,
  d: 0x3e414e,
  m: 0x4e5964,
  l: 0x5c7678,
};
/**
 * A fallen rock's shadow on the floor, under it and cast away from the light (down right): its
 * own sprite, smoothed apart (smoothed with the rock, it would smear onto the rock's outline).
 */
const ROCK_SHADOW_TEX = 'ARCADE_ROCK_SHADOW';
const ROCK_SHADOW_ART = [
  '......#######...',
  '...#############',
  '..##############',
  '...#############',
  '......#######...',
];
/** The shadow's first row in the cell, its colour and alpha. */
const ROCK_SHADOW_Y = 11;
const ROCK_SHADOW = { rgb: 0x0e0c14, alpha: 0x68 };

const CODE_DIRS: Record<string, Dir> = {
  ArrowUp: 'up',
  ArrowDown: 'down',
  ArrowLeft: 'left',
  ArrowRight: 'right',
  KeyW: 'up',
  KeyS: 'down',
  KeyA: 'left',
  KeyD: 'right',
};

/** The countdown's flames sliding in: eased out, fast at first, settling into place at "GO !". */
const easeOut = (p: number): number => 1 - (1 - p) ** 3;

/**
 * The arcade mode: an endless cave going right, a wall of fire coming from the left, faster and
 * faster; water, then falling rocks. The play zone follows the fire: the player can go no further
 * than its right edge (reachAt, a rule of the run). The view shows half of the zone's reach
 * and scrolls in it with the player (cameraOffset); the fire out of sight, a red glow on the
 * view's left edge tells how near it is. The run's rules are the core's (arcade/world.ts);
 * this scene only draws it (the fire: ArcadeFire, the terrain: ArcadePages) and feeds it the
 * moves, a tick at a time, after a countdown (ArcadeClock). A run over is the player's best
 * kept in the save, and sent to the arcade's ranking when it may enter it.
 *
 * The scene opens on its menu: the next run's cave already drawn, the player at the start, no
 * fire and nothing ticking, under a panel like the end screen's (the title, the player's best and
 * place, Play, Ranking and Menu). Play starts the countdown on that same cave. Escape during a
 * run, or the heading's ✕, gives it up (a rock falls on the player; counted in the statistics
 * only), and the menu shows over the cave as it is; Play then starts a new run on a new cave. The
 * run's end screen leaves for the main menu.
 */
export class ArcadeScene extends Phaser.Scene {
  private run!: Run;
  private clock = new ArcadeClock(TICK_MS);
  /** the direction pressed and not yet walked; the ones held (keyboard, d-pad) */
  private dirs = new ArcadeInput();
  /** the levels' d-pad, the only touch control (touch screens only; none on the run's end) */
  private dpad: DpadControl | null = null;
  /** the keys picked per bomberman13b laid, and whether the run took all of one (I Want It All) */
  private keyHunt = new KeyHunt();
  private allKeys = false;
  /** the player stood on the right edge during the run (The Edge of Glory) */
  private edge = false;
  /** the art smoothed (Options), as on the board */
  private smooth = true;
  /**
   * The debugging aids (the seed in the heading, C and the copy button, `?seed=`,
   * `window.arcadeRun`): the development server and the preview's author mode only.
   */
  private debug = false;
  private scale16 = 1;
  /** the rows in view (the zoom), easing towards the band's as the cave opens wider */
  private visRows = 9;
  private worldY = 0;
  /**
   * The window of cells on the screen, device px: the same `cols` × `rows` cells for every
   * screen, only their size changes (zoomTo).
   */
  private win = { cols: 1, rows: 1, x: 0, y: 0, w: 1, h: 1 };
  private top = 0;
  /** the play zone: its left edge (the fire's side), its width (fractional), columns */
  private zoneLeft = 0;
  private zoneCols = 1;
  /** the view's left edge, columns: the zone's left edge and the view's offset in it */
  private camX = 0;
  /** the view's offset in the zone, gliding towards its place (cameraOffset) */
  private camOffset = 0;
  /** the offset set at once at the next draw, no glide (a new run, its menu) */
  private camSnap = true;
  /** the red glow on the view's left edge (the fire out of sight), over the cave */
  private glow!: Phaser.GameObjects.Image;
  private world!: Phaser.GameObjects.Container;
  private pages: ArcadePages | null = null;
  private fire!: ArcadeFire;
  /** how cold, 0 to 1: a clock holding the fire */
  private frostK = 0;
  /** motion reduced (the system's setting, read at each run): no trail */
  private reducedMotion = false;
  /** where the player's last afterimage was left (art px) */
  private ghostAt = { x: 0, y: 0 };
  private glowCold!: Phaser.GameObjects.Image;
  private blocks = new Map<string, Phaser.GameObjects.Image>();
  /** the barrels sunk in the water (the cell stays drawn as water), their splashes and ripples */
  private sunk: SunkBarrels | null = null;
  /** the fallen rocks drawn, each its shadow and itself, by cell ("x,y") */
  private rockImgs = new Map<string, Phaser.GameObjects.Image[]>();
  private shadows!: Phaser.GameObjects.Graphics;
  private falling!: Phaser.GameObjects.Container;
  private player!: Phaser.GameObjects.Image;
  /** past the furthest column the player may reach: darkened */
  private beyond!: Phaser.GameObjects.Graphics;
  /** everything around the window of cells: opaque, over the cave and under the heading */
  private outside!: Phaser.GameObjects.Graphics;
  private timeText!: Phaser.GameObjects.Text;
  /** the keys carried: an icon each, or one and "×N" when they do not fit (drawHud) */
  private keyIcons: Phaser.GameObjects.Image[] = [];
  private keysText!: Phaser.GameObjects.Text;
  /** while the fire stands still (a clock picked): a clock and the seconds left */
  private stillIcon!: Phaser.GameObjects.Image;
  private stillText!: Phaser.GameObjects.Text;
  private bestText!: Phaser.GameObjects.Text;
  /** the heading's buttons on its right (full screen, the run given up): made again by layout */
  private hudButtons: Phaser.GameObjects.GameObject[] = [];
  private seedText: Phaser.GameObjects.Text | null = null;
  /** the countdown's number in the middle, and how to play under it */
  private countText!: Phaser.GameObjects.Text;
  private hintText!: Phaser.GameObjects.Text;
  /** the scene's first run (it may take its seed from the address) */
  private firstRun = true;
  private over: Phaser.GameObjects.Container | null = null;
  /** the menu's panel over the cave to be played (null: a run, its countdown or its end) */
  private menu: Phaser.GameObjects.Container | null = null;
  /** the menu's buttons, for the keys and (their place on the screen) the e2e tests */
  private menuItems: { id: string; button: Phaser.GameObjects.Text; press: () => void }[] = [];
  private menuFocus: KeyFocus | null = null;
  /** the end screen's keyboard focus (its buttons) */
  private overFocus: KeyFocus | null = null;
  /** the menu's buttons' centres last published (CSS px), to publish them again only on a change */
  private menuShown = '';
  /** the menu drawn once since its buttons were made: they answer the pointer */
  private menuReady = false;
  /** the cave shown not played yet (the menu's on entering): Play starts its countdown */
  private fresh = true;
  /** the run given up (Escape), its rock falling on the player: nothing ticks, no key */
  private quitting = false;
  /**
   * The arcade board, fetched when the scene opens and after a run ranked (null: not known,
   * offline): a run that cannot enter it is not sent.
   */
  private board: ArcadeBoardRow[] | null = null;

  constructor() {
    super('Arcade');
  }

  create(): void {
    this.smooth = app.data.settings.smoothing;
    this.debug = import.meta.env.DEV || (PREVIEW && app.author);
    this.firstRun = true;
    this.board = null;
    this.makeRockTexture();
    // the same music for the menu and the runs: never started again between them
    syncMusic(this, app.data.settings.sound, 'music-arcade');
    this.start(true);
    onSceneKeyDown(this, (e) => {
      // the run given up, its rock falling: no key until the menu shows
      if (this.quitting) return;
      // Escape: from the menu or the run's end, back to the main menu; from a run (or its
      // countdown), the run given up (a rock on the player), then the menu over its cave
      if (e.key === 'Escape') {
        // held down: one step only (not on to the main menu once the menu shows)
        if (e.repeat) return;
        if (this.menu) return void this.scene.start('Menu');
        if (this.over) return void this.scene.start('Menu');
        return void this.abandon();
      }
      // C: the run so far as text (its seed and its moves), to send for a bug
      if (this.debug && e.key.toLowerCase() === 'c' && !e.repeat && !e.ctrlKey && !e.metaKey) {
        void this.copyRun();
        return;
      }
      // the menu: arrows or Tab, then Enter; Enter alone plays
      if (this.menu) {
        if (this.menuFocus?.key(e)) return;
        if (e.key === 'Enter' && !e.repeat) this.play();
        return;
      }
      // the run's end: arrows or Tab among its buttons, Enter the one focused; R plays again
      if (this.over) {
        if (e.repeat) return;
        if (this.overFocus?.key(e)) return;
        if (e.key === 'Enter' || e.key.toLowerCase() === 'r') this.start();
        return;
      }
      const dir = CODE_DIRS[e.code];
      if (dir && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        if (e.repeat) return;
        // before "GO !": held, not pressed (it walks at "GO !" only if still held)
        this.press(e.code, dir);
      } else if (e.key.toLowerCase() === 'r' && !e.repeat) this.start();
    });
    const up = (e: KeyboardEvent) => this.dirs.up(e.code);
    const blur = () => {
      this.dpad?.end();
      this.dirs.releaseAll();
    };
    window.addEventListener('keyup', up);
    window.addEventListener('blur', blur);
    // nothing counts while the game is hidden (another app, the screen locked…): no tick, the
    // countdown waits too; the keys held are let go (their release goes unseen)
    const hidden = () => {
      this.clock.hide();
      this.dpad?.end();
      this.dirs.releaseAll();
    };
    const visible = () => this.clock.show();
    this.game.events.on(Phaser.Core.Events.HIDDEN, hidden);
    this.game.events.on(Phaser.Core.Events.VISIBLE, visible);
    this.events.once('shutdown', () => {
      statsGame(false);
      window.removeEventListener('keyup', up);
      window.removeEventListener('blur', blur);
      this.game.events.off(Phaser.Core.Events.HIDDEN, hidden);
      this.game.events.off(Phaser.Core.Events.VISIBLE, visible);
      this.clock.show();
      this.pages?.destroy();
      this.pages = null;
      this.dpad?.destroy();
      this.dpad = null;
      this.menu = null;
      this.menuFocus = null;
      this.menuItems = [];
      setDebug({ arcadeCountdown: null, dpad: null, arcadeMenu: null });
    });
    // the d-pad laid out again for the new screen (at the side once in landscape), then the
    // window of cells in the space it leaves
    const onResize = () => {
      this.makePad();
      this.layout();
      // the menu's buttons moved with it (for the e2e tests)
      this.publishMenu();
    };
    this.scale.on('resize', onResize);
    this.events.once('shutdown', () => this.scale.off('resize', onResize));
  }

  /**
   * The arcade board in the background, kept for a player taking part (it decides the sending);
   * `always`: fetched even for one who does not (the menu's place). Gives the rows (null: offline).
   */
  private async fetchBoard(always = false): Promise<ArcadeBoardRow[] | null> {
    if (!app.data.ranking?.id && !always) return null;
    const rows = await fetchArcadeBoard();
    if (rows && app.data.ranking?.id) this.board = rows;
    return rows;
  }

  /**
   * A new run, a new seed, its countdown (`menu`: the menu over its cave instead, the countdown
   * waiting for Play); the first one may come from the page's address (`?seed=123`, debugging
   * only: a run sent for a bug, played again on the same cave).
   */
  private start(menu = false): void {
    const asked =
      this.firstRun && this.debug ? Number(new URLSearchParams(location.search).get('seed')) : NaN;
    this.firstRun = false;
    statsGame(!menu);
    const seed =
      Number.isInteger(asked) && asked > 0
        ? asked >>> 0
        : crypto.getRandomValues(new Uint32Array(1))[0]!;
    this.run = new ArcadeRun(seed);
    this.keyHunt.reset();
    this.allKeys = false;
    this.edge = false;
    this.clock.restart();
    this.dirs.reset();
    this.over?.destroy();
    this.over = null;
    this.menu?.destroy();
    this.menu = null;
    this.menuFocus = null;
    this.menuItems = [];
    this.fresh = menu;
    this.quitting = false;
    // the view eases out from the first band at a run's start; the menu opens on it already
    // settled (the countdown then keeps it: nothing moves at Play)
    this.zoneLeft = this.run.redX - BEHIND;
    this.camX = this.zoneLeft;
    this.camSnap = true;
    this.visRows = menu ? this.rowsInView() : bandAt(0).rows + 2;
    this.pages?.destroy();
    // the d-pad goes with the rest (its finger let go), and comes back for the new run
    this.dpad?.destroy();
    this.dpad = null;
    // the last run's objects destroyed, not only taken off the screen (a text's canvas, an
    // image's place in the lists would stay, a few more each run)
    for (const o of [...this.children.list]) o.destroy();
    this.keyIcons = [];
    this.sunk?.stopFx();
    this.blocks.clear();
    this.rockImgs.clear();
    this.world = this.add.container(0, 0);
    this.shadows = this.add.graphics();
    this.falling = this.add.container(0, 0);
    this.beyond = this.add.graphics();
    // the flames already burning (their simulation run ahead), off the screen until the countdown
    // slides them in
    this.fire = new ArcadeFire(this);
    this.player = this.sprite(0, 0, 'player', 2);
    this.pages = new ArcadePages(this, this.world, this.run, this.smooth);
    const pages = this.pages;
    // the barrels sunk over the terrain (its pages, at the bottom), under the things and the
    // player; the rocks' shadows over the player: a rock aimed at the player darkens them
    this.sunk = new SunkBarrels({
      scene: this,
      image: (x, y, key) => this.sprite(x, y, key),
      texture: (key) => smoothKey(key, this.smooth),
      waterArt: (x, y) => pages.waterArt(x, y),
    });
    this.world.add([
      this.sunk.layer,
      this.sunk.fxLayer,
      this.player,
      this.shadows,
      this.falling,
      this.beyond,
      ...this.fire.objects,
    ]);
    // over the cave and all it draws (the flames behind the window, the rocks falling into it…)
    this.outside = this.add.graphics().setDepth(4);
    // the fire out of sight: its glow on the view's edge, over the cave, under all the rest
    this.makeGlowTexture();
    this.glow = this.add.image(0, 0, GLOW_TEX).setOrigin(0).setDepth(3).setVisible(false);
    this.glowCold = this.add.image(0, 0, GLOW_COLD_TEX).setOrigin(0).setDepth(3).setVisible(false);
    this.frostK = 0;
    this.reducedMotion = prefersReducedMotion();
    const band = this.add.rectangle(0, 0, 1, 1, COLORS.bg).setOrigin(0).setName('band');
    this.timeText = this.add.text(px(12), px(10), '', textStyle(16, COLORS.accent));
    this.keysText = this.add
      .text(0, px(20), '', textStyle(12, COLORS.text))
      .setOrigin(0, 0.5)
      .setDepth(6);
    this.stillIcon = this.add.image(0, px(20), 'CLOCK').setOrigin(0, 0.5).setDepth(6);
    this.stillText = this.add
      .text(0, px(20), '', textStyle(12, FROST_COLOR))
      .setOrigin(0, 0.5)
      .setDepth(6);
    this.bestText = this.add.text(0, px(12), '', textStyle(11, COLORS.dim)).setOrigin(1, 0);
    // the seed, to send with a bug (C copies the whole run): in the bottom left corner, clear of
    // the heading on a narrow screen
    this.seedText = this.debug
      ? this.add
          .text(0, px(12), `seed ${seed} · C`, textStyle(9, COLORS.dim))
          .setOrigin(0, 1)
          .setDepth(6)
      : null;
    band.setDepth(5);
    this.timeText.setDepth(6);
    this.bestText.setDepth(6);
    this.countText = this.add
      .text(0, 0, '', {
        ...textStyle(56, COLORS.accent),
        stroke: '#000000',
        strokeThickness: px(6),
      })
      .setOrigin(0.5)
      .setDepth(8);
    this.hintText = this.add
      .text(0, 0, t(isTouchDevice() ? 'arcadeHintTouch' : 'arcadeHintKeys'), {
        ...textStyle(12, COLORS.text),
        stroke: '#000000',
        strokeThickness: px(4),
        align: 'center',
      })
      .setOrigin(0.5, 0)
      .setDepth(8);
    setDebug({
      scene: 'Arcade',
      arcadeSeed: seed,
      arcadeOver: null,
      arcadeMenu: false,
      // the texts' canvases in use, every scene's: the same from one run to the next
      canvases: Phaser.Display.Canvas.CanvasPool.total(),
    });
    // the menu: no fire, no countdown, no d-pad (its place kept) until Play
    if (menu) {
      this.fire.hide();
      this.makeMenu();
    }
    this.makePad();
    this.layout();
    this.face('right');
    this.showCount(menu ? null : 3);
    this.draw();
    // the run at hand, to try a later phase from the console
    if (this.debug) (window as unknown as { arcadeRun?: Run }).arcadeRun = this.run;
  }

  /** The heading band (the time, the record) laid out for the screen; the zoom follows. */
  private layout(): void {
    const w = this.scale.width;
    const h = this.scale.height;
    this.top = px(HUD_H);
    const band = this.children.getByName('band') as Phaser.GameObjects.Rectangle | null;
    band?.setSize(w, this.top);
    // px grows with the screen (a window resized, full screen): the texts' sizes follow too
    this.timeText.setFontSize(`${px(16)}px`).setPosition(px(12), px(10));
    this.keysText.setFontSize(`${px(12)}px`).setY(px(20));
    this.stillIcon.setY(px(20));
    this.stillText.setFontSize(`${px(12)}px`).setY(px(20));
    this.bestText.setFontSize(`${px(11)}px`).setPosition(this.makeHudButtons() - px(8), px(12));
    this.seedText?.setFontSize(`${px(9)}px`);
    this.seedText?.setPosition(px(8), h - px(6));
    this.zoomTo(this.visRows);
  }

  /**
   * The heading's buttons, from its right edge: ✕, the run given up as with Escape (during a run
   * or its countdown only), then full screen (a phone's browser tab only, as in the levels; its
   * icon follows the state, the resize after it laying the heading out again). Gives the left
   * edge of what they take (the record goes left of it).
   */
  private makeHudButtons(): number {
    for (const o of this.hudButtons) o.destroy();
    this.hudButtons = [];
    const at: Record<string, [number, number]> = {};
    const size = px(30);
    const y = px(HUD_H) / 2;
    let left = this.scale.width - px(6);
    const add = (id: string, icon: Parameters<typeof iconPixels>[0], press: () => void) => {
      const b = makeButton(this, 0, y, ' ', press, 12).setName(id);
      b.setPadding(0, 0, 0, 0);
      const padX = Math.max(0, Math.ceil((size - b.width) / 2));
      const padY = Math.max(0, Math.ceil((size - b.height) / 2));
      b.setPadding(padX, padY, padX, padY).setOrigin(1, 0.5).setPosition(left, y).setDepth(7);
      const g = this.add.graphics().setDepth(8);
      const paint = (color: string) => {
        const r = b.getBounds();
        const cell =
          Math.max(1, Math.round((0.42 * Math.min(r.width, r.height)) / 7 / px(2))) * px(2);
        const gx = r.x + (r.width - 7 * cell) / 2;
        const gy = r.y + (r.height - 7 * cell) / 2;
        g.clear().fillStyle(hex(color), 1);
        for (const [c, row] of iconPixels(icon))
          g.fillRect(Math.round(gx + c * cell), Math.round(gy + row * cell), cell, cell);
      };
      paint(COLORS.text);
      b.on('pointerover', () => paint(COLORS.accent));
      b.on('pointerout', () => paint(COLORS.text));
      this.hudButtons.push(b, g);
      const r = b.getBounds();
      at[id] = [r.centerX / dpr(), r.centerY / dpr()];
      left -= b.width + px(6);
    };
    const playing = !this.menu && !this.over && !this.quitting;
    if (playing) add('quit', 'quit', () => this.abandon());
    if (offersFullscreen(fullscreenEnv(isTouchDevice())))
      add('fullscreen', isFullscreen() ? 'fullscreenExit' : 'fullscreen', () => toggleFullscreen());
    setDebug({ arcadeHud: at });
    return left + px(6);
  }

  /**
   * The countdown and its hint, in the middle of the window of cells (the hint just under the
   * countdown, kept inside the window, so never in the d-pad's box); the panel (the run's end box
   * or the menu's), in the middle of the free space, scaled down to fit it under the heading.
   */
  private placeCentred(): void {
    const win = this.win;
    const cx = win.x + win.w / 2;
    const cy = win.y + win.h / 2;
    this.countText.setPosition(cx, cy);
    this.hintText.setWordWrapWidth(Math.max(px(40), win.w - px(32)));
    const hintY = Math.min(cy + px(48), win.y + win.h - this.hintText.height - px(4));
    this.hintText.setPosition(cx, Math.max(cy + this.countText.height / 2, hintY));
    const box = this.over ?? this.menu;
    if (box) {
      const free = this.freeSpace();
      const bg = box.list[0] as Phaser.GameObjects.Rectangle;
      // a box taller than the free space (a short landscape screen) is scaled down to fit it
      const scale = Math.min(1, free.h / Math.max(1, bg.height));
      box.setScale(scale);
      box.setPosition(free.x + free.w / 2, free.y + free.h / 2);
    }
  }

  /** The panel's width: the end screen's and the menu's. */
  private panelWidth(): number {
    return Math.min(this.scale.width - px(24), px(300));
  }

  /** A line of a panel, centred, wrapped to its width. */
  private panelLine(width: number, text: string, size: number, color: string) {
    return this.add
      .text(0, 0, text, { ...textStyle(size, color), align: 'center' })
      .setOrigin(0.5, 0)
      .setWordWrapWidth(width - px(16));
  }

  /**
   * A panel over the cave (the run's end box, the menu): its lines and buttons top to bottom, each
   * with the gap under it, on a dark box `width` wide. Gives the container (placed by
   * placeCentred) and `stack`, to call again once a line has changed (it may take two lines).
   */
  private makePanel(
    width: number,
    parts: [Phaser.GameObjects.Text, number][],
  ): { box: Phaser.GameObjects.Container; stack: () => void } {
    const bg = this.add.rectangle(0, 0, width, 1, 0x000000, 0.75).setOrigin(0.5, 0);
    const box = this.add.container(0, 0, [bg, ...parts.map(([o]) => o)]).setDepth(10);
    // stacked, the box's middle at its container's place (the middle of the space under the
    // heading)
    const stack = () => {
      let y = px(16);
      for (const [o, gap] of parts) {
        o.y = y;
        y += o.height + gap;
      }
      y += px(10);
      bg.setSize(width, y).setY(0);
      for (const o of [bg, ...parts.map(([o]) => o)]) o.y -= y / 2;
    };
    stack();
    return { box, stack };
  }

  /**
   * The menu's panel, over the cave to be played: the title, the player's best (and the place it
   * took in the top 100, once the board says so), then Play, Ranking and Back.
   */
  private makeMenu(): void {
    const width = this.panelWidth();
    const parts: [Phaser.GameObjects.Text, number][] = [];
    const best = app.data.arcade?.best ?? 0;
    // the title, the best: only the lines filled (the place added once the board gives it)
    parts.push([this.panelLine(width, t('arcade'), 24, COLORS.accent), px(best ? 8 : 10)]);
    if (best)
      parts.push([
        this.panelLine(width, t('arcadeBest', { time: formatTime(best) }), 12, COLORS.text),
        px(10),
      ]);
    const column = [
      { id: 'arcadePlay', label: t('play'), size: 14, press: () => this.play() },
      { id: 'arcadeRanking', label: t('arcadeRanking'), size: 12, press: () => this.openRanking() },
      { id: 'back', label: t('menu'), size: 12, press: () => this.scene.start('Menu') },
    ];
    const items = column.map((c) => ({
      id: c.id,
      button: makeButton(this, 0, 0, c.label, c.press, c.size).setOrigin(0.5, 0),
      press: c.press,
    }));
    sameWidth(items.map((i) => i.button));
    for (const i of items) parts.push([i.button, px(6)]);
    const { box, stack } = this.makePanel(width, parts);
    this.menu = box;
    this.menuItems = items;
    // the arcade is played at the keyboard: Jouer focused at once, Enter starts the next run
    this.menuFocus = new KeyFocus(items, 'arcadePlay');
    this.menuShown = '';
    this.menuReady = false;
    setDebug({ arcadeMenuRank: null, buttons: null });
    // the buttons answer the pointer from the next pre-update on: the e2e tests are told the menu
    // is there once it is drawn after that
    this.events.once(Phaser.Scenes.Events.PRE_UPDATE, () =>
      this.events.once(Phaser.Scenes.Events.RENDER, () => {
        if (this.menu !== box) return;
        this.menuReady = true;
        setDebug({ arcadeMenu: true });
        this.publishMenu();
      }),
    );
    // the place under the best, once the board gives it, the panel stacked and placed again;
    // nothing for a menu gone (Play, the scene left)
    if (!best && !app.data.ranking?.id) return;
    // the board (the place; for a player taking part, the board the sending needs too)
    void this.fetchBoard(true).then((rows) => {
      if (!rows || !best || this.menu !== box || !box.active) return;
      const mine = arcadeRows(rows, getLang(), lastArcadeRanked()).find((r) => r.mine);
      if (!mine) return;
      const place = this.panelLine(width, t('arcadeRank', { n: mine.rank }), 11, COLORS.dim);
      parts[1]![1] = px(4);
      parts.splice(2, 0, [place, px(10)]);
      box.add(place);
      stack();
      this.placeCentred();
      this.publishMenu();
      setDebug({ arcadeMenuRank: mine.rank });
    });
  }

  /** The menu's buttons' centres on the screen (CSS px), for the e2e tests, once it is drawn. */
  private publishMenu(): void {
    if (!this.menu || !this.menuReady) return;
    const buttons = Object.fromEntries(
      this.menuItems.map(({ id, button: b }) => {
        const c = b.getBounds();
        return [id, [c.centerX / dpr(), c.centerY / dpr()]];
      }),
    );
    const shown = JSON.stringify(buttons);
    if (shown === this.menuShown) return;
    this.menuShown = shown;
    setDebug({ buttons });
  }

  /**
   * Play, from the menu: on a cave not played yet, its panel goes and the countdown starts on it
   * (the d-pad shows in the place kept for it: the window of cells does not move); over a run
   * given up, a new run on a new cave.
   */
  private play(): void {
    if (!this.menu) return;
    if (!this.fresh) return void this.start();
    this.fresh = false;
    statsGame(true);
    this.menu.destroy();
    this.menu = null;
    this.menuFocus = null;
    this.menuItems = [];
    this.clock.restart();
    this.dirs.reset();
    setDebug({ arcadeMenu: false, buttons: null });
    this.showCount(3);
    this.makePad();
    this.layout();
  }

  /** The menu over the cave as it is (a run given up): Play starts a new one. */
  private menuOver(): void {
    this.quitting = false;
    this.dpad?.destroy();
    this.dpad = null;
    setDebug({ dpad: null });
    this.makeMenu();
    this.layout();
  }

  /**
   * Escape during a run or its countdown: the run given up. A rock falls on the player (its
   * shadow growing, then the rock, as the run's rocks), the run stops there, then the menu shows
   * over the cave as it is. Counted in the statistics as a run given up (the cause 'quit'), but
   * no best and nothing sent.
   */
  private abandon(): void {
    const r = this.run;
    // already over (its end screen on its way): nothing to give up
    if (r.status !== 'playing' || this.over || this.menu || this.quitting) return;
    this.quitting = true;
    statsGame(false);
    statsArcadeRun(arcadeRunEnd(r, true));
    app.persist();
    this.dpad?.destroy();
    this.dpad = null;
    setDebug({ dpad: null });
    this.dirs.reset();
    this.tweens.killTweensOf(this.countText);
    this.showCount(null);
    this.layout();
    setDebug({
      arcadeOver: { cause: 'quit', ms: r.elapsedMs, best: false, sent: 'none', rank: null },
    });
    const { x, y } = r.player;
    this.tweens.killTweensOf(this.player);
    this.player.setPosition(x * TILE, y * TILE);
    // the shadow over the player, growing darker, as a rock's warning; the rock in its last FALL_MS
    const shadow = this.add.graphics();
    const rock = this.sprite(x * TILE, -TILE, ROCK_TEX).setVisible(false);
    this.world.add([shadow, rock]);
    const alive = () => this.run === r && this.quitting && shadow.active;
    this.tweens.addCounter({
      from: 0,
      to: 1,
      duration: QUIT_WARN_MS,
      onUpdate: (tw) => {
        if (!alive()) return;
        const t = tw.getValue() ?? 0;
        shadow
          .clear()
          .fillStyle(0x000000, 0.2 + 0.5 * t)
          .fillEllipse(x * TILE + 8, y * TILE + 11, 7 + 9 * t, 4 + 5 * t);
        if (t >= 1 - FALL_MS / QUIT_WARN_MS && !rock.visible) {
          rock.setVisible(true);
          this.tweens.add({ targets: rock, y: y * TILE, duration: FALL_MS });
        }
      },
    });
    // the impact: the player crushed under the rock, then the menu over the cave
    this.time.delayedCall(QUIT_WARN_MS, () => {
      if (!alive()) return;
      shadow.destroy();
      this.tweens.killTweensOf(rock);
      rock.setVisible(true).setY(y * TILE);
      this.cameras.main.shake(120, 0.004);
      playSfx('fail', app.data.settings.sfx);
      this.player.setAlpha(0.45);
      this.time.delayedCall(QUIT_SHOW_MS, () => {
        if (this.run === r && this.quitting) this.menuOver();
      });
    });
  }

  /**
   * The window of cells and its zoom: `rows` rows (the open band and its two walls) by the fire's
   * BEHIND columns, half of the reach (1 / ZONE) and the preview past it (growing with the
   * cave), as large as fits the free space (fitWindow), centred in it; everything around it
   * opaque. The play zone is as wide with the whole reach: the view scrolls in it (draw). The
   * cells depend on the run only, never on the screen: no player sees further than another. Any
   * zoom, not a whole number of device pixels a cell: the view eases out smoothly (the art is
   * smoothed anyway). The strip's middle row in the middle of the window.
   */
  private zoomTo(rows: number): void {
    const reach = reachAt(this.run.redX);
    const cols = BEHIND + viewReach(this.run.redX) / ZONE + preview(this.run.redX);
    this.zoneCols = BEHIND + reach + this.run.gained + preview(this.run.redX);
    const win = fitWindow(this.freeSpace(), cols, rows);
    this.scale16 = Math.max(1 / TILE, win.scale / TILE);
    this.win = { cols, rows, x: win.x, y: win.y, w: win.w, h: win.h };
    this.world.setScale(this.scale16);
    this.worldY = win.y + win.h / 2 - (ROWS * TILE * this.scale16) / 2;
    this.paintOutside();
    this.placeCentred();
  }

  /**
   * The space for the window of cells, device px: the screen under the heading, less the d-pad's
   * touch area on a touch screen (the space at its left in landscape, above it in portrait).
   */
  private freeSpace(): { x: number; y: number; w: number; h: number } {
    const w = this.scale.width;
    const h = this.scale.height;
    let right = w;
    let bottom = h;
    // on a touch screen, the d-pad's place kept even where it is not shown (the menu, a run
    // given up, the end screen): the window of cells never moves when it shows or goes
    const kept = isTouchDevice() ? DpadControl.boxFor(w, h, isLandscape(w, h)) : null;
    const box = this.dpad?.box ?? kept;
    if (box) {
      if (isLandscape(w, h)) right = box.x * dpr();
      else bottom = box.y * dpr();
    }
    return { x: 0, y: this.top, w: Math.max(1, right), h: Math.max(1, bottom - this.top) };
  }

  /**
   * Everything around the window opaque, the deep rock's colour (the heading and the d-pad drawn
   * over it). Its inner edges rounded into the window: never a sliver of a cell outside it.
   */
  private paintOutside(): void {
    const w = this.scale.width;
    const h = this.scale.height;
    const l = Math.ceil(this.win.x);
    const t = Math.ceil(this.win.y);
    const r = Math.floor(this.win.x + this.win.w);
    const b = Math.floor(this.win.y + this.win.h);
    this.outside
      .clear()
      .fillStyle(DEEP_ROCK, 1)
      .fillRect(0, 0, w, t)
      .fillRect(0, b, w, h - b)
      .fillRect(0, t, l, b - t)
      .fillRect(r, t, w - r, b - t);
  }

  /** The rows to show: the widest band in view, its walls included. */
  private rowsInView(): number {
    // over the whole zone (the view may scroll anywhere in it), up to the reach's edge, not to
    // the preview's end: the preview is only a glimpse, and its bands must not change the zoom
    // before the run gets there. The fire's side, not the view's: the zoom never depends on
    // where the player stands. The reach the view is made for (viewReach), not the run's: the zoom
    // as it was before the reach was 60 all along.
    const edge = this.run.redX + viewReach(this.run.redX) + this.run.gained;
    let rows = 0;
    for (let x = Math.floor(this.run.redX - BEHIND); x <= edge; x += 4)
      rows = Math.max(rows, bandAt(x).rows);
    // all along the run, the view eases out a little at a time: at the reach's edge, it shows
    // each band (and its walls) from the column the band starts, the widest at the end
    let along = BANDS[BANDS.length - 1]![1];
    for (let k = 0; k + 1 < BANDS.length; k++) {
      const [x0, r0] = BANDS[k]!;
      const [x1, r1] = BANDS[k + 1]!;
      if (edge < x1) {
        along = r0 + ((r1 - r0) * Math.max(0, edge - x0)) / (x1 - x0);
        break;
      }
    }
    return Math.max(rows, along) + 2;
  }

  /** An art `key` at (x, y) (art px), smoothed or not; its row `up` there (the player's head). */
  private sprite(x: number, y: number, key: string, up = 0): Phaser.GameObjects.Image {
    const art = this.textures.getFrame(key);
    const p = this.smooth ? SPRITE_PAD : 0;
    return this.add
      .image(x, y, smoothKey(key, this.smooth))
      .setOrigin(p / (art.width + 2 * p), (p + up) / (art.height + 2 * p))
      .setScale(this.smooth ? 1 / SMOOTH_FACTOR : 1);
  }

  /**
   * On a touch screen, the levels' d-pad (at the bottom, at the right side in landscape), made
   * again for the screen; a button held is a direction held, like a key: it walks on at the
   * run's pace, and one held through the countdown walks at "GO !". None on the menu (its place
   * kept: freeSpace), the run given up or its end screen (their buttons), none without a touch
   * screen.
   */
  private makePad(): void {
    this.dpad?.destroy();
    this.dpad = null;
    if (!isTouchDevice() || this.over || this.menu || this.quitting) {
      setDebug({ dpad: null });
      return;
    }
    const dpad = new DpadControl(this, {
      side: isLandscape(this.scale.width, this.scale.height),
      onDir: (dir) => (dir ? this.press('dpad', dir) : this.dirs.up('dpad')),
    });
    // over the cave and its heading, under the run's end screen
    for (const o of dpad.objects) o.setDepth(7);
    this.dpad = dpad;
    // for the e2e tests: the buttons' centres, CSS px, once drawn (Phaser hit-tests a new
    // interactive object only from its next pre-update on)
    setDebug({ dpad: null });
    this.events.once(Phaser.Scenes.Events.PRE_UPDATE, () =>
      this.events.once(Phaser.Scenes.Events.RENDER, () => {
        if (this.dpad === dpad) setDebug({ dpad: dpad.centres() });
      }),
    );
  }

  /** Direction `dir` pressed by `id` (a key's code, or the d-pad). */
  private press(id: string, dir: Dir): void {
    this.dirs.down(id, dir, this.clock.live, this.run.elapsedMs);
    this.tryMove();
  }

  /** The move pressed, else the one held, if the run allows a move now. */
  private tryMove(): void {
    if (!this.clock.live || !this.run.canMove()) return;
    const move = this.dirs.take(this.run.elapsedMs);
    if (!move) return;
    const { dir, pressed } = move;
    const events = this.run.move(dir);
    this.face(dir);
    if (events.length) this.handle(events);
    // a fresh press against the edge of the reach: a bump (not repeated while held)
    else if (pressed && dir === 'right' && this.run.player.x + 1 >= this.run.limitX)
      playSfx('bump', app.data.settings.sfx);
  }

  override update(_time: number, delta: number): void {
    // the menu, a run given up: nothing counts (no countdown, no tick)
    const still = !!this.menu || this.quitting;
    const shown = still ? null : this.clock.frame(delta, this.run.status === 'playing');
    if (shown !== null) this.showCount(shown);
    else if (this.clock.step === null && this.countText.visible) this.showCount(null);
    while (!still && this.run.status === 'playing' && this.clock.takeTick()) {
      this.tryMove();
      this.handle(this.run.advance());
    }
    // the cave opens wider ahead: the view eases out to show it all (about a second)
    const rows = this.rowsInView();
    this.visRows += (rows - this.visRows) * Math.min(1, delta / 400);
    // every frame: the reach grows with the fire too
    this.zoomTo(this.visRows);
    this.draw(delta);
  }

  /** The countdown's step shown big in the middle ("3", "2", "1", "GO !"), with its beep; null: gone. */
  private showCount(step: CountStep | null): void {
    setDebug({ arcadeCountdown: step });
    this.hintText.setVisible(step !== null && step > 0);
    if (step === null) {
      this.countText.setVisible(false);
      return;
    }
    playSfx(step === 0 ? 'countGo' : 'count', app.data.settings.sfx);
    this.tweens.killTweensOf(this.countText);
    this.countText
      .setText(step === 0 ? t('arcadeGo') : String(step))
      .setVisible(true)
      .setAlpha(1)
      .setScale(1.5);
    this.tweens.add({ targets: this.countText, scale: 1, duration: 220, ease: 'Back.Out' });
    // "GO !" fades out over its step (the run already going)
    if (step === 0)
      this.tweens.add({ targets: this.countText, alpha: 0, delay: 300, duration: 400 });
  }

  private handle(events: readonly arcade.ArcadeEvent[]): void {
    let sound: Sfx | null = null;
    for (const e of events)
      switch (e.type) {
        case 'moved':
          if (atTheEdge(e.to.x, this.run.limitX)) this.edge = true;
          this.placePlayer(MOVE_MS);
          this.sunk?.stepOn(e.to.x, e.to.y, MOVE_MS);
          sound ??= 'step';
          break;
        case 'pushed': {
          const img = this.blocks.get(`${e.from.x},${e.from.y}`);
          this.blocks.delete(`${e.from.x},${e.from.y}`);
          if (img) {
            this.blocks.set(`${e.to.x},${e.to.y}`, img);
            this.tweens.add({
              targets: img,
              x: e.to.x * TILE,
              y: e.to.y * TILE,
              duration: MOVE_MS,
            });
          }
          sound = 'push';
          break;
        }
        case 'sank': {
          const k = `${e.at.x},${e.at.y}`;
          const img = this.blocks.get(k);
          this.blocks.delete(k);
          // the barrel stays in the water, its lid above the surface, as on the board (the
          // terrain drawn does not change)
          this.pages?.sank(e.at.x, e.at.y);
          const sunk = this.sunk;
          this.time.delayedCall(MOVE_MS, () => {
            img?.destroy();
            // the run started again meanwhile: its board is another
            if (sunk === this.sunk) sunk?.sink(e.at.x, e.at.y);
          });
          sound = 'sink';
          break;
        }
        case 'keyPicked':
          this.takeThing(e.at);
          if (this.keyHunt.picked(e.at.x, (x) => this.run.pieceAt(x))) this.allKeys = true;
          sound = 'key';
          break;
        case 'clockPicked':
          this.takeThing(e.at);
          sound = 'clock';
          break;
        case 'doorOpened':
          this.takeThing(e.at);
          sound = 'door';
          break;
        case 'quake':
          // a wave of rocks coming: the cave rumbles
          this.cameras.main.shake(450, 0.003);
          sound = 'push';
          break;
        case 'rockWarned':
          break;
        case 'rockFell':
          this.cameras.main.shake(120, 0.004);
          if (e.landed) {
            // the rock in its shadow, both under the player
            const shadow = this.sprite(e.at.x * TILE, e.at.y * TILE, ROCK_SHADOW_TEX);
            const img = this.sprite(e.at.x * TILE, e.at.y * TILE, ROCK_TEX);
            const below = this.world.getIndex(this.player);
            this.world.addAt(shadow, below);
            this.world.addAt(img, below + 1);
            this.rockImgs.set(`${e.at.x},${e.at.y}`, [shadow, img]);
          } else if (this.run.cause === 'rock')
            // on the player: the rock over them
            this.world.add(this.sprite(e.at.x * TILE, e.at.y * TILE, ROCK_TEX));
          sound = 'bump';
          break;
        case 'rockBroke': {
          const k = `${e.at.x},${e.at.y}`;
          for (const img of this.rockImgs.get(k) ?? []) img.destroy();
          this.rockImgs.delete(k);
          this.crumble(e.at.x, e.at.y);
          break;
        }
        case 'died': {
          sound = e.cause === 'water' ? 'drown' : 'fail';
          // the run's end, unless another run started meanwhile (R pressed while drowning)
          const run = this.run;
          this.time.delayedCall(e.cause === 'water' ? MOVE_MS : 0, () => {
            if (this.run === run && !this.quitting && !this.menu) this.gameOver();
          });
          break;
        }
      }
    if (sound) playSfx(sound, app.data.settings.sfx);
  }

  private face(dir: Dir): void {
    const { key, flip } = playerArt(dir);
    this.player.setTexture(smoothKey(key, this.smooth)).setFlipX(flip);
  }

  private placePlayer(ms: number): void {
    const { x, y } = this.run.player;
    this.tweens.killTweensOf(this.player);
    if (ms <= 0) this.player.setPosition(x * TILE, y * TILE);
    else this.tweens.add({ targets: this.player, x: x * TILE, y: y * TILE, duration: ms });
  }

  /** A broken rock's bits, flying off. */
  private crumble(x: number, y: number): void {
    for (let n = 0; n < 7; n++) {
      const bit = this.add.rectangle(
        x * TILE + 8,
        y * TILE + 8,
        2,
        2,
        n % 2 ? ROCK_COLORS.l! : ROCK_COLORS.m!,
      );
      this.world.add(bit);
      const a = (n / 7) * Math.PI * 2;
      this.tweens.add({
        targets: bit,
        x: bit.x + Math.cos(a) * 9,
        y: bit.y + Math.sin(a) * 6 + 4,
        alpha: 0,
        duration: 380,
        onComplete: () => bit.destroy(),
      });
    }
  }

  // ---- drawing

  /** The scene drawn, `dt` ms after its last frame (the view's glide; 0: nothing glides). */
  private draw(dt = 0): void {
    const r = this.run;
    const cell = TILE * this.scale16;
    // the view goes with the fire, smoothly between ticks (where the fire will be, part way);
    // none while the next tick still has it standing still (a clock): else the view would lean
    // ahead and spring back at each tick
    const moving = r.status === 'playing' && r.tick + 1 > r.stillUntil;
    const ahead = moving ? (arcade.redSpeed(r.seconds) * this.clock.acc) / 1000 : 0;
    const redNow = r.redX + ahead;
    // the player's sprite where the run has the player, once its slide is over
    if (!this.tweens.isTweening(this.player))
      this.player.setPosition(r.player.x * TILE, r.player.y * TILE);
    // the zone goes with the fire, exactly (the fire never jitters); the view in it leans towards
    // the player's sprite and glides there (about 0.4 s), never so far behind that the player
    // leaves it. A new run (its menu, its countdown) starts in place: nothing glides at Play.
    this.zoneLeft = redNow - BEHIND;
    // the zone as wide as the reach, and what the clocks gained on the fire
    this.zoneCols = BEHIND + reachAt(r.redX) + r.gained + preview(r.redX);
    const fresh = !!this.menu && this.fresh;
    const at = this.player.x / TILE;
    const target = cameraOffset(at, this.zoneLeft, this.zoneCols, this.win.cols);
    if (this.camSnap || fresh) this.camOffset = target;
    else
      this.camOffset = followOffset(
        this.camOffset,
        target,
        dt,
        this.zoneCols - this.win.cols,
        at + 1 - this.zoneLeft - this.win.cols,
        at - this.zoneLeft,
      );
    // a ratchet: the view never goes back left but to keep the player in sight (the glide
    // starts again from where the view stands), nor past the zone's right edge (the view
    // widened as the cave opens)
    if (!this.camSnap && !fresh)
      this.camOffset = Math.min(
        Math.max(0, this.zoneCols - this.win.cols),
        ratchetLeft(this.camX, this.zoneLeft + this.camOffset, at) - this.zoneLeft,
      );
    this.camSnap = false;
    const offset = this.camOffset;
    this.camX = this.zoneLeft + offset;
    // not rounded: with any zoom, a rounded offset moves against the cells by a pixel
    this.world.setPosition(this.win.x - this.camX * cell, this.worldY);
    // the whole zone made, not only the view: walking back, the view finds it ready
    const zoneDrawn = Math.ceil(this.zoneCols) + 1;
    this.pages?.draw(this.zoneLeft, zoneDrawn);
    this.syncBlocks(zoneDrawn);
    // the rocks' shadows, growing darker; the rock itself in its last FALL_MS
    const g = this.shadows.clear();
    this.falling.removeAll(true);
    const now = r.tick + this.clock.acc / TICK_MS;
    for (const rock of r.rocks) {
      const t = Math.min(1, (now - rock.warned) / (rock.impact - rock.warned));
      const cx = rock.x * TILE + 8;
      const cy = rock.y * TILE + 11;
      g.fillStyle(0x000000, 0.2 + 0.5 * t).fillEllipse(cx, cy, 7 + 9 * t, 4 + 5 * t);
      const left = (rock.impact - now) * TICK_MS;
      if (left < FALL_MS) {
        const drop = (left / FALL_MS) * (rock.y + 1) * TILE;
        this.falling.add(this.sprite(rock.x * TILE, rock.y * TILE - drop, ROCK_TEX));
      }
    }
    // past the reach (the preview): darkened, its edge marked
    const edge = r.limitX * TILE;
    const end = (this.zoneLeft + this.zoneCols + 1) * TILE;
    this.beyond.clear();
    if (edge < end)
      this.beyond
        .fillStyle(0x000000, 0.55)
        .fillRect(edge, 0, end - edge, ROWS * TILE)
        .fillStyle(0xffffff, 0.12)
        .fillRect(edge, 0, 1, ROWS * TILE);
    // during the countdown the flames slide in from the window's left edge, in place at "GO !"
    // (drawn only: the run's fire has not moved); none on the menu over a cave not played yet
    const slide = FIRE_SLIDE * (1 - easeOut(this.clock.progress));
    // the cold while a clock holds the fire: coming and going over FROST_FADE_MS
    const cold = !fresh && r.status === 'playing' && r.stillMs > 0 ? 1 : 0;
    this.frostK = approach(this.frostK, cold, dt / FROST_FADE_MS);
    this.fire.setFrost(this.frostK);
    this.trail();
    if (!fresh) this.fire.draw(redNow * TILE - slide, (this.camX - 1) * TILE);
    const glow = fresh ? 0 : fireGlow(this.camX - redNow);
    this.drawGlow(glow);
    this.timeText.setText(formatTime(r.elapsedMs));
    const best = app.data.arcade?.best ?? 0;
    this.bestText.setText(best ? t('arcadeBest', { time: formatTime(best) }) : '');
    this.drawHud(r);
    setDebug({
      arcade: {
        tick: r.tick,
        redX: r.redX,
        player: r.player,
        limitX: r.limitX,
        zoom: this.scale16,
        // the play zone (columns) and the view's offset in it; the fire's glow (0 to 1)
        zone: { cols: this.zoneCols, offset, glow },
        // the heading: the keys' icons really on the screen (their x from the time's right edge),
        // the time's font size, CSS px
        hud: {
          keys: this.keyIcons
            .filter((icon) => icon.visible && this.children.exists(icon))
            .map((icon) => Math.round((icon.x - this.timeText.x - this.timeText.width) / dpr())),
          timeSize: parseFloat(String(this.timeText.style.fontSize)) / dpr(),
        },
        // the window of cells, its box in CSS px
        window: {
          cols: this.win.cols,
          rows: this.win.rows,
          x: this.win.x / dpr(),
          y: this.win.y / dpr(),
          w: this.win.w / dpr(),
          h: this.win.h / dpr(),
        },
      },
    });
  }

  /**
   * While a clock holds the fire, the player's trail: an afterimage left every GHOST_EVERY art px
   * walked, cold, fading (under the player, who stays sharp). None when motion is reduced.
   */
  private trail(): void {
    const p = this.player;
    const walked = Math.hypot(p.x - this.ghostAt.x, p.y - this.ghostAt.y);
    if (this.frostK <= 0 || this.reducedMotion || walked < GHOST_EVERY) {
      if (walked >= GHOST_EVERY || this.frostK <= 0) this.ghostAt = { x: p.x, y: p.y };
      return;
    }
    this.ghostAt = { x: p.x, y: p.y };
    const ghost = this.add
      .image(p.x, p.y, p.texture.key)
      .setOrigin(p.originX, p.originY)
      .setScale(p.scaleX, p.scaleY)
      .setFlipX(p.flipX)
      .setTint(GHOST_TINT)
      .setAlpha(GHOST_ALPHA * this.frostK);
    this.world.addAt(ghost, this.world.getIndex(p));
    this.tweens.add({
      targets: ghost,
      alpha: 0,
      duration: GHOST_MS,
      onComplete: () => ghost.destroy(),
    });
  }

  /**
   * The red glow on the view's left edge while the fire is out of sight (`strength` 0 to 1,
   * fireGlow), breathing as the fire's own: a smooth gradient over the window's left cells
   * (GLOW_TEX, stretched, filtered soft), fading into the cave. Screen space, in the window:
   * under the heading, the d-pad and panels.
   */
  private drawGlow(strength: number): void {
    if (strength <= 0) {
      this.glow.setVisible(false);
      this.glowCold.setVisible(false);
      return;
    }
    const breath = 0.5 + 0.5 * Math.sin((this.time.now / 1000) * 3.1);
    const w = Math.min(this.win.w / 3, GLOW_CELLS * TILE * this.scale16);
    const alpha = GLOW_ALPHA * strength * (0.8 + 0.2 * breath);
    // warm, or cold while a clock holds the fire (the two blended as the cold comes and goes)
    for (const [img, k] of [
      [this.glow, 1 - this.frostK],
      [this.glowCold, this.frostK],
    ] as const)
      img
        .setVisible(k > 0)
        .setPosition(Math.ceil(this.win.x), this.win.y)
        .setDisplaySize(w, this.win.h)
        .setAlpha(alpha * k);
  }

  /**
   * The edge glow's gradient: orange at the edge, red, its alpha falling as (1 − x)²; and its
   * cold one (GLOW_COLD_TEX): pale ice at the edge, deep blue further in.
   */
  private makeGlowTexture(): void {
    this.makeGlowGradient(GLOW_TEX, [255, 74, 28], [196, 34, 28]);
    this.makeGlowGradient(GLOW_COLD_TEX, [190, 236, 255], [60, 130, 220]);
  }

  private makeGlowGradient(
    key: string,
    [r0, g0, b0]: [number, number, number],
    [r1, g1, b1]: [number, number, number],
  ): void {
    if (this.textures.exists(key)) return;
    const w = 64;
    const tex = this.textures.createCanvas(key, w, 4)!;
    tex.setFilter(Phaser.Textures.FilterMode.LINEAR);
    const ctx = tex.getContext();
    const grad = ctx.createLinearGradient(0, 0, w, 0);
    for (let i = 0; i <= 8; i++) {
      const x = i / 8;
      const k = (1 - x) * (1 - x);
      // the edge's colour at the very edge, the deeper one further in
      const t = Math.min(1, x * 3);
      const r = Math.round(r0 + (r1 - r0) * t);
      const g = Math.round(g0 + (g1 - g0) * t);
      const b = Math.round(b0 + (b1 - b0) * t);
      grad.addColorStop(x, `rgba(${r}, ${g}, ${b}, ${k.toFixed(3)})`);
    }
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, 4);
    tex.refresh();
  }

  /**
   * An image for each thing in the zone (barrel, key, door): `cols` columns from its left edge;
   * the ones left behind the fire gone.
   */
  private syncBlocks(cols: number): void {
    const from = Math.floor(this.zoneLeft) - 1;
    for (const [k, img] of this.blocks)
      if (Number(k.split(',')[0]) < from - 2) {
        img.destroy();
        this.blocks.delete(k);
      }
    this.sunk?.dropBefore(from - 2);
    for (let x = from; x < from + cols + 2; x++)
      for (let y = 0; y < ROWS; y++) {
        const thing = this.run.thing(x, y);
        if (thing && !this.blocks.has(`${x},${y}`)) {
          const img = this.sprite(x * TILE, y * TILE, THING_TEX[thing]);
          this.world.addAt(img, this.world.getIndex(this.player));
          this.blocks.set(`${x},${y}`, img);
        }
      }
  }

  /**
   * Beside the time: while the fire stands still, a clock and the seconds left; then the keys
   * carried, an icon each, or one icon and "×N" when they do not fit before the record.
   */
  private drawHud(r: Run): void {
    const size = px(HUD_ICON);
    const gap = px(4);
    let x = this.timeText.x + this.timeText.width + px(16);
    const still = r.stillMs;
    this.stillIcon.setVisible(still > 0);
    this.stillText.setVisible(still > 0);
    if (still > 0) {
      this.stillIcon.setPosition(x, px(20)).setDisplaySize(size, size);
      x += size + gap;
      this.stillText.setText(`${Math.ceil(still / 1000)}`).setX(x);
      x += this.stillText.width + px(12);
    }
    const room =
      // the record, else the heading's buttons (the record's place is just left of them)
      (this.bestText.text ? this.bestText.x - this.bestText.width : this.bestText.x + px(8)) -
      px(12) -
      x;
    const fits = r.keys * (size + gap) <= room;
    const shown = r.keys === 0 ? 0 : fits ? r.keys : 1;
    while (this.keyIcons.length < shown)
      this.keyIcons.push(this.add.image(0, px(20), 'KEY').setOrigin(0, 0.5).setDepth(6));
    this.keyIcons.forEach((icon, i) =>
      icon
        .setVisible(i < shown)
        .setDisplaySize(size, size)
        .setPosition(x + i * (size + gap), px(20)),
    );
    this.keysText.setText(shown === 1 && r.keys > 1 ? `×${r.keys}` : '').setX(x + size + gap);
  }

  /** A key picked or a door opened: its image goes once the player is on its cell. */
  private takeThing(at: arcade.Pos): void {
    const k = `${at.x},${at.y}`;
    const img = this.blocks.get(k);
    this.blocks.delete(k);
    this.time.delayedCall(MOVE_MS, () => img?.destroy());
  }

  /**
   * The run over: the player's best kept in the save; a run that may enter the arcade's ranking
   * sent (records/arcadeSend.ts); the end screen (the cause, the time, the record, the place),
   * its buttons Play again / Ranking / Menu.
   */
  private gameOver(): void {
    const r = this.run;
    statsGame(false);
    // the d-pad goes (its finger let go): the end screen has its buttons
    this.dpad?.destroy();
    this.dpad = null;
    setDebug({ dpad: null });
    const ms = r.elapsedMs;
    const before = app.data.arcade?.best ?? 0;
    const best = ms > before;
    if (best) app.data.arcade = { best: ms, at: Date.now() };
    // the run counted in the anonymous statistics (nothing while opted out), saved with the best
    statsArcadeRun(arcadeRunEnd(r));
    app.persist();
    // the run's achievements, their toasts over the end screen (none during the run)
    app.earn(arcadeEarned({ cause: r.cause, ms, allKeys: this.allKeys, edge: this.edge }));
    const submission = arcadeSubmission(
      app.data,
      { text: arcade.formatArcadeRun(r), ticks: r.tick, ms },
      before,
      this.board,
    );
    this.player.setAlpha(0.45);
    const width = this.panelWidth();
    // the box's lines and buttons top to bottom, each with the gap under it
    const parts: [Phaser.GameObjects.Text, number][] = [];
    const line = (text: string, size: number, color: string, gap: number) => {
      const o = this.panelLine(width, text, size, color);
      parts.push([o, px(gap)]);
      return o;
    };
    line(t(CAUSE[r.cause ?? 'red']), 24, '#ff8080', 6);
    line(formatTime(ms), 20, COLORS.accent, 4);
    line(
      best ? t('arcadeNewBest') : t('arcadeBest', { time: formatTime(app.data.arcade?.best ?? 0) }),
      12,
      best ? COLORS.accent : COLORS.dim,
      4,
    );
    // the run's place, or that it waits for a connection: filled in once known
    const status = line('', 11, COLORS.text, 10);
    const again = () => this.start();
    const ranking = () => this.openRanking();
    // the main menu (the arcade left)
    const menu = () => this.scene.start('Menu');
    const buttons = [
      makeButton(this, 0, 0, t('arcadeAgain'), again, 14),
      makeButton(this, 0, 0, t('arcadeRanking'), ranking, 12),
      makeButton(this, 0, 0, t('menu'), menu, 12),
    ];
    const presses = [again, ranking, menu];
    // the run as text (seed and moves), to send for a bug: the button, or C (debugging only)
    if (this.debug) {
      const text = arcade.formatArcadeRun(r);
      const copyIt = () => void copyToClipboard(text, copy);
      const copy = makeButton(this, 0, 0, 'Copy (C)', copyIt, 10);
      buttons.push(copy);
      presses.push(copyIt);
    }
    sameWidth(buttons.slice(0, 3));
    for (const b of buttons) parts.push([b.setOrigin(0.5, 0), px(6)]);
    // stacked again once the status line is filled in
    const { box, stack } = this.makePanel(width, parts);
    this.over = box;
    // the keyboard among its buttons, as on the menu: Play again focused at once
    const ids = ['arcadeAgain', 'arcadeRanking', 'arcadeMenu', 'arcadeCopy'];
    this.overFocus = new KeyFocus(
      buttons.map((button, i) => ({ id: ids[i]!, button, press: presses[i]! })),
      'arcadeAgain',
    );
    this.layout();
    const report = (o: ArcadeSendOutcome) =>
      setDebug({
        arcadeOver: {
          cause: r.cause,
          ms,
          best,
          sent: o.sent,
          rank: o.sent === 'ranked' ? o.rank : null,
        },
      });
    if (!submission) {
      report({ sent: 'none' });
      return;
    }
    void sendArcadeRun(submission).then((o) => {
      // ranked: the board again (the next sending decides on it)
      if (o.sent === 'ranked') void this.fetchBoard();
      // a new run started meanwhile, or the scene left: nothing more to show
      if (this.run !== r || this.over !== box || !status.active) return;
      status.setText(
        o.sent === 'ranked'
          ? t('arcadeRank', { n: o.rank })
          : o.sent === 'queued'
            ? t('arcadeQueued')
            : o.sent === 'later'
              ? t('arcadeLater')
              : o.sent === 'outdated'
                ? t('arcadeOutdated')
                : '',
      );
      stack();
      this.placeCentred();
      report(o);
    });
  }

  /** The arcade's ranking (its own screen; back here with its Back button). */
  private openRanking(): void {
    if (this.scene.manager.keys['ArcadeRanking'])
      this.scene.start('ArcadeRanking', { from: 'Arcade' });
  }

  /** The run so far as text, to the clipboard (else to the console); said in a notice. */
  private async copyRun(): Promise<void> {
    const text = arcade.formatArcadeRun(this.run);
    try {
      await navigator.clipboard.writeText(text);
      showNotice(`Run copied (seed ${this.run.seed})`);
    } catch {
      console.log(text);
      showNotice('Copy refused: the run is in the console');
    }
  }

  /** The rock's art and its shadow's, made once, and smoothed like the other sprites. */
  private makeRockTexture(): void {
    if (this.textures.exists(ROCK_TEX)) return;
    const paint = (
      key: string,
      rows: readonly string[],
      top: number,
      pick: (ch: string) => [number, number] | undefined,
    ) => {
      const data = new Uint8Array(TILE * TILE * 4);
      rows.forEach((row, y) =>
        [...row].forEach((ch, x) => {
          const c = pick(ch);
          if (!c) return;
          const [rgb, a] = c;
          data.set(
            [(rgb >> 16) & 0xff, (rgb >> 8) & 0xff, rgb & 0xff, a],
            ((top + y) * TILE + x) * 4,
          );
        }),
      );
      const art: Rgba = { w: TILE, h: TILE, data };
      addPixels(this.textures, key, art, false, false);
      addPixels(this.textures, smoothKey(key, true), smoothSprite(art));
    };
    paint(ROCK_TEX, ROCK_ART, 0, (ch) => {
      const c = ROCK_COLORS[ch];
      return c === undefined ? undefined : [c, 255];
    });
    paint(ROCK_SHADOW_TEX, ROCK_SHADOW_ART, ROCK_SHADOW_Y, (ch) =>
      ch === '#' ? [ROCK_SHADOW.rgb, ROCK_SHADOW.alpha] : undefined,
    );
  }
}
