import Phaser from 'phaser';
import { app } from '../app';
import { setDebug } from '../debug';
import { t } from '../i18n';
import { showToast } from '../notice';
import { submitRecord, type Submission } from '../records/api';
import { offerMessage, type RecordOfferInfo } from '../records/offer';
import { addPending } from '../records/pending';
import { applyAccepted } from '../records/liveRecords';
import { markSent } from '../records/sent';
import { COLORS, KeyFocus, hex, makeButton, px, sameWidth, textStyle } from '../ui';
import { TrigramEntry } from './TrigramEntry';

/** The signature of an anonymous entry. */
export const ANONYMOUS = '???';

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
 * Sends a run that enters the ranking; the answer is a toast. Accepted: shown at once as the live
 * record (a new first place), and kept as the player's own entry. No answer, or one worth trying
 * again later: kept, with its signature, to be sent at a later launch.
 */
export async function sendRecord(s: Submission): Promise<void> {
  const answer = await submitRecord(s);
  if (answer !== 'network' && answer.ok) {
    applyAccepted(s.level, s.fp, s.by, answer.moves, answer.record);
    markSent(s.level, answer.at);
    showToast(answer.rank === 1 ? t('recordSent') : t('recordSentRank', { rank: answer.rank }));
  } else if (
    answer === 'network' ||
    answer.reason === 'version' ||
    answer.reason === 'unknown-level' ||
    answer.reason === 'server'
  ) {
    addPending(s);
    showToast(t('recordPending'));
  } else if (answer.reason === 'not-ranked') {
    showToast(t('recordNotRanked'));
  } else showToast(t('recordRefused'));
}

/**
 * A run's submission, sent once whatever happens: signed from the offer, or anonymously when the
 * result screen is left without an answer. `state` outlives the screen's re-layouts (a resize,
 * the replay player and back): it says whether the run was sent already.
 */
export function sendOnce(state: { sent: boolean }, offer: RecordOfferInfo, by: string): void {
  if (state.sent) return;
  state.sent = true;
  setDebug({ recordSentBy: by });
  void sendRecord({ ...offer.submission, by });
}

/**
 * The offer to sign a run that enters the level's ranking, in a panel over the result's texts:
 * Sign (with the saved initials, changed in the prefilled entry) or Anonymous; the run is sent
 * either way. Nothing is focused at first (Enter does not send by accident). It takes every key
 * while open but Escape, which leaves the screen as elsewhere (sending anonymously). `onAnswered`
 * is called once, with the signature chosen, the panel gone.
 */
export class RecordOffer {
  private objects: Phaser.GameObjects.GameObject[] = [];
  private keys: (e: KeyboardEvent) => boolean = () => true;
  private open = true;

  constructor(
    private readonly scene: Phaser.Scene,
    private readonly area: OfferArea,
    private readonly offer: RecordOfferInfo,
    private readonly onAnswered: (by: string) => void,
  ) {
    this.showOffer();
  }

  get isOpen(): boolean {
    return this.open;
  }

  /** True when the key was for the offer (any key while it is open, but Escape on the panel). */
  key(e: KeyboardEvent): boolean {
    if (!this.open) return false;
    return this.keys(e);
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
    const { key, vars } = offerMessage(this.offer);
    const text = s.add
      .text(this.area.cx, 0, t(key, vars), {
        ...textStyle(13, COLORS.accent),
        align: 'center',
        wordWrap: { width: inner },
      })
      .setOrigin(0.5, 0)
      .setDepth(DEPTH);
    const saved = app.data.trigram;
    const signLabel = saved ? t('recordSignAs', { by: saved }) : t('recordSign');
    const sign = makeButton(s, 0, 0, signLabel, () => this.showTrigram(), 14).setDepth(DEPTH);
    const anonymous = makeButton(s, 0, 0, t('recordAnonymous'), () => this.answer(ANONYMOUS), 14);
    anonymous.setDepth(DEPTH);
    sameWidth([sign, anonymous]);
    let by = text.height + px(12) + sign.height / 2;
    const gap = sign.width / 2 + px(6);
    if (2 * sign.width + px(12) <= inner) {
      sign.setPosition(this.area.cx - gap, by);
      anonymous.setPosition(this.area.cx + gap, by);
    } else {
      // too wide side by side (a long word, a narrow phone): one under the other
      sign.setPosition(this.area.cx, by);
      by += sign.height + px(8);
      anonymous.setPosition(this.area.cx, by);
    }
    this.panel([text, sign, anonymous], by + sign.height / 2);
    const focus = new KeyFocus([
      { id: 'sign', button: sign, press: () => this.showTrigram() },
      { id: 'anonymous', button: anonymous, press: () => this.answer(ANONYMOUS) },
    ]);
    // Escape leaves the screen (the screen's own key), the rest stays here
    this.keys = (e) => {
      if (e.key === 'Escape') return false;
      focus.key(e);
      return true;
    };
    setDebug({
      recordOffer: { kind: this.offer.kind, from: this.offer.from ?? null, to: this.offer.to },
      recordOfferText: text.text,
      trigramOpen: false,
    });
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
        this.answer(trigram);
      },
      () => this.showOffer(),
    );
    this.panel(entry.objects, entry.height);
    this.keys = (e) => entry.key(e);
    setDebug({ trigramOpen: true });
  }

  private answer(by: string): void {
    this.destroy();
    setDebug({ recordOffer: null, trigramOpen: false });
    this.onAnswered(by);
  }
}
