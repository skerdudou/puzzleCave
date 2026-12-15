/**
 * The main menu's block: the title, then the column of buttons (Play first, the others a step
 * apart), centred in the space between the top corners' margin and the bottom row (credits,
 * journal, cloud, version: MENU_BOTTOM). Its gaps, between the centres (the title's TITLE_GAP,
 * the buttons' FIRST_GAP and STEP, as they were), shrink only where the screen is too short for
 * them (a phone in landscape), never below MIN_SQUEEZE; the texts keep their size.
 */
const TITLE_GAP = 90;
const FIRST_GAP = 8;
const STEP = 48;
const MENU_TOP = 8;
const MENU_BOTTOM = 40;
const MIN_SQUEEZE = 0.5;

/**
 * The title's and the buttons' centres, device px, for a screen `height` high: `titleH` and
 * `buttonHs` are their heights, `unit` a UI pixel in device px (ui.ts's px(1)).
 */
export function menuBlockLayout(
  height: number,
  titleH: number,
  buttonHs: readonly number[],
  unit: number,
): { titleY: number; buttonYs: number[] } {
  const n = buttonHs.length;
  const last = buttonHs[n - 1] ?? 0;
  const below = (i: number): number => (i === 0 ? 0 : (FIRST_GAP + STEP * i) * unit);
  // the block: the title's top half, the gaps (times k), the last button's bottom half
  const gaps = TITLE_GAP * unit + below(n - 1);
  const fixed = titleH / 2 + last / 2;
  const room = height - (MENU_TOP + MENU_BOTTOM) * unit;
  const k = Math.max(MIN_SQUEEZE, Math.min(1, (room - fixed) / gaps));
  const top = MENU_TOP * unit + Math.max(0, (room - fixed - gaps * k) / 2);
  const titleY = top + titleH / 2;
  const playY = titleY + TITLE_GAP * unit * k;
  return { titleY, buttonYs: buttonHs.map((_, i) => playY + below(i) * k) };
}
