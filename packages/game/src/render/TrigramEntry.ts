import Phaser from 'phaser';
import { TRIGRAM_RE, isTrigramAllowed, setTrigramChar, turnTrigram } from '@puzzlecave/core';
import { setDebug } from '../debug';
import { t } from '../i18n';
import { COLORS, KeyFocus, makeButton, px, sameWidth, textStyle } from '../ui';

/**
 * The player's initials, arcade style: three characters, each turned with ▲ and ▼ (or the up and
 * down keys; left and right go from one to the next, a typed one sets it and goes on). The first
 * is a letter A-Z; the second and third also cycle through `.` and `-`, one separator at most. Enter
 * or OK confirms; a blocked trigram says so and stays. Escape or Back cancels. Its objects are
 * built from `top` down, centred on `cx`; `height` says how tall they are.
 */
export class TrigramEntry {
  readonly objects: Phaser.GameObjects.GameObject[] = [];
  readonly height: number;
  private chars: string;
  private cursor = 0;
  private readonly letterTexts: Phaser.GameObjects.Text[] = [];
  private readonly message: Phaser.GameObjects.Text;
  private readonly focus: KeyFocus;

  constructor(
    private readonly scene: Phaser.Scene,
    cx: number,
    top: number,
    start: string,
    depth: number,
    private readonly onConfirm: (trigram: string) => void,
    private readonly onCancel: () => void,
  ) {
    this.chars = TRIGRAM_RE.test(start) ? start : 'AAA';
    const add = <T extends Phaser.GameObjects.GameObject>(o: T): T => {
      (o as unknown as Phaser.GameObjects.Components.Depth).setDepth(depth);
      this.objects.push(o);
      return o;
    };
    let y = top;
    const title = add(scene.add.text(cx, y, t('trigramTitle'), textStyle(14, COLORS.accent)));
    title.setOrigin(0.5, 0);
    y += title.height + px(6);
    const step = px(56);
    const arrows: Phaser.GameObjects.Text[] = [];
    const ups: Phaser.GameObjects.Text[] = [];
    const downs: Phaser.GameObjects.Text[] = [];
    for (let i = 0; i < 3; i++) {
      const x = cx + (i - 1) * step;
      const up = add(makeButton(scene, x, 0, '▲', () => this.turn(i, 1), 12));
      const down = add(makeButton(scene, x, 0, '▼', () => this.turn(i, -1), 12));
      const letter = add(scene.add.text(x, 0, '', textStyle(28)).setOrigin(0.5));
      letter.setInteractive({ useHandCursor: true }).on('pointerup', () => this.moveTo(i));
      ups.push(up);
      downs.push(down);
      arrows.push(up, down);
      this.letterTexts.push(letter);
    }
    sameWidth(arrows);
    const arrowH = ups[0]!.height;
    const letterH = this.letterTexts[0]!.height;
    for (let i = 0; i < 3; i++) {
      ups[i]!.setY(y + arrowH / 2);
      this.letterTexts[i]!.setY(y + arrowH + px(4) + letterH / 2);
      downs[i]!.setY(y + arrowH + letterH + px(8) + arrowH / 2);
    }
    y += 2 * arrowH + letterH + px(14);
    this.message = add(scene.add.text(cx, y, '', textStyle(11, '#ff8080')).setOrigin(0.5, 0));
    y += this.message.height + px(8);
    const back = add(makeButton(scene, 0, 0, t('back'), onCancel, 14));
    const ok = add(makeButton(scene, 0, 0, 'OK', () => this.confirm(), 14));
    sameWidth([back, ok]);
    const gap = back.width / 2 + px(6);
    back.setPosition(cx - gap, y + back.height / 2);
    ok.setPosition(cx + gap, y + ok.height / 2);
    y += ok.height;
    this.height = y - top;
    this.focus = new KeyFocus([
      { id: 'back', button: back, press: onCancel },
      { id: 'ok', button: ok, press: () => this.confirm() },
    ]);
    this.show();
  }

  get trigram(): string {
    return this.chars;
  }

  /** Every key while open is for it. */
  key(e: KeyboardEvent): boolean {
    // a shortcut (Ctrl+R, Cmd+C, Alt+…) is the browser's, not a letter
    if (e.ctrlKey || e.metaKey || e.altKey) return true;
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      this.turn(this.cursor, e.key === 'ArrowUp' ? 1 : -1);
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      this.moveTo((this.cursor + (e.key === 'ArrowLeft' ? 2 : 1)) % 3);
    } else if (e.key === 'Enter') {
      this.confirm();
    } else if (e.key === 'Escape') {
      this.onCancel();
    } else if (/^[a-z.-]$/i.test(e.key)) {
      const next = setTrigramChar(this.chars, this.cursor, e.key);
      if (next !== undefined) {
        this.chars = next;
        this.moveTo(Math.min(2, this.cursor + 1));
      }
    } else if (e.key === 'Tab' || e.key === ' ') {
      // Tab to Back and OK, Space presses the focused one
      this.focus.key(e);
      return true;
    } else return true;
    e.preventDefault();
    return true;
  }

  destroy(): void {
    for (const o of this.objects) o.destroy();
    this.objects.length = 0;
  }

  private turn(i: number, by: number): void {
    this.chars = turnTrigram(this.chars, i, by);
    this.cursor = i;
    this.show();
  }

  private moveTo(i: number): void {
    this.cursor = i;
    this.show();
  }

  private confirm(): void {
    const s = this.trigram;
    if (!isTrigramAllowed(s)) {
      this.message.setText(t('trigramBlocked'));
      setDebug({ trigramBlocked: true });
      return;
    }
    this.onConfirm(s);
  }

  private show(): void {
    this.letterTexts.forEach((txt, i) =>
      txt.setText(this.chars[i]!).setColor(i === this.cursor ? COLORS.accent : COLORS.text),
    );
    this.message.setText('');
    setDebug({ trigram: this.trigram, trigramCursor: this.cursor, trigramBlocked: false });
  }
}
