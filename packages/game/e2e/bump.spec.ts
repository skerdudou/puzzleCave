import { expect, test, type Page } from '@playwright/test';

const debug = (page: Page) =>
  page.evaluate(() => (window as unknown as { __pc?: Record<string, unknown> }).__pc ?? {});
const field = async (page: Page, k: string) => (await debug(page))[k];

/** pc-01: the hero at (2, 1), a wall above him, a barrel at (3, 1) on his right. */
async function startPc01(page: Page): Promise<void> {
  await page.goto('/');
  await expect.poll(() => field(page, 'scene')).toBe('Menu');
  await page.keyboard.press('Enter');
  await expect.poll(() => field(page, 'scene')).toBe('Select');
  await page.keyboard.press('Enter');
  await expect.poll(() => field(page, 'scene')).toBe('Game');
  expect(await field(page, 'levelId')).toBe('pc-01');
}

test('a refused move bumps, and the next move goes at once (the recoil never waits)', async ({
  page,
}) => {
  await startPc01(page);
  expect(await field(page, 'player')).toEqual({ x: 2, y: 1 });
  // up: the wall, the hero alone recoils; not a move
  await page.keyboard.press('ArrowUp');
  await expect.poll(() => field(page, 'lastBump')).toBe('hero');
  expect(await field(page, 'moves')).toBe(0);
  // right at once, during the recoil (it lasts 200 ms): the push goes through right away
  await page.keyboard.press('ArrowRight');
  expect(await field(page, 'moves')).toBe(1);
  expect(await field(page, 'player')).toEqual({ x: 3, y: 1 });
  // two more: the barrel sinks into the water, then the hero walks onto it
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await expect.poll(() => field(page, 'moves')).toBe(3);
});
