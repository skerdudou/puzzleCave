import { expect, test, type Page } from '@playwright/test';
import { clickScrolled } from './options';
import { defaultSave, type Settings } from '../src/save';
import { encodedSave, storedSave } from './storedSave';
import { menuButton } from './menuButton';

const debug = (page: Page) =>
  page.evaluate(() => (window as unknown as { __pc?: Record<string, unknown> }).__pc ?? {});
const button = async (page: Page, id: string) =>
  ((await debug(page)).buttons as Record<string, [number, number]>)[id]!;

test('the language is picked from a drop-down list', async ({ page }) => {
  await page.goto('/');
  await expect.poll(async () => (await debug(page)).scene).toBe('Menu');
  await page.mouse.click(...(await menuButton(page, 'options')));
  await expect.poll(async () => (await debug(page)).scene).toBe('Options');
  expect((await debug(page)).lang).toBe('en');

  const [lx, ly] = await button(page, 'lang');
  await page.mouse.click(lx, ly);
  await expect.poll(async () => (await debug(page)).langMenuOpen).toBe(true);
  const [dx, dy] = await button(page, 'lang-de');
  await page.mouse.click(dx, dy);
  await expect.poll(async () => (await debug(page)).lang).toBe('de');
  expect((await debug(page)).langMenuOpen).toBe(false);

  // Escape closes an open list without leaving Options
  const [lx2, ly2] = await button(page, 'lang');
  await page.mouse.click(lx2, ly2);
  await expect.poll(async () => (await debug(page)).langMenuOpen).toBe(true);
  await page.keyboard.press('Escape');
  await expect.poll(async () => (await debug(page)).langMenuOpen).toBe(false);
  expect((await debug(page)).scene).toBe('Options');

  // a click outside the list closes it too, without changing the language
  await page.mouse.click(lx2, ly2);
  await expect.poll(async () => (await debug(page)).langMenuOpen).toBe(true);
  await page.mouse.click(20, 700);
  await expect.poll(async () => (await debug(page)).langMenuOpen).toBe(false);
  expect((await debug(page)).lang).toBe('de');
});

// A loaded machine gives slow frames, and a click can then come before the next frame. Phaser
// only hit-tests an object made interactive from the next frame on (and orders the hits by
// the last frame drawn): a click before that frame does not see the list yet. The test hook
// must therefore say the list is open only once it is drawn and answers clicks.
test('the drop-down list is reported open only once it answers clicks (slow frames)', async ({
  page,
}) => {
  await page.addInitScript(() => {
    const raf = window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame = (cb) => {
      setTimeout(() => raf(cb), 300);
      return 0;
    };
  });
  await page.goto('/');
  await expect.poll(async () => (await debug(page)).scene, { timeout: 15_000 }).toBe('Menu');
  await page.mouse.click(...(await menuButton(page, 'options')));
  await expect.poll(async () => (await debug(page)).scene).toBe('Options');

  const [lx, ly] = await button(page, 'lang');
  await page.mouse.click(lx, ly);
  await expect.poll(async () => (await debug(page)).langMenuOpen).toBe(true);
  await page.mouse.click(20, 700);
  await expect.poll(async () => (await debug(page)).langMenuOpen).toBe(false);

  await page.mouse.click(lx, ly);
  await expect.poll(async () => (await debug(page)).langMenuOpen).toBe(true);
  const [dx, dy] = await button(page, 'lang-de');
  await page.mouse.click(dx, dy);
  await expect.poll(async () => (await debug(page)).lang).toBe('de');
});

test('graphics toggles persist', async ({ page }) => {
  await page.goto('/');
  await expect.poll(async () => (await debug(page)).scene).toBe('Menu');
  await page.mouse.click(...(await menuButton(page, 'options')));
  await expect.poll(async () => (await debug(page)).scene).toBe('Options');
  const settings = async (): Promise<Partial<Settings>> => (await storedSave(page))?.settings ?? {};
  expect((await debug(page)).settings).toMatchObject({
    torchlight: true,
    dust: true,
    vignette: true,
  });

  await clickScrolled(page, 'torchlight');
  await expect.poll(async () => (await settings()).torchlight).toBe(false);
  await expect.poll(async () => (await debug(page)).scene).toBe('Options');
  await clickScrolled(page, 'dust');
  await expect.poll(async () => (await settings()).dust).toBe(false);
  await clickScrolled(page, 'vignette');
  await expect.poll(async () => (await settings()).vignette).toBe(false);

  await page.reload();
  await expect.poll(async () => (await debug(page)).scene).toBe('Menu');
  await page.mouse.click(...(await menuButton(page, 'options')));
  await expect.poll(async () => (await debug(page)).scene).toBe('Options');
  expect((await debug(page)).settings).toMatchObject({
    torchlight: false,
    dust: false,
    vignette: false,
  });
  expect(await settings()).toMatchObject({ torchlight: false, dust: false, vignette: false });
});

test('the anonymous statistics switch: off drops the id, on draws a new one', async ({ page }) => {
  await page.goto('/');
  await expect.poll(async () => (await debug(page)).scene).toBe('Menu');
  await page.mouse.click(...(await menuButton(page, 'options')));
  await expect.poll(async () => (await debug(page)).scene).toBe('Options');
  const id = async () => (await storedSave(page))?.stats?.id;
  const first = await id();
  expect(first).toMatch(/^[A-Za-z0-9_-]{22}$/);

  await clickScrolled(page, 'stats');
  await expect.poll(id).toBeNull();
  await expect.poll(async () => (await debug(page)).scene).toBe('Options');

  await clickScrolled(page, 'stats');
  await expect.poll(id).toMatch(/^[A-Za-z0-9_-]{22}$/);
  expect(await id()).not.toBe(first);
});

test('the ranking: taking part draws an id, "do not take part" drops it', async ({ page }) => {
  await page.goto('/');
  await expect.poll(async () => (await debug(page)).scene).toBe('Menu');
  await page.mouse.click(...(await menuButton(page, 'options')));
  await expect.poll(async () => (await debug(page)).scene).toBe('Options');
  const ranking = async () => (await storedSave(page))?.ranking;

  await clickScrolled(page, 'rankAnonymous');
  await expect.poll(async () => (await ranking())?.choice).toBe('anonymous');
  expect((await ranking())?.id).toMatch(/^[A-Za-z0-9_-]{22}$/);

  await expect.poll(async () => (await debug(page)).scene).toBe('Options');
  // leaving deletes the player's entries: a first press asks (and says so), the second one leaves
  await clickScrolled(page, 'rankOff');
  await expect.poll(async () => (await debug(page)).armed).toBe('rankOff');
  expect((await debug(page)).notice).toBe('Your places will be deleted');
  expect((await ranking())?.choice).toBe('anonymous');
  await clickScrolled(page, 'rankOff');
  await expect.poll(async () => (await ranking())?.choice).toBe('off');
  expect((await ranking())?.id).toBeNull();
});

// A choice restarts the scene on the next frame, and the new scene answers clicks only from the
// frame after: the test hook must not say "Options" in between, or a press lands on the old
// screen (and its question is dropped with it) or on none.
test('the ranking: a choice then "do not take part" twice, on slow frames', async ({ page }) => {
  await page.addInitScript(() => {
    const raf = window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame = (cb) => {
      setTimeout(() => raf(cb), 300);
      return 0;
    };
  });
  await page.goto('/');
  await expect.poll(async () => (await debug(page)).scene, { timeout: 15_000 }).toBe('Menu');
  await page.mouse.click(...(await menuButton(page, 'options')));
  await expect.poll(async () => (await debug(page)).scene).toBe('Options');
  const ranking = async () => (await storedSave(page))?.ranking;

  await clickScrolled(page, 'rankAnonymous');
  await expect.poll(async () => (await ranking())?.choice).toBe('anonymous');
  await expect.poll(async () => (await debug(page)).scene).toBe('Options');
  await clickScrolled(page, 'rankOff');
  await expect.poll(async () => (await debug(page)).armed).toBe('rankOff');
  // asked on the screen that stays: a few frames later it still asks
  await page.waitForTimeout(1000);
  expect((await debug(page)).armed).toBe('rankOff');
  await clickScrolled(page, 'rankOff');
  await expect.poll(async () => (await ranking())?.choice).toBe('off');
});

test('the ranking: "my initials" always asks for them, a cancel keeps the choice', async ({
  page,
}) => {
  // initials left in the save from before: anonymous now
  await page.addInitScript(
    (encoded) => {
      if (!localStorage.getItem('puzzlecave.save.v1'))
        localStorage.setItem('puzzlecave.save.v1', encoded);
    },
    encodedSave({
      ...defaultSave(),
      trigram: 'OLD',
      ranking: { choice: 'anonymous', id: 'A'.repeat(22), changed: 1 },
    }),
  );
  await page.goto('/');
  await expect.poll(async () => (await debug(page)).scene).toBe('Menu');
  await page.mouse.click(...(await menuButton(page, 'options')));
  await expect.poll(async () => (await debug(page)).scene).toBe('Options');
  const ranking = async () => (await storedSave(page))?.ranking;

  await clickScrolled(page, 'rankInitials');
  await expect.poll(async () => (await debug(page)).trigramOpen).toBe(true);
  await page.keyboard.press('Escape');
  await expect.poll(async () => (await debug(page)).trigramOpen).toBe(false);
  expect((await ranking())?.choice).toBe('anonymous');

  await clickScrolled(page, 'rankInitials');
  await expect.poll(async () => (await debug(page)).trigramOpen).toBe(true);
  for (const k of ['n', 'e', 'w']) await page.keyboard.press(k);
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await ranking())?.choice).toBe('initials');
  expect((await storedSave(page))?.trigram).toBe('NEW');
});
