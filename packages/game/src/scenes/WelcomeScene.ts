import Phaser from 'phaser';
import { app } from '../app';
import { cloud, connectFailureMessage } from '../cloud';
import { setDebug } from '../debug';
import { t } from '../i18n';
import { onSceneKeyDown } from '../input/sceneKeys';
import { syncMusic } from '../music';
import { showNotice } from '../notice';
import { RANKING_CHOICES, type RankingChoice } from '../records/identity';
import { chooseRanking } from '../records/rankingSync';
import { TrigramEntry } from '../render/TrigramEntry';
import { setStatsEnabled } from '../stats';
import {
  COLORS,
  KeyFocus,
  checkbox,
  dpr,
  makeButton,
  px,
  radio,
  setButtonSelected,
  textStyle,
  type Focusable,
} from '../ui';

/** A button of a column: its id, its words, what it does, and whether it is the choice made. */
type Item = [id: string, text: string, press: () => void, selected: boolean];

/** The screen Play or Arcade was pressed for: it follows the welcome. */
export type WelcomeNext = 'Select' | 'Arcade';

/**
 * Where the welcome is: the save (a new game here, or the player's game from Google Drive), the
 * wait for Drive's first sync, or the questions (the ranking and the statistics).
 */
export type WelcomeStep = 'save' | 'waiting' | 'questions';

/**
 * The welcome screen, shown once per player (src/welcome.ts) at their first Play or Arcade, before
 * that screen (Escape or Back: the menu, nothing applied), in two steps
 * (docs/superpowers/specs/2026-12-07-ranking-id-design.md › Revision: the welcome screen in two
 * steps):
 *
 * 1. The save, where the build and the device have the cloud save: a new game on this device, or
 *    the player's game from Google Drive (connected from that tap, then its first sync awaited).
 * 2. The questions, unless the save answered them (Drive brought a save welcomed on another
 *    device: the game then opens with its choices, nothing asked or applied): how the player
 *    takes part in the rankings (their initials, anonymously or not at all; anonymous at first,
 *    or what they already chose in the options) and the anonymous statistics (as they are now), then "Let's go".
 *
 * A device already connected (or without the cloud) starts at the questions. The cloud's sync may
 * still bring another device's welcome while they show: the game then opens, nothing applied.
 * Everything can be changed later in the options.
 */
export class WelcomeScene extends Phaser.Scene {
  private step: WelcomeStep = 'questions';
  private ranking: RankingChoice = 'anonymous';
  /** the initials chosen here, or already in the options */
  private trigram: string | undefined;
  private stats = true;
  private entry: TrigramEntry | null = null;
  private focus: KeyFocus | null = null;
  /** the button the keyboard was on when the initials' entry opened */
  private focusBeforeEntry: string | null = null;
  /** button centres, device px, for the e2e tests */
  private buttons: Record<string, [number, number]> = {};
  /** the screen that follows */
  private next: WelcomeNext = 'Select';
  /** on the way out: a second "Let's go" (a double tap, a repeated key) does nothing */
  private leaving = false;
  /** what the waiting step waits for: the connection asked in step 1, or the launch sync */
  private waitingFor: 'connect' | 'sync' | null = null;

  constructor() {
    super('Welcome');
  }

  init(data: { next?: WelcomeNext }): void {
    this.next = data.next ?? 'Select';
  }

  create(): void {
    this.leaving = false;
    const c = cloud;
    // a device already connected (before its first welcome: connected from the menu of an older
    // version) waits for its launch sync, which may bring this player's welcome from another
    // device (then the game); once it settles otherwise, the questions
    this.waitingFor = c?.connected && c.status === 'syncing' ? 'sync' : null;
    this.step = !c
      ? 'questions'
      : !c.connected
        ? 'save'
        : this.waitingFor
          ? 'waiting'
          : 'questions';
    this.ranking = app.data.ranking?.choice ?? 'anonymous';
    this.trigram = this.ranking === 'initials' ? app.data.trigram : undefined;
    this.stats = app.data.stats?.id !== null;
    this.entry = null;
    this.focus = null;
    this.layout();
    onSceneKeyDown(this, (e) => this.onKey(e));
    // on a resize, the initials' entry stays open with the letters typed so far
    const onResize = () => (this.entry ? this.openTrigram(this.entry.trigram) : this.layout());
    this.scale.on('resize', onResize);
    this.events.once('shutdown', () => this.scale.off('resize', onResize));
    // the cloud's sync may bring this player's welcome from another device
    if (c) {
      const off = c.onChange(() => {
        if (app.data.welcomed !== undefined) return this.toGame();
        if (this.waitingFor === 'sync' && this.step === 'waiting' && c.status !== 'syncing') {
          this.waitingFor = null;
          this.step = 'questions';
          this.layout(null);
        }
      });
      this.events.once('shutdown', off);
    }
    syncMusic(this, app.data.settings.sound, 'music-menu');
  }

  /** Clears the screen, keeping nothing but the camera. */
  private clear(): void {
    this.entry?.destroy();
    this.entry = null;
    this.children.removeAll(true);
    this.buttons = {};
  }

  /**
   * Draws the current step, centred on its height: in one column; else, too tall for the screen,
   * in two (the statistics right of the ranking); else with tighter gaps; the first of these
   * that fits, or the shortest.
   */
  private layout(focused = this.focus?.focused?.id ?? null): void {
    const h = this.scale.height;
    const room = h - px(16);
    const shapes = [
      { twoColumns: false, tight: false },
      { twoColumns: true, tight: false },
      { twoColumns: true, tight: true },
      { twoColumns: false, tight: true },
    ];
    let best: { shape: (typeof shapes)[number]; height: number } | null = null;
    for (const shape of shapes) {
      const { height, overflow } = this.build(0, shape.twoColumns, shape.tight);
      if (overflow) continue;
      if (!best || height < best.height) best = { shape, height };
      if (height <= room) {
        best = { shape, height };
        break;
      }
    }
    const { shape, height } = best ?? { shape: shapes[0]!, height: 0 };
    const top = Math.max(px(8), Math.round((h - height) / 2));
    this.build(top, shape.twoColumns, shape.tight, focused);
  }

  /**
   * Builds the current step from `top` down (in one column, or `twoColumns`; `tight`: smaller
   * gaps); returns its height, and whether a button is wider than its column even at the
   * smallest size. The keyboard's focus goes back to `focused`.
   */
  private build(
    top: number,
    twoColumns: boolean,
    tight: boolean,
    focused: string | null = null,
  ): { height: number; overflow: boolean } {
    this.clear();
    // the gap between two blocks
    const gap = px(tight ? 8 : 16);
    const w = this.scale.width;
    const cx = w / 2;
    const focusables: Focusable[] = [];
    const columnW = twoColumns && this.step === 'questions' ? w / 2 : w;
    const room = Math.min(columnW - px(16), px(440));
    let overflow = false;
    let y = top;

    const title = this.add
      .text(cx, y, t('welcomeTitle'), {
        ...textStyle(16, COLORS.accent),
        align: 'center',
        wordWrap: { width: Math.min(w - px(16), px(600)) },
      })
      .setOrigin(0.5, 0);
    y = title.getBounds().bottom + gap;

    const label = (x: number, at: number, text: string, size = 13) =>
      this.add
        .text(x, at, text, {
          ...textStyle(size, COLORS.dim),
          align: 'center',
          wordWrap: { width: room },
        })
        .setOrigin(0.5, 0);
    // a column of buttons, all as wide as the widest, their words on the left (the choice made
    // in the accent colour); a little smaller when they do not fit the column, down to `min`;
    // `wrap`: then on two lines, centred
    const column = (x: number, at: number, items: Item[], min = 10, wrap = false): number => {
      let size = 14;
      const made = (s: number) =>
        items.map(([id, text, press, selected]) => {
          const b = makeButton(this, x, 0, text, press, s);
          setButtonSelected(b, selected);
          return { id, b, press };
        });
      let bs = made(size);
      const widest = () => Math.max(...bs.map(({ b }) => b.width));
      while (size > min && widest() > room) {
        for (const { b } of bs) b.destroy();
        bs = made(--size);
      }
      if (wrap && widest() > room)
        for (const { b } of bs) {
          const p = b.padding;
          b.setAlign('center').setWordWrapWidth(room - p.left! - p.right!);
        }
      const width = widest();
      if (width > room) overflow = true;
      for (const { id, b, press } of bs) {
        const p = b.padding;
        b.setPadding(p.left!, p.top!, p.right! + width - b.width, p.bottom!);
        b.setY(at + b.height / 2);
        at += b.height + px(4);
        this.buttons[id] = [b.x, b.y];
        focusables.push({ id, button: b, press });
      }
      return at - px(4);
    };

    if (this.step === 'save') {
      y = column(
        cx,
        y,
        [
          // this device's save already has progress: kept, not a new game
          [
            'newGame',
            t(Object.keys(app.data.levels).length > 0 ? 'welcomeContinueGame' : 'welcomeNewGame'),
            () => this.newGame(),
            false,
          ],
          ['driveGame', t('welcomeDriveGame'), () => this.fromDrive(), false],
        ],
        12,
        true,
      );
    } else if (this.step === 'waiting') {
      y = label(cx, y, t('welcomeWaiting'), 14).getBounds().bottom + gap;
      // a way on without waiting: this device's save, here
      y = column(
        cx,
        y,
        [['continueHere', t('welcomeContinueHere'), () => this.continueHere(), false]],
        12,
        true,
      );
    } else {
      // the ranking: the initials row shows them once chosen
      const ranking = (x: number, at: number): number => {
        at = label(x, at, t('rankingJoin')).getBounds().bottom + px(6);
        return column(
          x,
          at,
          RANKING_CHOICES.map(([id, choice, key]): Item => {
            const words =
              choice === 'initials' && this.trigram
                ? t('labelValue', { label: t(key), value: this.trigram })
                : t(key);
            const press = () => (choice === 'initials' ? this.openTrigram() : this.pick(choice));
            const on = this.ranking === choice;
            return [id, radio(on, words), press, on];
          }),
        );
      };
      const stats = (x: number, at: number): number => {
        at = column(x, at, [
          [
            'stats',
            checkbox(this.stats, t('stats')),
            () => {
              this.stats = !this.stats;
              this.layout();
            },
            false,
          ],
        ]);
        return label(x, at + px(4), t('statsHelp')).getBounds().bottom;
      };

      if (twoColumns) {
        const left = ranking(w / 4, y);
        const right = stats((3 * w) / 4, y);
        y = Math.max(left, right) + gap;
      } else {
        y = stats(cx, ranking(cx, y) + gap) + gap;
      }

      const later = this.add
        .text(cx, y, t('welcomeLater'), {
          ...textStyle(12, COLORS.dim),
          align: 'center',
          wordWrap: { width: Math.min(w - px(16), px(440)) },
        })
        .setOrigin(0.5, 0);
      y = later.getBounds().bottom + px(tight ? 6 : 10);
      const go = makeButton(this, cx, y, t('welcomeGo'), () => this.go(), 16);
      go.setY(y + go.height / 2);
      this.buttons.go = [go.x, go.y];
      focusables.push({ id: 'go', button: go, press: () => this.go() });
      y += go.height;
    }

    this.focus = new KeyFocus(focusables, focused, (item) => setDebug({ focus: item.id }));
    this.publish(false);
    return { height: y - top, overflow };
  }

  /** Step 1: a new game on this device, then the questions. */
  private newGame(): void {
    if (this.step !== 'save' || this.leaving) return;
    this.step = 'questions';
    this.layout(null);
  }

  /**
   * Step 1: the player's game from Google Drive. Connected from this tap, then the first sync
   * awaited: a save welcomed on another device opens the game (its choices kept, nothing asked);
   * else the questions. A connection that fails (or is cancelled), or whose first sync does not
   * end synced (offline, a timeout, an access to renew, a newer version needed, the conflicts
   * refused), says so and is undone: the questions follow with this device's save staying here
   * (answered now, they would be newer than the Drive's and replace them at a later sync).
   */
  private fromDrive(): void {
    const c = cloud;
    if (!c || this.step !== 'save' || this.leaving) return;
    this.step = 'waiting';
    this.waitingFor = 'connect';
    this.layout(null);
    void c
      .connect()
      .then(
        () => ({ synced: c.status === 'synced', failure: undefined as unknown }),
        (e: unknown) => ({ synced: false, failure: e }),
      )
      .then(({ synced, failure }) => {
        // the player went on here meanwhile: the connection that ended since is undone
        if (this.waitingFor !== 'connect') {
          if (c.connected) void c.disconnect();
          return;
        }
        if (this.leaving) return;
        this.waitingFor = null;
        if (app.data.welcomed !== undefined) return this.toGame();
        if (!synced) {
          showNotice(t(connectFailureMessage(failure)), '#ff8080');
          if (c.connected) void c.disconnect();
        }
        this.step = 'questions';
        this.layout(null);
      });
  }

  /**
   * While waiting: on without Drive. The connection is undone (now, or once the one under way
   * ends), and the questions follow with this device's save.
   */
  private continueHere(): void {
    const c = cloud;
    if (!c || this.step !== 'waiting' || this.leaving) return;
    const connecting = this.waitingFor === 'connect';
    this.waitingFor = null;
    if (!connecting && c.connected) void c.disconnect();
    this.step = 'questions';
    this.layout(null);
  }

  /** The ranking choice, but the initials (they open the entry first). */
  private pick(choice: RankingChoice): void {
    this.ranking = choice;
    this.layout();
  }

  /**
   * The initials, on the whole screen, from `start` (the ones chosen here, else AAA); confirmed,
   * the ranking is signed with them.
   */
  private openTrigram(start = this.trigram ?? 'AAA'): void {
    if (!this.entry) this.focusBeforeEntry = this.focus?.focused?.id ?? null;
    this.clear();
    this.focus = null;
    const entry = new TrigramEntry(
      this,
      this.scale.width / 2,
      0,
      start,
      1,
      (trigram) => {
        this.trigram = trigram;
        this.ranking = 'initials';
        this.closeTrigram();
      },
      () => this.closeTrigram(),
    );
    const offset = Math.max(px(8), Math.round((this.scale.height - entry.height) / 2));
    for (const o of entry.objects) {
      const text = o as Phaser.GameObjects.Text;
      text.setY(text.y + offset);
    }
    this.entry = entry;
    this.publish(true);
  }

  /** Back to the choices, the keyboard on the button it was on (the initials' row). */
  private closeTrigram(): void {
    this.entry?.destroy();
    this.entry = null;
    this.layout(this.focusBeforeEntry);
  }

  private onKey(e: KeyboardEvent): void {
    if (this.leaving) return;
    if (this.entry) {
      this.entry.key(e);
      return;
    }
    if (e.key === 'Escape') return this.toMenu();
    this.focus?.key(e);
  }

  /**
   * Back to the menu, once, nothing applied: the next Play asks again. A connection to Drive under
   * way is undone once it ends (fromDrive).
   */
  private toMenu(): void {
    if (this.leaving) return;
    this.leaving = true;
    this.waitingFor = null;
    this.scene.start('Menu');
  }

  /** On to the screen asked for, once. */
  private toGame(): void {
    if (this.leaving) return;
    this.leaving = true;
    this.scene.start(this.next);
  }

  /**
   * "Let's go": the choices applied and saved, then the game. The statistics change only if the
   * box was changed. Once only; and nothing applied if the welcome has been done meanwhile (on
   * another device, brought by the cloud sync).
   */
  private go(): void {
    if (this.leaving || this.step !== 'questions') return;
    if (app.data.welcomed !== undefined) return this.toGame();
    const now = Date.now();
    chooseRanking(
      app.data,
      this.ranking,
      this.ranking === 'initials' ? this.trigram : undefined,
      now,
    );
    const statsOn = app.data.stats?.id !== null;
    if (this.stats !== statsOn) setStatsEnabled(this.stats);
    app.data.welcomed = now;
    app.persist();
    this.toGame();
  }

  /** the last screen drawn, for the tests (an earlier one's report is dropped) */
  private drawn = 0;

  /**
   * What the e2e tests read: the step, the choices, and the buttons' centres in CSS px. Phaser
   * hit-tests objects only once its next pre-update has taken them in, so the screen is reported
   * once drawn after that: a click the tests make then lands on its buttons.
   */
  private publish(trigramOpen: boolean): void {
    const buttons: Record<string, [number, number]> = {};
    for (const [id, [x, y]] of Object.entries(this.buttons)) buttons[id] = [x / dpr(), y / dpr()];
    const report = {
      scene: 'Welcome',
      buttons,
      trigramOpen,
      welcomeStep: this.step,
      welcomeRanking: this.ranking,
      welcomeStats: this.stats,
    };
    const drawn = ++this.drawn;
    this.events.once(Phaser.Scenes.Events.PRE_UPDATE, () =>
      this.events.once(Phaser.Scenes.Events.RENDER, () => {
        if (drawn === this.drawn && !this.leaving) setDebug(report);
      }),
    );
  }
}
