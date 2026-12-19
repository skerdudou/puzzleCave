import Phaser from 'phaser';
import { setDebug } from '../debug';
import { getLang, t } from '../i18n';
import { onSceneKeyDown } from '../input/sceneKeys';
import {
  clampScroll,
  inertiaStep,
  isDrag,
  maxScroll,
  releaseSpeed,
  scrollThumb,
} from '../input/scroll';
import { fetchArcadeBoard, lastArcadeRanked, type ArcadeBoardRow } from '../records/arcadeApi';
import { arcadeRows } from '../records/arcadeBoard';
import {
  COLORS,
  HEADER_BAND,
  devicePx,
  dpr,
  headerBand,
  hex,
  makeButton,
  px,
  textStyle,
} from '../ui';

export interface ArcadeRankingData {
  /** the scene Back and Escape return to (the arcade opens on its menu, over a new cave) */
  from: 'Arcade';
  /** laid out again (a resize): the board already fetched is shown again */
  relayout?: boolean;
}

/** A row's height, base px. */
const ROW_H = 26;
const BOTTOM = 12;

/** The last board fetched: a re-layout (a resize) shows it again without fetching it again. */
let lastBoard: { entries: ArcadeBoardRow[] | null } | null = null;

/**
 * The arcade's ranking (its top 100, from the records Worker): place, who (`???` anonymous), time
 * and date, the player's last accepted run lit and scrolled into view. The list scrolls like
 * Achievements: a finger (with a flick's inertia), the wheel or the keys. A loading line while it
 * comes, a message offline. Back or Escape returns where it was opened.
 */
export class ArcadeRankingScene extends Phaser.Scene {
  private data_: ArcadeRankingData = { from: 'Arcade' };
  /** which layout an answer arriving is for (a resize or a new visit makes another) */
  private gen = 0;
  private scroll = 0;
  private contentH = 0;
  private velocity = 0;
  private drag: {
    id: number;
    x: number;
    y: number;
    scroll: number;
    samples: { t: number; y: number }[];
  } | null = null;
  private dragged = false;
  private thumb!: Phaser.GameObjects.Graphics;

  constructor() {
    super('ArcadeRanking');
  }

  init(data: ArcadeRankingData): void {
    this.data_ = data ?? { from: 'Arcade' };
  }

  create(): void {
    const gen = ++this.gen;
    this.scroll = 0;
    this.velocity = 0;
    this.drag = null;
    this.contentH = 0;
    const w = this.scale.width;
    const cx = w / 2;
    const rowW = Math.min(w - px(32), px(360));
    const left = cx - rowW / 2;
    const goBack = () => {
      if (!this.dragged) this.scene.start(this.data_.from);
    };
    const back = makeButton(this, 0, 0, `‹ ${t('back')}`, goBack, 12);
    headerBand(this, t('arcadeRanking'), back, left);
    const top = px(HEADER_BAND) + px(28);
    const status = this.add
      .text(cx, top, t('rankingLoading'), textStyle(12, COLORS.dim))
      .setOrigin(0.5, 0);
    this.thumb = this.add.graphics().setScrollFactor(0).setDepth(5);
    setDebug({
      scene: 'ArcadeRanking',
      arcadeRankingState: 'loading',
      arcadeRankingRows: null,
      buttons: { back: [back.getBounds().centerX / dpr(), back.y / dpr()] },
    });

    // the scene left (Back): an answer arriving fills nothing. Not sys.isActive(), false during
    // create, where a re-layout (a resize, a phone turned) shows the board already fetched
    let live = true;
    this.events.once('shutdown', () => (live = false));
    const show = (entries: ArcadeBoardRow[] | null) => {
      if (gen !== this.gen || !live) return;
      if (entries === null) {
        status.setText(t('rankingOffline'));
        setDebug({ arcadeRankingState: 'offline' });
        return;
      }
      if (entries.length === 0) {
        status.setText(t('rankingEmpty'));
        setDebug({ arcadeRankingState: 'empty', arcadeRankingRows: [] });
        return;
      }
      status.destroy();
      const rows = arcadeRows(entries, getLang(), lastArcadeRanked());
      const rowH = px(ROW_H);
      const size = 13;
      let ry = top;
      let mineTop: number | null = null;
      for (const r of rows) {
        const color = r.mine ? COLORS.accent : COLORS.text;
        const mid = ry + rowH / 2;
        if (r.mine) {
          mineTop = ry;
          this.add
            .rectangle(cx, mid, rowW + px(12), rowH - px(4), hex(COLORS.panel))
            .setStrokeStyle(Math.max(1, px(1)), hex(COLORS.accent));
        }
        this.add.text(left + px(34), mid, `${r.rank}.`, textStyle(size, color)).setOrigin(1, 0.5);
        this.add.text(left + px(46), mid, r.label, textStyle(size, color)).setOrigin(0, 0.5);
        this.add.text(left + px(168), mid, r.time, textStyle(size, color)).setOrigin(1, 0.5);
        this.add
          .text(left + rowW, mid, r.date, textStyle(11, r.mine ? color : COLORS.dim))
          .setOrigin(1, 0.5);
        ry += rowH;
      }
      this.contentH = ry + px(BOTTOM);
      this.setScroll(0, true);
      // the player's own row, in view (a little below the band)
      if (mineTop !== null) {
        const room = this.scale.height - px(HEADER_BAND);
        this.setScroll(mineTop - px(HEADER_BAND) - (room - rowH) / 2, true);
      }
      setDebug({ arcadeRankingState: 'rows', arcadeRankingRows: rows });
    };
    if (this.data_.relayout && lastBoard) show(lastBoard.entries);
    else {
      lastBoard = null;
      void fetchArcadeBoard().then((entries) => {
        if (gen !== this.gen) return;
        lastBoard = { entries };
        show(entries);
      });
    }

    this.listenScroll();
    onSceneKeyDown(this, (e) => this.onKey(e));
    const onResize = () => this.scene.restart({ ...this.data_, relayout: true });
    this.scale.on('resize', onResize);
    this.events.once('shutdown', () => this.scale.off('resize', onResize));
  }

  override update(_time: number, delta: number): void {
    if (!this.velocity || this.drag) return;
    const step = inertiaStep(this.velocity, delta);
    const before = this.scroll;
    this.setScroll(this.scroll + step.dist);
    this.velocity = this.scroll === before ? 0 : step.v;
  }

  /** Moves the content (clamped) and the indicator. */
  private setScroll(y: number, force = false): void {
    const h = this.scale.height;
    const next = clampScroll(y, this.contentH, h);
    if (next === this.scroll && !force) return;
    this.scroll = next;
    this.cameras.main.setScroll(0, next);
    this.thumb.clear();
    const inset = px(4);
    // the track runs below the band at the top
    const top = px(HEADER_BAND) + inset;
    const track = h - top - inset;
    const thumb = scrollThumb(next, this.contentH, h, px(24));
    if (thumb) {
      const k = track / h;
      const w = Math.max(2, px(3));
      const x = this.scale.width - inset - w;
      this.thumb.fillStyle(0xffffff, 0.08).fillRoundedRect(x, top, w, track, w / 2);
      this.thumb
        .fillStyle(0x8a8597, 0.9)
        .fillRoundedRect(x, top + thumb.top * k, w, thumb.length * k, w / 2);
    }
    setDebug({ arcadeRankingScrollY: this.scroll / dpr() });
  }

  private listenScroll(): void {
    const now = () => performance.now();
    this.input.on('pointerdown', (p: Phaser.Input.Pointer) => {
      this.dragged = false;
      this.velocity = 0;
      if (maxScroll(this.contentH, this.scale.height) <= 0) return;
      this.drag = {
        id: p.id,
        x: p.x,
        y: p.y,
        scroll: this.scroll,
        samples: [{ t: now(), y: p.y }],
      };
    });
    this.input.on('pointermove', (p: Phaser.Input.Pointer) => {
      const d = this.drag;
      if (!d || d.id !== p.id || !p.isDown) return;
      if (!this.dragged && !isDrag(p.x - d.x, p.y - d.y, devicePx(8))) return;
      this.dragged = true;
      d.samples.push({ t: now(), y: p.y });
      if (d.samples.length > 8) d.samples.shift();
      this.setScroll(d.scroll - (p.y - d.y));
    });
    const release = (p: Phaser.Input.Pointer) => {
      const d = this.drag;
      if (!d || d.id !== p.id) return;
      this.drag = null;
      if (this.dragged) this.velocity = -releaseSpeed(d.samples, now());
    };
    this.input.on('pointerup', release);
    this.input.on('pointerupoutside', release);
    this.input.on('wheel', (_p: unknown, _over: unknown, _dx: number, dy: number) => {
      this.velocity = 0;
      this.setScroll(this.scroll + dy * dpr());
    });
  }

  private onKey(e: KeyboardEvent): void {
    if (e.key === 'Escape' || e.key === 'Enter' || e.key === 'Backspace') {
      this.scene.start(this.data_.from);
      return;
    }
    const line = px(ROW_H);
    const page = this.scale.height - px(HEADER_BAND) - px(ROW_H);
    const by: Record<string, number> = {
      ArrowDown: line,
      ArrowUp: -line,
      PageDown: page,
      PageUp: -page,
      ' ': page,
      Home: -this.contentH,
      End: this.contentH,
    };
    const d = by[e.key];
    if (d === undefined) return;
    e.preventDefault();
    this.velocity = 0;
    this.setScroll(this.scroll + d);
  }
}
