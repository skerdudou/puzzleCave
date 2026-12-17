import { expect, test, type Page } from '@playwright/test';
import { defaultSave, exportCloud, type SaveData } from '../src/save';
import { standIns, type Drive } from './cloudStandIns';
import { encodedSave, storedSave } from './storedSave';

// The welcome screen, shown once, at the first Play (src/scenes/WelcomeScene.ts). The e2e builds skip it unless the
// page opts in (src/welcome.ts): every other spec starts from a save that never saw it.

type Pc = Record<string, unknown>;
const debug = (page: Page): Promise<Pc> =>
  page.evaluate(() => (window as unknown as { __pc?: Pc }).__pc ?? {});
const field = async (page: Page, k: string) => (await debug(page))[k];
// a scene change goes through a fade: always polled
const waitScene = (page: Page, name: string) => expect.poll(() => field(page, 'scene')).toBe(name);
// (the screen reports its buttons once they answer the pointer: WelcomeScene.publish)
const click = async (page: Page, id: string) => {
  const buttons = (await field(page, 'buttons')) as Record<string, [number, number]>;
  const at = buttons[id];
  if (!at) throw new Error(`no button ${id}`);
  await page.mouse.click(...at);
};

/** The game opens on the menu; Play leads to the welcome. */
const playToWelcome = async (page: Page) => {
  await page.goto('/');
  await waitScene(page, 'Menu');
  await page.keyboard.press('Enter');
  await waitScene(page, 'Welcome');
};

test.use({ locale: 'en-US' });

/** The page opts in to the welcome screen; `save`, when given, is written before the first load. */
async function optIn(page: Page, save?: object): Promise<void> {
  await page.addInitScript(() => localStorage.setItem('puzzlecave.e2e.welcome', '1'));
  if (save)
    await page.addInitScript((encoded) => {
      if (!localStorage.getItem('puzzlecave.save.v1'))
        localStorage.setItem('puzzlecave.save.v1', encoded);
    }, encodedSave(save));
}

test('a fresh save shows the welcome; initials ABC, then the levels, and not again', async ({
  page,
}) => {
  await optIn(page);
  await playToWelcome(page);
  // no cloud: the questions at once (no save to choose); the ranking starts anonymous
  expect(await field(page, 'welcomeStep')).toBe('questions');
  expect(await field(page, 'buttons')).not.toHaveProperty('newGame');
  expect(await field(page, 'welcomeRanking')).toBe('anonymous');

  await click(page, 'rankInitials');
  await expect.poll(() => field(page, 'trigramOpen')).toBe(true);
  for (const k of ['a', 'b', 'c']) await page.keyboard.press(k);
  await page.keyboard.press('Enter');
  await expect.poll(() => field(page, 'trigramOpen')).toBe(false);
  expect(await field(page, 'welcomeRanking')).toBe('initials');

  await click(page, 'go');
  await waitScene(page, 'Select');
  const save = await storedSave(page);
  expect(save?.ranking?.choice).toBe('initials');
  expect(save?.ranking?.id).toMatch(/^[A-Za-z0-9_-]{22}$/);
  expect(save?.trigram).toBe('ABC');
  expect(save?.welcomed).toBeGreaterThan(0);

  // a second launch: Play goes straight to the levels
  await page.reload();
  await waitScene(page, 'Menu');
  await page.keyboard.press('Enter');
  await waitScene(page, 'Select');
});

test('statistics turned off stay off after "Let\'s go"', async ({ page }) => {
  await optIn(page, {
    version: 3,
    settings: {},
    levels: {},
    replays: {},
    stats: { id: null, since: 1, changed: 1 },
  });
  await playToWelcome(page);
  expect(await field(page, 'welcomeStats')).toBe(false);
  await click(page, 'go');
  await waitScene(page, 'Select');
  const save = await storedSave(page);
  expect(save?.stats?.id).toBeNull();
  expect(save?.ranking?.choice).toBe('anonymous');
  expect(save?.welcomed).toBeGreaterThan(0);
});

test('the keyboard reaches every choice and "Let\'s go"', async ({ page }) => {
  await optIn(page);
  await playToWelcome(page);
  // down to "do not take part" (the third choice), pressed
  for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowDown');
  await expect.poll(() => field(page, 'focus')).toBe('rankOff');
  await page.keyboard.press('Enter');
  await expect.poll(() => field(page, 'welcomeRanking')).toBe('off');
  // past the statistics' box to "Let's go", the last button (no cloud in the e2e build)
  await page.keyboard.press('ArrowDown');
  await expect.poll(() => field(page, 'focus')).toBe('stats');
  await page.keyboard.press('ArrowDown');
  await expect.poll(() => field(page, 'focus')).toBe('go');
  await page.keyboard.press('Enter');
  await waitScene(page, 'Select');
  const save = await storedSave(page);
  expect(save?.ranking).toMatchObject({ choice: 'off', id: null });
});

/** A save already welcomed on another device: it left the ranking and turned the stats off. */
const welcomedElsewhere = (): SaveData => ({
  ...defaultSave(),
  welcomed: 5,
  ranking: { choice: 'off', id: null, changed: 5 },
  stats: { id: null, since: 5, changed: 5 },
});

test('step 1, a new game: the questions, then the levels, the device not connected', async ({
  page,
}) => {
  const drive: Drive = { text: null };
  await standIns(page, drive);
  await optIn(page);
  await playToWelcome(page);
  expect(await field(page, 'welcomeStep')).toBe('save');
  await click(page, 'newGame');
  await expect.poll(() => field(page, 'welcomeStep')).toBe('questions');
  await click(page, 'go');
  await waitScene(page, 'Select');
  const save = await storedSave(page);
  expect(save?.ranking?.choice).toBe('anonymous');
  expect(save?.welcomed).toBeGreaterThan(0);
  expect(drive.exchanges ?? 0).toBe(0);
  expect(await field(page, 'cloudStatus')).toBe('off');
});

/** The texts on the screen (src/main.ts __pcTexts). */
const texts = (page: Page): Promise<string[]> =>
  page.evaluate(() =>
    (window as unknown as { __pcTexts: () => { text: string }[] }).__pcTexts().map((b) => b.text),
  );

test('step 1, this device already has progress: "Continue my game", the progress kept', async ({
  page,
}) => {
  await standIns(page, { text: null });
  await optIn(page, {
    ...defaultSave(),
    levels: { 'pc-01': { completed: true, bestMoves: 99, medals: {} } },
  });
  await playToWelcome(page);
  expect(await field(page, 'welcomeStep')).toBe('save');
  await expect.poll(() => texts(page)).toContain('Continue my game on this device');
  expect(await texts(page)).not.toContain('New game on this device');
  await click(page, 'newGame');
  await expect.poll(() => field(page, 'welcomeStep')).toBe('questions');
  await click(page, 'go');
  await waitScene(page, 'Select');
  expect((await storedSave(page))?.levels['pc-01']?.completed).toBe(true);
});

test('step 1, no progress yet: "New game"', async ({ page }) => {
  await standIns(page, { text: null });
  await optIn(page);
  await playToWelcome(page);
  await expect.poll(() => texts(page)).toContain('New game on this device');
});

test('step 1, Drive with a save welcomed elsewhere: the levels with its choices, nothing asked', async ({
  page,
}) => {
  const drive: Drive = { text: exportCloud(welcomedElsewhere()) };
  await standIns(page, drive);
  await optIn(page);
  await playToWelcome(page);
  // pressed twice (a double tap): connected once
  const [x, y] = ((await field(page, 'buttons')) as Record<string, [number, number]>).driveGame!;
  await page.mouse.click(x, y);
  await page.mouse.click(x, y);
  await waitScene(page, 'Select');
  // the questions never showed
  expect(await field(page, 'welcomeStep')).not.toBe('questions');
  expect(drive.exchanges).toBe(1);
  const save = await storedSave(page);
  expect(save?.welcomed).toBe(5);
  expect(save?.ranking).toMatchObject({ choice: 'off', id: null });
  expect(save?.stats?.id).toBeNull();
});

test("step 1, Drive with a save never welcomed (the player's first device): the questions", async ({
  page,
}) => {
  const drive: Drive = { text: exportCloud(defaultSave()) };
  await standIns(page, drive);
  await optIn(page);
  await playToWelcome(page);
  await click(page, 'driveGame');
  await expect.poll(() => field(page, 'welcomeStep')).toBe('questions');
  expect(await field(page, 'cloudStatus')).toBe('synced');
  await click(page, 'rankOff');
  await expect.poll(() => field(page, 'welcomeRanking')).toBe('off');
  await click(page, 'go');
  await waitScene(page, 'Select');
  const save = await storedSave(page);
  expect(save?.ranking).toMatchObject({ choice: 'off', id: null });
  expect(save?.welcomed).toBeGreaterThan(0);
});

test('step 1, Drive refused: a notice, then the questions, the device staying local', async ({
  page,
}) => {
  const drive: Drive = { text: exportCloud(welcomedElsewhere()) };
  await standIns(page, drive);
  // the token Worker refuses Google's code (registered last: it wins over the stand-in)
  await page.route('**/__token/exchange', (r) => r.fulfill({ status: 500, body: '{}' }));
  await optIn(page);
  await playToWelcome(page);
  await click(page, 'driveGame');
  await expect.poll(() => field(page, 'welcomeStep')).toBe('questions');
  expect(await field(page, 'notice')).toBe('Could not connect to Google');
  expect(await field(page, 'cloudStatus')).toBe('off');
  await click(page, 'go');
  await waitScene(page, 'Select');
  const save = await storedSave(page);
  expect(save?.ranking?.choice).toBe('anonymous');
  expect(save?.welcomed).toBeGreaterThan(5);
});

test("step 1, the Drive's access left unticked at Google: a notice to tick it, then the questions", async ({
  page,
}) => {
  const drive: Drive = { text: exportCloud(welcomedElsewhere()) };
  await standIns(page, drive);
  // Google granted the email only (registered last: it wins over the stand-in)
  await page.route('**/__token/exchange', (r) =>
    r.fulfill({
      json: { access_token: 'at', expires_in: 3599, refresh_token: 'rt', scope: 'openid email' },
    }),
  );
  await optIn(page);
  await playToWelcome(page);
  await click(page, 'driveGame');
  await expect.poll(() => field(page, 'welcomeStep')).toBe('questions');
  expect(await field(page, 'notice')).toBe("Allow the Google Drive access in Google's window");
  expect(await field(page, 'cloudStatus')).toBe('off');
});

test("a second device: the launch sync brings the first one's welcome, nothing applied here", async ({
  page,
}) => {
  // the first device left the ranking; this one is connected, its save never welcomed
  const first: SaveData = {
    ...defaultSave(),
    welcomed: 5,
    ranking: { choice: 'off', id: null, changed: 5 },
  };
  const drive: Drive = { text: exportCloud(first), delayMs: 1500 };
  await standIns(page, drive, defaultSave());
  await page.addInitScript(() => {
    if (!localStorage.getItem('puzzlecave.cloud.v1'))
      localStorage.setItem(
        'puzzlecave.cloud.v1',
        JSON.stringify({ refreshToken: 'rt', email: 'me@example.com', firstSync: false }),
      );
  });
  await optIn(page);
  await playToWelcome(page);
  // connected already: the launch sync awaited, nothing asked meanwhile
  expect(await field(page, 'welcomeStep')).toBe('waiting');
  // the sync ends (each Drive answer slow): the levels, the first device's choices kept
  await expect.poll(() => field(page, 'scene'), { timeout: 20_000 }).toBe('Select');
  const save = await storedSave(page);
  expect(save?.welcomed).toBe(5);
  expect(save?.ranking).toMatchObject({ choice: 'off', id: null });
});

test("step 1, Drive whose first sync fails: a notice, disconnected, the questions, the Drive's file untouched", async ({
  page,
}) => {
  const remote = exportCloud(welcomedElsewhere());
  const drive: Drive = { text: remote };
  await standIns(page, drive);
  // the connection is made, then reading the Drive fails (registered last: it wins)
  await page.route('https://www.googleapis.com/drive/**', (r) =>
    r.request().method() === 'OPTIONS'
      ? r.fallback()
      : r.fulfill({ status: 500, headers: { 'Access-Control-Allow-Origin': '*' }, body: '{}' }),
  );
  await optIn(page);
  await playToWelcome(page);
  await click(page, 'driveGame');
  await expect.poll(() => field(page, 'welcomeStep'), { timeout: 15_000 }).toBe('questions');
  expect(drive.exchanges).toBe(1);
  await expect.poll(() => field(page, 'cloudStatus')).toBe('off');
  await click(page, 'go');
  await waitScene(page, 'Select');
  const save = await storedSave(page);
  expect(save?.ranking?.choice).toBe('anonymous');
  expect(save?.welcomed).toBeGreaterThan(5);
  expect(drive.text).toBe(remote);
});

test('while waiting for Drive: "Continue on this device" goes on here, the connection undone', async ({
  page,
}) => {
  const drive: Drive = { text: exportCloud(defaultSave()), delayMs: 1500 };
  await standIns(page, drive);
  await optIn(page);
  await playToWelcome(page);
  await click(page, 'driveGame');
  await expect.poll(() => field(page, 'welcomeStep')).toBe('waiting');
  await click(page, 'continueHere');
  await expect.poll(() => field(page, 'welcomeStep')).toBe('questions');
  // the connection under way ends, then is undone (the device's connection kept, then cleared)
  await expect.poll(() => drive.exchanges ?? 0).toBe(1);
  const kept = () => page.evaluate(() => localStorage.getItem('puzzlecave.cloud.v1'));
  await expect.poll(kept, { timeout: 20_000 }).toBe('');
  expect(await field(page, 'cloudStatus')).toBe('off');
  await click(page, 'go');
  await waitScene(page, 'Select');
  const save = await storedSave(page);
  expect(save?.ranking?.choice).toBe('anonymous');
  expect(save?.welcomed).toBeGreaterThan(0);
});

test('Escape goes back to the menu, nothing applied: Play asks again', async ({ page }) => {
  await optIn(page);
  await playToWelcome(page);
  await page.keyboard.press('Escape');
  await waitScene(page, 'Menu');
  expect((await storedSave(page))?.welcomed).toBeUndefined();
  await page.keyboard.press('Enter');
  await waitScene(page, 'Welcome');
});
