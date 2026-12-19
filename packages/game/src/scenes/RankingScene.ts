import Phaser from 'phaser';
import { setDebug } from '../debug';
import { getLang, t } from '../i18n';
import { onSceneKeyDown } from '../input/sceneKeys';
import { levelById, levelTitle } from '../levels';
import { fetchBoard, type RankedEntry } from '../records/api';
import { boardRows, rowMetrics } from '../records/board';
import { sentByMe } from '../records/sent';
import {
  COLORS,
  HEADER_BAND,
  headerBand,
  hex,
  makeButton,
  px,
  shrinkToFit,
  textStyle,
} from '../ui';

export interface RankingSceneData {
  levelId: string;
  /** the scene Back and Escape return to, with its data */
  back: string;
  backData?: object;
  /** laid out again (a resize): the board already fetched is shown again */
  relayout?: boolean;
}

/** The legend under the rows: its gap above, its height; the margin under it (base px). */
const LEGEND_GAP = 12;
const LEGEND_H = 14;
const BOTTOM = 8;

/** The last board fetched: a re-layout (a resize) shows it again without fetching it again. */
let lastBoard: { levelId: string; entries: RankedEntry[] | null } | null = null;

/**
 * A level's ranking (its top 10, from the records Worker): rank, moves, who (`???` anonymous or
 * unknown, `ABC+` an optimized solution) and the date, the player's own entries lit. A
 * loading line while it comes, a message offline. Back or Escape returns where it was opened.
 */
export class RankingScene extends Phaser.Scene {
  private data_!: RankingSceneData;
  /** which layout an answer arriving is for (a resize or a new visit makes another) */
  private gen = 0;

  constructor() {
    super('Ranking');
  }

  init(data: RankingSceneData): void {
    this.data_ = data;
  }

  create(): void {
    const { levelId } = this.data_;
    const gen = ++this.gen;
    const w = this.scale.width;
    const cx = w / 2;
    const rowW = Math.min(w - px(32), px(360));
    const left = cx - rowW / 2;
    const goBack = () => this.scene.start(this.data_.back, this.data_.backData);
    const back = makeButton(this, 0, 0, `‹ ${t('back')}`, goBack, 12);
    headerBand(this, t('ranking'), back, left);
    let y = px(HEADER_BAND) + px(28);
    shrinkToFit(
      this.add.text(cx, y, levelTitle(levelById(levelId)), textStyle(16)).setOrigin(0.5),
      16,
      rowW,
    );
    y += px(34);
    const top = y;
    const status = this.add.text(cx, y, t('rankingLoading'), textStyle(12, COLORS.dim));
    status.setOrigin(0.5, 0);
    setDebug({ scene: 'Ranking', rankingState: 'loading', rankingRows: null });

    // the scene left (Back): an answer arriving fills nothing. Not sys.isActive(), false during
    // create, where a re-layout (a resize, a phone turned) shows the board already fetched
    let live = true;
    this.events.once('shutdown', () => (live = false));
    const show = (entries: RankedEntry[] | null) => {
      if (gen !== this.gen || !live) return;
      if (entries === null) {
        status.setText(t('rankingOffline'));
        setDebug({ rankingState: 'offline' });
        return;
      }
      if (entries.length === 0) {
        status.setText(t('rankingEmpty'));
        setDebug({ rankingState: 'empty', rankingRows: [] });
        return;
      }
      status.destroy();
      const { rows, optimized } = boardRows(entries, getLang(), (at) => sentByMe(levelId, at));
      let ry = top;
      // the moves column's name, over its numbers
      const movesX = left + px(92);
      this.add.text(movesX, ry, t('moves'), textStyle(10, COLORS.dim)).setOrigin(1, 0);
      ry += px(20);
      // the rows and the legend fit the screen (a phone in landscape: shorter rows, smaller text)
      const unit = px(100) / 100;
      const legendH = optimized ? LEGEND_GAP + LEGEND_H : 0;
      const {
        rowH: baseRowH,
        size,
        dateSize,
      } = rowMetrics((this.scale.height - ry) / unit - legendH - BOTTOM, rows.length);
      const rowH = px(baseRowH);
      for (const r of rows) {
        const color = r.mine ? COLORS.accent : COLORS.text;
        const mid = ry + rowH / 2;
        if (r.mine)
          this.add
            .rectangle(cx, mid, rowW + px(12), rowH - px(4), hex(COLORS.panel))
            .setStrokeStyle(Math.max(1, px(1)), hex(COLORS.accent));
        this.add.text(left + px(30), mid, `${r.rank}.`, textStyle(size, color)).setOrigin(1, 0.5);
        this.add.text(movesX, mid, String(r.moves), textStyle(size, color)).setOrigin(1, 0.5);
        this.add.text(left + px(116), mid, r.label, textStyle(size, color)).setOrigin(0, 0.5);
        const date = this.add.text(
          left + rowW,
          mid,
          r.date,
          textStyle(dateSize, r.mine ? color : COLORS.dim),
        );
        date.setOrigin(1, 0.5);
        ry += rowH;
      }
      if (optimized)
        this.add
          .text(cx, ry + px(LEGEND_GAP), t('rankingLegendOptimized'), textStyle(11, COLORS.dim))
          .setOrigin(0.5, 0);
      setDebug({ rankingState: 'rows', rankingRows: rows, rankingLegend: optimized });
    };
    if (this.data_.relayout && lastBoard?.levelId === levelId) show(lastBoard.entries);
    else {
      lastBoard = null;
      void fetchBoard(levelId).then((entries) => {
        if (gen !== this.gen) return;
        lastBoard = { levelId, entries };
        show(entries);
      });
    }

    onSceneKeyDown(this, (e) => {
      if (e.key === 'Escape' || e.key === 'Backspace' || e.key === 'Enter') goBack();
    });
    const onResize = () => this.scene.restart({ ...this.data_, relayout: true });
    this.scale.on('resize', onResize);
    this.events.once('shutdown', () => this.scale.off('resize', onResize));
  }
}
