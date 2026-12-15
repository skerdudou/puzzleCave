import { describe, expect, it } from 'vitest';
import { menuBlockLayout } from './menuLayout';

// the menu's texts at scale 1: the title (36 px), Play (20 px), three 16 px buttons
const TITLE = 44;
const BUTTONS = [36, 30, 30, 30];

describe('menuBlockLayout', () => {
  it('keeps the gaps on a tall screen, the block centred above the bottom row', () => {
    const { titleY, buttonYs } = menuBlockLayout(800, TITLE, BUTTONS, 1);
    expect(buttonYs[0]! - titleY).toBe(90);
    expect(buttonYs.map((y) => y - buttonYs[0]!)).toEqual([0, 56, 104, 152]);
    const top = titleY - TITLE / 2;
    const bottom = buttonYs[3]! + 15;
    expect(top - 8).toBeCloseTo(800 - 40 - bottom, 9);
  });

  it('fits a phone in landscape: the last button clear of the bottom row, the title not far down', () => {
    const { titleY, buttonYs } = menuBlockLayout(390, TITLE, BUTTONS, 1);
    expect(buttonYs[3]! + 15).toBeLessThanOrEqual(390 - 40);
    expect(titleY - TITLE / 2).toBeLessThan(60);
  });

  it('squeezes the gaps on a short screen, never below half', () => {
    const short = menuBlockLayout(300, TITLE, BUTTONS, 1);
    expect(short.buttonYs[3]! + 15).toBeLessThanOrEqual(300 - 40 + 1e-9);
    expect(short.titleY - TITLE / 2).toBeCloseTo(8, 9);
    const tiny = menuBlockLayout(100, TITLE, BUTTONS, 1);
    expect(tiny.buttonYs[0]! - tiny.titleY).toBe(45);
  });

  it('scales with the UI pixel', () => {
    const one = menuBlockLayout(400, TITLE, BUTTONS, 1);
    const two = menuBlockLayout(
      800,
      TITLE * 2,
      BUTTONS.map((h) => h * 2),
      2,
    );
    expect(two.titleY).toBeCloseTo(one.titleY * 2, 9);
    expect(two.buttonYs[3]).toBeCloseTo(one.buttonYs[3]! * 2, 9);
  });
});
