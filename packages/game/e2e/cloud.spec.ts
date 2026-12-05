import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page, type Route } from '@playwright/test';
import { parseSolution } from '@puzzlecave/core';
import { defaultSave, exportCloud, importSave, SAVE_KEY, type SaveData } from '../src/save';
import { E2E_CLOUD_KEY } from '../src/cloud';
import { clickScrolled } from './options';
import { encodedSave, storedSave } from './storedSave';

// The cloud save with stand-ins: the e2e build turns it on when E2E_CLOUD_KEY is set (src/cloud);
// Google's script, the token Worker and the Drive API are answered here.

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

const FAKE_GIS = `
window.google = { accounts: { oauth2: {
  initCodeClient: (cfg) => ({ requestCode: () => setTimeout(() => cfg.callback({ code: 'c0de' }), 10) }),
  initTokenClient: (cfg) => ({ requestAccessToken: () => setTimeout(() => cfg.callback({ access_token: 'tap', expires_in: 3599 }), 10) }),
} } };`;
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': '*',
  'Access-Control-Allow-Methods': '*',
};

/** The Drive file's text as the stand-in Drive holds it (null: no file). */
interface Drive {
  text: string | null;
}

/** The part named `name` of a multipart body. */
function multipartPart(body: string, contentType: string, name: string): string {
  const boundary = /boundary=(.+)$/.exec(contentType)![1]!;
  for (const part of body.split(`--${boundary}`)) {
    if (!part.includes(`name="${name}"`)) continue;
    return part.slice(part.indexOf('\r\n\r\n') + 4).replace(/\r\n$/, '');
  }
  throw new Error(`no part ${name}`);
}

async function standIns(page: Page, drive: Drive, local?: SaveData): Promise<void> {
  await page.addInitScript(
    ([key, saveKey, save]) => {
      localStorage.setItem(key!, '1');
      if (save && !localStorage.getItem('e2e.seeded')) {
        localStorage.setItem(saveKey!, save);
        localStorage.setItem('e2e.seeded', '1');
      }
    },
    [E2E_CLOUD_KEY, SAVE_KEY, local ? encodedSave(local) : ''],
  );
  await page.route('https://accounts.google.com/gsi/client', (r) =>
    r.fulfill({ contentType: 'text/javascript', body: FAKE_GIS }),
  );
  await page.route('**/__token/**', (r) =>
    r.fulfill({
      json: r.request().url().endsWith('/exchange')
        ? { access_token: 'at', expires_in: 3599, refresh_token: 'rt' }
        : { access_token: 'at', expires_in: 3599 },
    }),
  );
  await page.route('https://oauth2.googleapis.com/**', (r) =>
    r.fulfill({ headers: CORS, body: '' }),
  );
  await page.route('https://www.googleapis.com/**', (r: Route) => {
    const req = r.request();
    const url = new URL(req.url());
    const method = req.method();
    if (method === 'OPTIONS') return r.fulfill({ status: 204, headers: CORS });
    if (url.pathname === '/oauth2/v3/userinfo')
      return r.fulfill({ headers: CORS, json: { email: 'me@example.com' } });
    if (url.pathname === '/drive/v3/files' && method === 'GET')
      return r.fulfill({
        headers: CORS,
        json: { files: drive.text === null ? [] : [{ id: 'f1' }] },
      });
    if (url.pathname === '/upload/drive/v3/files' && method === 'POST') {
      drive.text = multipartPart(req.postData()!, req.headers()['content-type']!, 'file');
      return r.fulfill({ headers: CORS, json: { id: 'f1' } });
    }
    if (url.pathname.endsWith('/f1')) {
      if (drive.text === null) return r.fulfill({ status: 404, headers: CORS, body: '{}' });
      if (method === 'PATCH') drive.text = req.postData();
      if (method === 'DELETE') drive.text = null;
      if (url.searchParams.get('alt') === 'media')
        return r.fulfill({ headers: CORS, body: drive.text! });
      return r.fulfill({ headers: CORS, json: { id: 'f1' } });
    }
    return r.fulfill({ status: 404, headers: CORS, body: '{}' });
  });
}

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
  expect((await debug(page)).cloudMenu).toBe('menuCloudConnect');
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
