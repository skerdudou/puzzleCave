import Phaser from 'phaser';
import { arcade, type Dir } from '@puzzlecave/core';
import { app } from '../app';
import { ArcadeClock, type CountStep } from '../arcadeClock';
import { ArcadeInput } from '../arcadeInput';
import { setDebug } from '../debug';
import { formatTime } from '../format';
import { t, type MessageKey } from '../i18n';
import { onSceneKeyDown } from '../input/sceneKeys';
import { syncMusic } from '../music';
import { showNotice } from '../notice';
import { PREVIEW } from '../preview';
import { fetchArcadeBoard, type ArcadeBoardRow } from '../records/arcadeApi';
import { arcadeSubmission, sendArcadeRun, type ArcadeSendOutcome } from '../records/arcadeSend';
import { ArcadeFire, FIRE_SLIDE } from '../render/arcadeFire';
import { ArcadePages } from '../render/arcadePages';
import { playerArt } from '../render/playerArt';
import { SunkBarrels } from '../render/sunkBarrels';
import { SMOOTH_FACTOR, SPRITE_PAD, addPixels, smoothKey, smoothSprite } from '../render/smoothing';
import { type Rgba } from '../render/upscale';
import { playSfx, type Sfx } from '../sfx';
import { statsArcadeRun } from '../stats';
import { arcadeRunEnd } from '../stats/play';
import { isTouchDevice } from '../touch';
import { COLORS, copyToClipboard, makeButton, px, sameWidth, textStyle } from '../ui';

const { ArcadeRun, ROWS, TICK_MS, MOVE_TICKS, BANDS, bandAt, reachAt } = arcade;
type Run = InstanceType<typeof ArcadeRun>;

const TILE = 16;
const MOVE_MS = MOVE_TICKS * TICK_MS;
/** A rock's fall from the top of the screen, its last ms before the impact. */
const FALL_MS = 260;
const ROCK_TEX = 'ARCADE_ROCK';
/** The art of what stands on a cell. */
const THING_TEX: Record<arcade.Thing, string> = { block: 'BLOCK', key: 'KEY', door: 'DOOR' };
const HUD_H = 40;
/** Columns of fire in view behind its front: the view is the fire's, not the player's. */
const BEHIND = 0.5;
/**
 * Columns shown past the reach (darkened: a glimpse of what comes), none at first, PREVIEW_MAX
 * once the cave is at its widest (where the reach stops growing too).
 */
const PREVIEW_MAX = 5;
const PREVIEW_FULL_AT = 170;
const preview = (redX: number): number =>
  PREVIEW_MAX * Math.min(1, Math.max(0, redX / PREVIEW_FULL_AT));
/** The words of each cause of death, on the run's end screen. */
const CAUSE: Record<arcade.DeathCause, MessageKey> = {
  red: 'arcadeCaught',
  water: 'arcadeDrowned',
  rock: 'arcadeCrushed',
};

/** A rock, 16×16 art px: o outline, d dark, m mid, l light. */
const ROCK_ART = [
  '................',
  '.....oooooo.....',
  '...oolllmmmoo...',
  '..olllmmmmmddo..',
  '.ollmmmmmmmmddo.',
  '.olmmmmmmmmmddo.',
  'olmmmlmmmmmmmddo',
  'olmmmmmmmmmdmddo',
  'ommmmmmmmmmmdddo',
  'ommmmmmdmmmmdddo',
  'odmmmmmmmmmddddo',
  '.odmmmmmmmdddddo',
  '.oddmmmmdddddoo.',
  '..oodddddddoo...',
  '....ooooooo.....',
  '................',
];
const ROCK_COLORS: Record<string, number> = {
  o: 0x2a2433,
  d: 0x5b5266,
  m: 0x857b8f,
  l: 0xb3aabb,
};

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
 * faster; water, then falling rocks. The view follows the fire: the player can go no further than
 * its right edge (reachAt, a rule of the run). The run's rules are the core's (arcade/world.ts);
 * this scene only draws it (the fire: ArcadeFire, the terrain: ArcadePages) and feeds it the
 * moves, a tick at a time, after a countdown (ArcadeClock). A run over is the player's best
 * kept in the save, and sent to the arcade's ranking when it may enter it.
 */
export class ArcadeScene extends Phaser.Scene {
  private run!: Run;
  private clock = new ArcadeClock(TICK_MS);
  /** the direction pressed and not yet walked; the ones held (keyboard, finger) */
  private dirs = new ArcadeInput();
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
  private top = 0;
  private viewCols = 0;
  private camX = 0;
  private world!: Phaser.GameObjects.Container;
  private pages: ArcadePages | null = null;
  private fire!: ArcadeFire;
  private blocks = new Map<string, Phaser.GameObjects.Image>();
  /** the barrels sunk in the water (the cell stays drawn as water), their splashes and ripples */
  private sunk: SunkBarrels | null = null;
  private rockImgs = new Map<string, Phaser.GameObjects.Image>();
  private shadows!: Phaser.GameObjects.Graphics;
  private falling!: Phaser.GameObjects.Container;
  private player!: Phaser.GameObjects.Image;
  /** past the furthest column the player may reach: darkened */
  private beyond!: Phaser.GameObjects.Graphics;
  private timeText!: Phaser.GameObjects.Text;
  private keysText!: Phaser.GameObjects.Text;
  private bestText!: Phaser.GameObjects.Text;
  private seedText: Phaser.GameObjects.Text | null = null;
  /** the countdown's number in the middle, and how to play under it */
  private countText!: Phaser.GameObjects.Text;
  private hintText!: Phaser.GameObjects.Text;
  /** the scene's first run (it may take its seed from the address) */
  private firstRun = true;
  private over: Phaser.GameObjects.Container | null = null;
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
    syncMusic(this, app.data.settings.sound, 'music-arcade');
    this.fetchBoard();
    this.start();
    onSceneKeyDown(this, (e) => {
      if (e.key === 'Escape') return void this.scene.start('Menu');
      // C: the run so far as text (its seed and its moves), to send for a bug
      if (this.debug && e.key.toLowerCase() === 'c' && !e.repeat && !e.ctrlKey && !e.metaKey) {
        void this.copyRun();
        return;
      }
      if (this.over) {
        if (!e.repeat && (e.key === 'Enter' || e.key.toLowerCase() === 'r')) this.start();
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
    const blur = () => this.dirs.releaseAll();
    window.addEventListener('keyup', up);
    window.addEventListener('blur', blur);
    // nothing counts while the game is hidden (another app, the screen locked…): no tick, the
    // countdown waits too; the keys held are let go (their release goes unseen)
    const hidden = () => {
      this.clock.hide();
      this.dirs.releaseAll();
    };
    const visible = () => this.clock.show();
    this.game.events.on(Phaser.Core.Events.HIDDEN, hidden);
    this.game.events.on(Phaser.Core.Events.VISIBLE, visible);
    this.events.once('shutdown', () => {
      window.removeEventListener('keyup', up);
      window.removeEventListener('blur', blur);
      this.game.events.off(Phaser.Core.Events.HIDDEN, hidden);
      this.game.events.off(Phaser.Core.Events.VISIBLE, visible);
      this.clock.show();
      this.pages?.destroy();
      this.pages = null;
      setDebug({ arcadeCountdown: null });
    });
    // touch: a joystick where the finger lands; held past a few px, it walks that way
    let origin: { x: number; y: number; id: number } | null = null;
    this.input.on('pointerdown', (p: Phaser.Input.Pointer) => {
      // the run's end has its buttons; before "GO !" the finger only holds a direction
      if (this.over) return;
      origin = { x: p.x, y: p.y, id: p.id };
    });
    this.input.on('pointermove', (p: Phaser.Input.Pointer) => {
      if (!origin || origin.id !== p.id || !p.isDown) return;
      const dx = p.x - origin.x;
      const dy = p.y - origin.y;
      if (Math.hypot(dx, dy) < px(14)) {
        this.dirs.up('finger');
        return;
      }
      const dir: Dir =
        Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'right' : 'left') : dy > 0 ? 'down' : 'up';
      if (this.dirs.holds('finger') !== dir) this.press('finger', dir);
    });
    const release = (p: Phaser.Input.Pointer) => {
      if (origin?.id === p.id) origin = null;
      this.dirs.up('finger');
    };
    this.input.on('pointerup', release);
    this.input.on('pointerupoutside', release);
    const onResize = () => this.layout();
    this.scale.on('resize', onResize);
    this.events.once('shutdown', () => this.scale.off('resize', onResize));
  }

  /** The arcade board in the background (only for a player taking part: it decides the sending). */
  private fetchBoard(): void {
    if (!app.data.ranking?.id) return;
    void fetchArcadeBoard().then((rows) => {
      if (rows) this.board = rows;
    });
  }

  /**
   * A new run, a new seed, its countdown; the first one may come from the page's address
   * (`?seed=123`, debugging only: a run sent for a bug, played again on the same cave).
   */
  private start(): void {
    const asked =
      this.firstRun && this.debug ? Number(new URLSearchParams(location.search).get('seed')) : NaN;
    this.firstRun = false;
    const seed =
      Number.isInteger(asked) && asked > 0
        ? asked >>> 0
        : crypto.getRandomValues(new Uint32Array(1))[0]!;
    this.run = new ArcadeRun(seed);
    this.clock.restart();
    this.dirs.reset();
    this.over?.destroy();
    this.over = null;
    this.visRows = bandAt(0).rows + 2;
    this.pages?.destroy();
    this.children.removeAll(true);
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
    const band = this.add.rectangle(0, 0, 1, 1, COLORS.bg).setOrigin(0).setName('band');
    this.timeText = this.add.text(px(12), px(10), '', textStyle(16, COLORS.accent));
    this.keysText = this.add.text(0, px(12), '', textStyle(12, COLORS.text)).setDepth(6);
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
    this.layout();
    this.face('right');
    this.showCount(3);
    this.draw();
    setDebug({ scene: 'Arcade', arcadeSeed: seed, arcadeOver: null });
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
    this.bestText.setPosition(w - px(12), px(12));
    this.seedText?.setPosition(px(8), h - px(6));
    const cy = this.top + (h - this.top) / 2;
    this.countText.setPosition(w / 2, cy);
    this.hintText.setPosition(w / 2, cy + px(48)).setWordWrapWidth(w - px(32));
    this.over?.setPosition(w / 2, cy);
    this.zoomTo(this.visRows);
  }

  /**
   * The zoom for `rows` rows in view (the open band and its two walls), and the fire's BEHIND
   * columns plus the reach ahead of it (growing with the cave), whichever is tighter (a wider
   * screen shows more, darkened, past the reach). Any zoom, not a whole number of device pixels a
   * cell: the view eases out smoothly (the art is smoothed anyway). The strip's middle row in the
   * middle of the space under the heading.
   */
  private zoomTo(rows: number): void {
    const w = this.scale.width;
    const h = this.scale.height;
    const wide = BEHIND + reachAt(this.run.redX) + preview(this.run.redX);
    const zoom = Math.min((h - this.top) / (rows * TILE), w / (wide * TILE));
    this.scale16 = Math.max(1 / TILE, zoom);
    this.viewCols = Math.ceil(w / (TILE * this.scale16)) + 1;
    this.world.setScale(this.scale16);
    this.worldY = this.top + (h - this.top) / 2 - (ROWS * TILE * this.scale16) / 2;
  }

  /** The rows to show: the widest band in view, its walls included. */
  private rowsInView(): number {
    // up to the reach's edge, not the screen's: the screen's width follows the zoom, and the
    // zoom following it back made the view breathe a pixel up and down
    const edge = this.run.redX + reachAt(this.run.redX);
    let rows = 0;
    for (let x = Math.floor(this.camX); x <= edge; x += 4) rows = Math.max(rows, bandAt(x).rows);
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

  /** Direction `dir` pressed by `id` (a key's code, or the finger). */
  private press(id: string, dir: Dir): void {
    this.dirs.down(id, dir, this.clock.live);
    this.tryMove();
  }

  /** The move pressed, else the one held, if the run allows a move now. */
  private tryMove(): void {
    if (!this.clock.live || !this.run.canMove()) return;
    const move = this.dirs.take();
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
    const shown = this.clock.frame(delta, this.run.status === 'playing');
    if (shown !== null) this.showCount(shown);
    else if (this.clock.step === null && this.countText.visible) this.showCount(null);
    while (this.run.status === 'playing' && this.clock.takeTick()) {
      this.tryMove();
      this.handle(this.run.advance());
    }
    // the cave opens wider ahead: the view eases out to show it all (about a second)
    const rows = this.rowsInView();
    this.visRows += (rows - this.visRows) * Math.min(1, delta / 400);
    // every frame: the reach grows with the fire too
    this.zoomTo(this.visRows);
    this.draw();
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
          sound = 'key';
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
            const img = this.sprite(e.at.x * TILE, e.at.y * TILE, ROCK_TEX);
            this.world.addAt(img, this.world.getIndex(this.player));
            this.rockImgs.set(`${e.at.x},${e.at.y}`, img);
          } else if (this.run.cause === 'rock')
            // on the player: the rock over them
            this.world.add(this.sprite(e.at.x * TILE, e.at.y * TILE, ROCK_TEX));
          sound = 'bump';
          break;
        case 'rockBroke': {
          const k = `${e.at.x},${e.at.y}`;
          this.rockImgs.get(k)?.destroy();
          this.rockImgs.delete(k);
          this.crumble(e.at.x, e.at.y);
          break;
        }
        case 'died': {
          sound = e.cause === 'water' ? 'drown' : 'fail';
          // the run's end, unless another run started meanwhile (R pressed while drowning)
          const run = this.run;
          this.time.delayedCall(e.cause === 'water' ? MOVE_MS : 0, () => {
            if (this.run === run) this.gameOver();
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
      const bit = this.add.rectangle(x * TILE + 8, y * TILE + 8, 2, 2, n % 2 ? 0x857b8f : 0x5b5266);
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

  private draw(): void {
    const r = this.run;
    const cell = TILE * this.scale16;
    // the view goes with the fire, smoothly between ticks (where the fire will be, part way)
    const ahead = r.status === 'playing' ? (arcade.redSpeed(r.seconds) * this.clock.acc) / 1000 : 0;
    const redNow = r.redX + ahead;
    this.camX = redNow - BEHIND;
    // not rounded: with any zoom, a rounded offset moves against the cells by a pixel
    this.world.setPosition(-this.camX * cell, this.worldY);
    this.pages?.draw(this.camX, this.viewCols);
    this.syncBlocks();
    // the player's sprite where the run has the player, once its slide is over
    if (!this.tweens.isTweening(this.player))
      this.player.setPosition(r.player.x * TILE, r.player.y * TILE);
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
    // past the reach: darkened, its edge marked
    const edge = r.limitX * TILE;
    const end = (this.camX + this.viewCols + 1) * TILE;
    this.beyond.clear();
    if (edge < end)
      this.beyond
        .fillStyle(0x000000, 0.55)
        .fillRect(edge, 0, end - edge, ROWS * TILE)
        .fillStyle(0xffffff, 0.12)
        .fillRect(edge, 0, 1, ROWS * TILE);
    // during the countdown the flames slide in from the screen's left edge, in place at "GO !"
    // (drawn only: the run's fire has not moved)
    const slide = FIRE_SLIDE * (1 - easeOut(this.clock.progress));
    this.fire.draw(redNow * TILE - slide, (this.camX - 1) * TILE);
    this.timeText.setText(formatTime(r.elapsedMs));
    // the keys carried, beside the time (none: nothing shown)
    this.keysText
      .setText(r.keys ? `${t('keys')} ${r.keys}` : '')
      .setX(this.timeText.x + this.timeText.width + px(16));
    const best = app.data.arcade?.best ?? 0;
    this.bestText.setText(best ? t('arcadeBest', { time: formatTime(best) }) : '');
    setDebug({
      arcade: {
        tick: r.tick,
        redX: r.redX,
        player: r.player,
        limitX: r.limitX,
        zoom: this.scale16,
      },
    });
  }

  /** An image for each thing in view (barrel, key, door); the ones left behind gone. */
  private syncBlocks(): void {
    const from = Math.floor(this.camX) - 1;
    for (const [k, img] of this.blocks)
      if (Number(k.split(',')[0]) < from - 2) {
        img.destroy();
        this.blocks.delete(k);
      }
    this.sunk?.dropBefore(from - 2);
    for (let x = from; x < from + this.viewCols + 2; x++)
      for (let y = 0; y < ROWS; y++) {
        const thing = this.run.thing(x, y);
        if (thing && !this.blocks.has(`${x},${y}`)) {
          const img = this.sprite(x * TILE, y * TILE, THING_TEX[thing]);
          this.world.addAt(img, this.world.getIndex(this.player));
          this.blocks.set(`${x},${y}`, img);
        }
      }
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
    const ms = r.elapsedMs;
    const before = app.data.arcade?.best ?? 0;
    const best = ms > before;
    if (best) app.data.arcade = { best: ms, at: Date.now() };
    // the run counted in the anonymous statistics (nothing while opted out), saved with the best
    statsArcadeRun(arcadeRunEnd(r));
    app.persist();
    const submission = arcadeSubmission(
      app.data,
      { text: arcade.formatArcadeRun(r), ticks: r.tick, ms },
      before,
      this.board,
    );
    this.player.setAlpha(0.45);
    const width = Math.min(this.scale.width - px(24), px(300));
    // the box's lines and buttons top to bottom, each with the gap under it
    const parts: [Phaser.GameObjects.Text, number][] = [];
    const line = (text: string, size: number, color: string, gap: number) => {
      const o = this.add
        .text(0, 0, text, { ...textStyle(size, color), align: 'center' })
        .setOrigin(0.5, 0)
        .setWordWrapWidth(width - px(16));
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
    const menu = () => this.scene.start('Menu');
    const buttons = [
      makeButton(this, 0, 0, t('arcadeAgain'), again, 14),
      makeButton(this, 0, 0, t('arcadeRanking'), ranking, 12),
      makeButton(this, 0, 0, t('menu'), menu, 12),
    ];
    // the run as text (seed and moves), to send for a bug: the button, or C (debugging only)
    if (this.debug) {
      const text = arcade.formatArcadeRun(r);
      const copy = makeButton(
        this,
        0,
        0,
        'Copy (C)',
        () => {
          void copyToClipboard(text, copy);
        },
        10,
      );
      buttons.push(copy);
    }
    sameWidth(buttons.slice(0, 3));
    for (const b of buttons) parts.push([b.setOrigin(0.5, 0), px(6)]);
    const bg = this.add.rectangle(0, 0, width, 1, 0x000000, 0.75).setOrigin(0.5, 0);
    const box = this.add.container(0, 0, [bg, ...parts.map(([o]) => o)]).setDepth(10);
    // stacked, the box's middle at its container's place (the middle of the space under the
    // heading); again once the status line is filled in (it may take two lines)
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
    this.over = box;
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
      if (o.sent === 'ranked') this.fetchBoard();
      // a new run started meanwhile, or the scene left: nothing more to show
      if (this.run !== r || this.over !== box || !status.active) return;
      status.setText(
        o.sent === 'ranked'
          ? t('arcadeRank', { n: o.rank })
          : o.sent === 'queued'
            ? t('arcadeQueued')
            : '',
      );
      stack();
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

  /** The rock's art, made once, and smoothed like the other sprites. */
  private makeRockTexture(): void {
    if (this.textures.exists(ROCK_TEX)) return;
    const data = new Uint8Array(TILE * TILE * 4);
    ROCK_ART.forEach((row, y) =>
      [...row].forEach((ch, x) => {
        const c = ROCK_COLORS[ch];
        if (c === undefined) return;
        data.set([(c >> 16) & 0xff, (c >> 8) & 0xff, c & 0xff, 255], (y * TILE + x) * 4);
      }),
    );
    const art: Rgba = { w: TILE, h: TILE, data };
    addPixels(this.textures, ROCK_TEX, art, false, false);
    addPixels(this.textures, smoothKey(ROCK_TEX, true), smoothSprite(art));
  }
}
