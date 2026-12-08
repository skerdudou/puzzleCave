import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import { parseSolution } from '@puzzlecave/core';
import { defaultSave, exportCloud, importSave } from '../src/save';
import { standIns, type Drive } from './cloudStandIns';
import { clickScrolled } from './options';
import { storedSave } from './storedSave';

// The cloud save with stand-ins (e2e/cloudStandIns.ts): Google's script, the token Worker and the
// Drive API are answered there.

const solution = parseSolution(
  readFileSync(
    fileURLToPath(new URL('../../../levels/solutions/pc-01.sol', import.meta.url)),
    'utf8',
  ),
);
const KEY = { up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight' } as const;
type Pc = Record<string, unknown> & { buttons?: Record<string, [number, number]> };
const debug = (page: Page) =>
  page.evaluate(() => (window as unknown as { __pc?: Pc }).__pc ?? ({} as Pc));
const scene = async (page: Page) => (await debug(page)).scene;

const driveSave = (drive: Drive) => importSave(drive.text!);
const rep = (moves: string, savedAt: number) => ({ mode: 'normal' as const, moves, savedAt });

async function toMenu(page: Page): Promise<void> {
  await page.goto('/');
  await expect.poll(() => scene(page)).toBe('Menu');
}
async function pressMenu(page: Page, id: string): Promise<void> {
  await expect.poll(async () => (await debug(page)).buttons?.[id]).toBeTruthy();
  const [x, y] = (await debug(page)).buttons![id]!;
  await page.mouse.click(x, y);
}
async function connectFromMenu(page: Page): Promise<void> {
  await pressMenu(page, 'cloud');
}
async function toOptions(page: Page): Promise<void> {
  await pressMenu(page, 'options');
  await expect.poll(() => scene(page)).toBe('Options');
}

test('title screen: Connect Drive connects, then shows ☁ ✓', async ({ page }) => {
  const drive: Drive = { text: null };
  await standIns(page, drive);
  await toMenu(page);
  expect((await debug(page)).cloudMenu).toBe('menuCloudConnect');
  await connectFromMenu(page);
  await expect.poll(async () => (await debug(page)).cloudStatus).toBe('synced');
  await expect.poll(async () => (await debug(page)).cloudMenu).toBe('menuCloudOk');
  expect(drive.text).not.toBeNull();
});

test("title screen: the Drive's access left unticked at Google says to tick it", async ({
  page,
}) => {
  const drive: Drive = { text: null };
  await standIns(page, drive);
  // Google granted the email only (registered last: it wins over the stand-in)
  await page.route('**/__token/exchange', (r) =>
    r.fulfill({
      json: { access_token: 'at', expires_in: 3599, refresh_token: 'rt', scope: 'openid email' },
    }),
  );
  await toMenu(page);
  await connectFromMenu(page);
  await expect
    .poll(async () => (await debug(page)).notice)
    .toBe("Tick the Google Drive access in Google's window");
  expect((await debug(page)).cloudStatus).toBe('off');
  expect((await debug(page)).cloudMenu).toBe('menuCloudConnect');
  expect(drive.text).toBeNull();
});

test("first connection with a conflicting replay lists the level and keeps the Drive's after Continue", async ({
  page,
}) => {
  const drive: Drive = {
    text: exportCloud({ ...defaultSave(), replays: { 'pc-01': rep('DD', 1) } }),
  };
  await standIns(page, drive, { ...defaultSave(), replays: { 'pc-01': rep('UU', 9) } });
  await toMenu(page);
  await connectFromMenu(page);
  const pageEl = page.locator('#cloud-conflicts');
  await expect(pageEl).toBeVisible();
  await expect(pageEl.locator('li')).toHaveCount(1);
  await pageEl.getByRole('button', { name: 'Export my replays' }).click();
  await expect(pageEl.locator('textarea')).toHaveValue(/# pc-01\nUU/);
  await pageEl.getByRole('button', { name: 'Continue' }).click();
  await expect.poll(async () => (await debug(page)).cloudStatus).toBe('synced');
  expect((await storedSave(page))!.replays['pc-01']!.moves).toBe('DD');
});

test('Cancel on the conflict page leaves the device disconnected and the save unchanged', async ({
  page,
}) => {
  const drive: Drive = {
    text: exportCloud({ ...defaultSave(), replays: { 'pc-01': rep('DD', 1) } }),
  };
  const before = drive.text;
  await standIns(page, drive, { ...defaultSave(), replays: { 'pc-01': rep('UU', 9) } });
  await toMenu(page);
  await connectFromMenu(page);
  await page.locator('#cloud-conflicts').getByRole('button', { name: 'Cancel' }).click();
  await expect.poll(async () => (await debug(page)).cloudStatus).toBe('off');
  expect((await storedSave(page))!.replays['pc-01']!.moves).toBe('UU');
  expect(drive.text).toBe(before);
  // the menu is drawn again after the status changes (MenuScene: c.onChange)
  await expect.poll(async () => (await debug(page)).cloudMenu).toBe('menuCloudConnect');
});

test('a finished level reaches the Drive file', async ({ page }) => {
  const drive: Drive = { text: null };
  await standIns(page, drive);
  await toMenu(page);
  await connectFromMenu(page);
  await expect.poll(async () => (await debug(page)).cloudStatus).toBe('synced');
  await page.keyboard.press('Enter');
  await expect.poll(() => scene(page)).toBe('Select');
  await page.keyboard.press('Enter');
  await expect.poll(() => scene(page)).toBe('Game');
  for (const d of solution) await page.keyboard.press(KEY[d]);
  await expect.poll(() => scene(page)).toBe('Result');
  await expect
    .poll(() => driveSave(drive).levels['pc-01']?.completed ?? false, { timeout: 10_000 })
    .toBe(true);
});

test("Erase while connected: Continue empties the Drive file's levels and sets resetAt", async ({
  page,
}) => {
  const drive: Drive = { text: null };
  await standIns(page, drive, {
    ...defaultSave(),
    levels: { 'pc-01': { completed: true, bestMoves: 30, medals: {} } },
  });
  await toMenu(page);
  await connectFromMenu(page);
  await expect.poll(async () => (await debug(page)).cloudStatus).toBe('synced');
  expect(driveSave(drive).levels['pc-01']).toBeTruthy();
  await toOptions(page);
  await clickScrolled(page, 'erase');
  await clickScrolled(page, 'erase');
  await page.locator('#cloud-overwrite').getByRole('button', { name: 'Continue' }).click();
  await expect.poll(() => driveSave(drive).resetAt).toBeGreaterThan(0);
  expect(driveSave(drive).levels).toEqual({});
  expect((await storedSave(page))!.levels).toEqual({});
});

test('Erase while connected: Disconnect first leaves the Drive file as it was', async ({
  page,
}) => {
  const drive: Drive = { text: null };
  await standIns(page, drive, {
    ...defaultSave(),
    levels: { 'pc-01': { completed: true, bestMoves: 30, medals: {} } },
  });
  await toMenu(page);
  await connectFromMenu(page);
  await expect.poll(async () => (await debug(page)).cloudStatus).toBe('synced');
  const before = drive.text;
  await toOptions(page);
  await clickScrolled(page, 'erase');
  await clickScrolled(page, 'erase');
  await page.locator('#cloud-overwrite').getByRole('button', { name: 'Disconnect first' }).click();
  await expect.poll(async () => (await debug(page)).cloudStatus).toBe('off');
  await expect.poll(async () => (await storedSave(page))!.levels).toEqual({});
  expect(drive.text).toBe(before);
});

test('Options shows the account email and Disconnect', async ({ page }) => {
  const drive: Drive = { text: null };
  await standIns(page, drive);
  await toMenu(page);
  await connectFromMenu(page);
  await expect.poll(async () => (await debug(page)).cloudStatus).toBe('synced');
  await toOptions(page);
  expect((await debug(page)).cloudEmail).toBe('me@example.com');
  await clickScrolled(page, 'cloudDisconnect');
  await expect.poll(async () => (await debug(page)).cloudStatus).toBe('off');
  await expect.poll(async () => (await debug(page)).buttons?.cloudConnect).toBeTruthy();
});

test('access revoked at Google: Reconnect on the title screen, only Connect in Options', async ({
  page,
}) => {
  const drive: Drive = { text: null };
  await standIns(page, drive);
  // the mark GoogleAuth leaves when Google refused a renewal (invalid_grant)
  await page.addInitScript(() => {
    if (!sessionStorage.getItem('e2e.lost')) {
      localStorage.setItem('puzzlecave.cloud.v1', '{"lost":true,"email":"me@example.com"}');
      sessionStorage.setItem('e2e.lost', '1');
    }
  });
  await toMenu(page);
  expect((await debug(page)).cloudStatus).toBe('needsClick');
  expect((await debug(page)).cloudMenu).toBe('menuCloudReconnect');
  await toOptions(page);
  expect((await debug(page)).cloudEmail).toBe('me@example.com');
  expect((await debug(page)).buttons?.cloudConnect).toBeTruthy();
  expect((await debug(page)).buttons?.cloudDisconnect).toBeUndefined();
  await clickScrolled(page, 'cloudConnect');
  await expect.poll(async () => (await debug(page)).cloudStatus).toBe('synced');
  expect(drive.text).not.toBeNull();
});
