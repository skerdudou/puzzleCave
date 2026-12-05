import Phaser from 'phaser';
import { app } from '../app';
import { setDebug } from '../debug';
import { t } from '../i18n';
import { showToast } from '../notice';
import { submitRecord, type Submission } from '../records/api';
import type { RecordOfferInfo } from '../records/offer';
import { addPending } from '../records/pending';
import { applyAccepted } from '../records/liveRecords';
import { markSent } from '../records/sent';

import { COLORS, KeyFocus, hex, makeButton, px, sameWidth, textStyle } from '../ui';
import { TrigramEntry } from './TrigramEntry';

/**
 * Where the overlay goes: centred on `cx`, `width` wide, between `top` and `bottom` (centred
 * there; `atTop`: from `top` down).
 */
export interface OfferArea {
  cx: number;
  width: number;
  top: number;
  bottom: number;
  atTop?: boolean;
}

/** Over the result's texts (their buttons' frames are at depth - 1). */
const DEPTH = 20;
const PAD = 10;

/**
 * Sends a record; the answer is a toast. Accepted: shown at once as the live record. No answer,
 * or one worth trying again later: kept to be sent at a later launch.
 */
export async function sendRecord(s: Submission): Promise<void> {
  const answer = await submitRecord(s);
  if (answer !== 'network' && answer.ok) {
    applyAccepted(s.level, s.fp, s.by, answer.moves, answer.record);
    markSent(s.level, Date.now());
    showToast(t('recordSent'));
  } else if (
    answer === 'network' ||
    answer.reason === 'version' ||
    answer.reason === 'unknown-level' ||
    answer.reason === 'server'
  ) {
    addPending(s);
    showToast(t('recordPending'));
  } else if (answer.reason === 'not-ranked') {
    showToast(t('recordBeaten', { record: answer.cutoff ?? '?' }));
  } else showToast(t('recordRefused'));
}

/**
 * The offer to send a run that beats the best known solution, in a panel over the result's
 * texts: Send (the initials asked first when the save has none) or No thanks. It takes every key
 * while open; `onAnswered` is called once the player chose (sent, or no thanks), the panel gone.
 */
export class RecordOffer {
  private objects: Phaser.GameObjects.GameObject[] = [];
  private keys: (e: KeyboardEvent) => void = () => {};
  private open = true;

  constructor(
    private readonly scene: Phaser.Scene,
    private readonly area: OfferArea,
    private readonly offer: RecordOfferInfo,
    private readonly onAnswered: () => void,
  ) {
    this.showOffer();
  }

  get isOpen(): boolean {
    return this.open;
  }

  /** True when the key was for the offer (always, while it is open). */
  key(e: KeyboardEvent): boolean {
    if (!this.open) return false;
    this.keys(e);
    return true;
  }

  destroy(): void {
    this.clear();
    this.open = false;
  }

  private clear(): void {
    for (const o of this.objects) o.destroy();
    this.objects = [];
  }

  /** The panel behind `objects` (built from y = 0 down, `height` tall), all moved into place. */
  private panel(objects: Phaser.GameObjects.GameObject[], height: number): void {
    const { cx, width, top, bottom, atTop } = this.area;
    const h = height + 2 * px(PAD);
    // in the area, kept on the screen
    const y0 = Math.max(
      px(8),
      Math.min(
        this.scene.scale.height - px(8) - h,
        atTop ? top : Math.round((top + bottom - h) / 2),
      ),
    );
    const bg = this.scene.add
      .rectangle(cx, y0, width, h, hex(COLORS.panel))
      .setOrigin(0.5, 0)
      .setStrokeStyle(Math.max(1, px(1)), hex(COLORS.accent))
      .setDepth(DEPTH - 2)
      // a click on the panel does not reach what is under it
      .setInteractive();
    for (const o of objects) {
      const p = o as unknown as Phaser.GameObjects.Components.Transform;
      p.setY(p.y + y0 + px(PAD));
    }
    this.objects = [bg, ...objects];
  }

  private showOffer(): void {
    this.clear();
    const s = this.scene;
    const inner = this.area.width - 2 * px(PAD);
    const text = s.add
      .text(this.area.cx, 0, t('recordOffer', { from: this.offer.from, to: this.offer.to }), {
        ...textStyle(13, COLORS.accent),
        align: 'center',
        wordWrap: { width: inner },
      })
      .setOrigin(0.5, 0)
      .setDepth(DEPTH);
    const send = makeButton(s, 0, 0, t('recordSend'), () => this.send(), 14).setDepth(DEPTH);
    const no = makeButton(s, 0, 0, t('recordNoThanks'), () => this.noThanks(), 14).setDepth(DEPTH);
    sameWidth([send, no]);
    const by = text.height + px(12) + send.height / 2;
    const gap = send.width / 2 + px(6);
    send.setPosition(this.area.cx - gap, by);
    no.setPosition(this.area.cx + gap, by);
    this.panel([text, send, no], by + send.height / 2);
    const focus = new KeyFocus([
      { id: 'send', button: send, press: () => this.send() },
      { id: 'no', button: no, press: () => this.noThanks() },
    ]);
    this.keys = (e) => {
      if (e.key === 'Escape') this.noThanks();
      else focus.key(e);
    };
    setDebug({ recordOffer: { from: this.offer.from, to: this.offer.to }, trigramOpen: false });
  }

  private showTrigram(): void {
    this.clear();
    const entry = new TrigramEntry(
      this.scene,
      this.area.cx,
      0,
      app.data.trigram ?? 'AAA',
      DEPTH,
      (trigram) => {
        app.data.trigram = trigram;
        app.persist();
        this.submit(trigram);
      },
      () => this.showOffer(),
    );
    this.panel(entry.objects, entry.height);
    this.keys = (e) => entry.key(e);
    setDebug({ trigramOpen: true });
  }

  private send(): void {
    const by = app.data.trigram;
    if (by) this.submit(by);
    else this.showTrigram();
  }

  private submit(by: string): void {
    this.close();
    void sendRecord({ ...this.offer.submission, by });
  }

  private noThanks(): void {
    this.close();
  }

  private close(): void {
    this.destroy();
    setDebug({ recordOffer: null, trigramOpen: false });
    this.onAnswered();
  }
}
