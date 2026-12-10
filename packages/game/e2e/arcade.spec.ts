import { expect, test, type CDPSession, type Page, type Route } from '@playwright/test';
import { arcade } from '@puzzlecave/core';
import { encodedSave } from './storedSave';

// The arcade mode, from the menu: its countdown, its run, its end screen, the ranking sent (the
// records Worker stood in by page.route, as in records.spec.ts).

/** the player's ranking id in the seeded saves */
const RID = 'Rk3sTiD_0123456789-abc';
const PENDING_KEY = 'puzzlecave.arcade.pending';
/** the date the mocked Worker gives an accepted run */
const AT = Date.UTC(2026, 11, 9, 9);

type Pc = Record<string, unknown>;
const debug = (page: Page): Promise<Pc> =>
  page.evaluate(() => (window as unknown as { __pc?: Pc }).__pc ?? {});
const field = async (page: Page, k: string) => (await debug(page))[k];
// a scene change goes through a fade: always polled
const waitScene = (page: Page, name: string) => expect.poll(() => field(page, 'scene')).toBe(name);

interface ArcadeState {
  tick: number;
  redX: number;
  player: { x: number; y: number };
  limitX: number;
  zoom: number;
}
const arcadeState = async (page: Page) => (await field(page, 'arcade')) as ArcadeState | undefined;

interface Over {
  cause: string;
  ms: number;
  best: boolean;
  sent: 'ranked' | 'queued' | 'none';
  rank: number | null;
}
const waitOver = async (page: Page): Promise<Over> => {
  // a run standing still ends when the fire reaches it
  await expect.poll(() => field(page, 'arcadeOver'), { timeout: 45_000 }).toBeTruthy();
  return (await field(page, 'arcadeOver')) as Over;
};

interface Submitted {
  run: string;
  id: string;
  by: string;
}
interface Worker {
  rows: { by: string; ticks: number; at: number }[];
  /** 'abort': the Worker cannot be reached */
  submit: 'abort' | Record<string, unknown>;
  submitted: Submitted[];
}
const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, POST, OPTIONS',
  'access-control-allow-headers': 'content-type',
};

/** The mocked records Worker: its arcade board and what it answers a run. */
async function mockWorker(page: Page, init: Partial<Worker> = {}): Promise<Worker> {
  const w: Worker = {
    rows: [],
    submit: { ok: true, rank: 1, ticks: 400, at: AT },
    submitted: [],
    ...init,
  };
  // the e2e builds fetch the records only for a page that opts in (src/records/api.ts)
  await page.addInitScript(() => localStorage.setItem('puzzlecave.e2e.records', '1'));
  await page.route('http://records.test/**', async (route: Route) => {
    const req = route.request();
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    const url = new URL(req.url());
    if (url.pathname === '/arcade/board')
      return route.fulfill({ json: { rows: w.rows }, headers: CORS });
    if (url.pathname === '/arcade/submit') {
      if (w.submit === 'abort') return route.abort('internetdisconnected');
      w.submitted.push(req.postDataJSON() as Submitted);
      return route.fulfill({ json: w.submit, headers: CORS });
    }
    // the levels' live records and the rest: nothing to say
    return route.abort();
  });
  return w;
}

/** A save in the storage before the page loads (only the first time: a reload keeps it). */
async function preload(page: Page, save: object = {}): Promise<void> {
  await page.addInitScript(
    (encoded) => {
      if (!localStorage.getItem('puzzlecave.save.v1'))
        localStorage.setItem('puzzlecave.save.v1', encoded);
    },
    encodedSave({ version: 2, settings: {}, levels: {}, replays: {}, welcomed: 1, ...save }),
  );
}

/** A save taking part in the rankings, signed ABC. */
const participating = {
  ranking: { choice: 'initials', id: RID, changed: 1 },
  trigram: 'ABC',
};

/** The menu, then its Arcade button clicked: the scene's countdown starts. */
async function openArcade(page: Page): Promise<void> {
  await page.goto('/');
  await waitScene(page, 'Menu');
  await expect
    .poll(async () => ((await field(page, 'buttons')) as Pc | undefined)?.arcade)
    .toBeTruthy();
  const [x, y] = ((await field(page, 'buttons')) as Record<string, [number, number]>).arcade!;
  await page.mouse.click(x, y);
  await waitScene(page, 'Arcade');
}

const countdown = (page: Page, n: number) =>
  expect.poll(() => field(page, 'arcadeCountdown'), { intervals: [30] }).toBe(n);

/** The run is live: past "GO !" (the countdown gone, ticks running). */
const live = (page: Page, ticks = 1) =>
  expect
    .poll(async () => (await arcadeState(page))?.tick ?? 0, { timeout: 15_000 })
    .toBeGreaterThanOrEqual(ticks);

test.use({ locale: 'en-US' });
test.setTimeout(90_000);

test('Arcade opens from the menu, its countdown counts 3, 2, 1, GO and nothing moves meanwhile', async ({
  page,
}) => {
  await preload(page);
  await openArcade(page);
  await countdown(page, 3);
  const start = await arcadeState(page);
  expect(start?.tick).toBe(0);
  // an arrow pressed and let go during the countdown does nothing, now or at "GO !"
  await page.keyboard.press('ArrowRight');
  for (const n of [3, 2, 1]) {
    await countdown(page, n);
    expect((await arcadeState(page))?.tick).toBe(0);
  }
  await page.keyboard.press('ArrowDown');
  await countdown(page, 0);
  // the run goes on: standing still, for a few ticks
  await live(page, 12);
  expect((await arcadeState(page))?.player).toEqual(start!.player);
  await expect.poll(() => field(page, 'arcadeCountdown')).toBeNull();
});

test('a direction held through "GO !" walks at GO, at most 10 steps a second', async ({ page }) => {
  await preload(page);
  await openArcade(page);
  await countdown(page, 2);
  const start = (await arcadeState(page))!;
  await page.keyboard.down('ArrowRight');
  await countdown(page, 0);
  await live(page, 12);
  const s = (await arcadeState(page))!;
  await page.keyboard.up('ArrowRight');
  expect(s.player.x).toBeGreaterThan(start.player.x);
  // a step takes 4 ticks (25 ms each): never more than one in 100 ms
  expect(s.player.x - start.player.x).toBeLessThanOrEqual(s.tick / 4 + 1);
});

test('standing still, the fire ends the run; R starts a new run; Escape goes back to the menu', async ({
  page,
}) => {
  await preload(page);
  await openArcade(page);
  const over = await waitOver(page);
  expect(over.cause).toBe('red');
  await page.keyboard.press('KeyR');
  await expect.poll(() => field(page, 'arcadeOver')).toBeNull();
  await countdown(page, 3);
  expect((await arcadeState(page))?.tick).toBe(0);
  await page.keyboard.press('Escape');
  await waitScene(page, 'Menu');
});

test('a new best beating an empty board is sent once, and the end screen shows its rank', async ({
  page,
}) => {
  await preload(page, participating);
  const w = await mockWorker(page);
  await openArcade(page);
  const over = await waitOver(page);
  expect(over.sent).toBe('ranked');
  expect(over.rank).toBe(1);
  expect(over.best).toBe(true);
  expect(w.submitted).toHaveLength(1);
  const [sub] = w.submitted;
  expect(sub!.id).toBe(RID);
  expect(sub!.by).toBe('ABC');
  // the run's text: its seed and its length, in ticks
  const run = arcade.parseArcadeRun(sub!.run);
  expect(run).not.toBeNull();
  expect(run!.end * 25).toBe(over.ms);
  // the end screen says the place
  await expect
    .poll(async () => {
      const texts = (await page.evaluate(() =>
        (window as unknown as { __pcTexts: () => { text: string }[] }).__pcTexts(),
      )) as { text: string }[];
      return texts.some((t) => t.text.includes('rank 1'));
    })
    .toBe(true);
  // nothing waits: the queue is empty, and nothing is sent again
  expect(await page.evaluate((k) => localStorage.getItem(k), PENDING_KEY)).toBe('[]');
  await page.waitForTimeout(500);
  expect(w.submitted).toHaveLength(1);
});

test('offline, the run is queued, then sent at the next launch', async ({ page }) => {
  await preload(page, participating);
  const w = await mockWorker(page, { submit: 'abort' });
  await openArcade(page);
  const over = await waitOver(page);
  expect(over.sent).toBe('queued');
  expect(w.submitted).toHaveLength(0);
  const queued = JSON.parse((await page.evaluate((k) => localStorage.getItem(k), PENDING_KEY))!);
  expect(queued).toHaveLength(1);
  // back online: the next launch sends it
  w.submit = { ok: true, rank: 1, ticks: 400, at: AT };
  await page.goto('/');
  await waitScene(page, 'Menu');
  await expect.poll(() => w.submitted.length).toBe(1);
  expect(w.submitted[0]!.run).toBe(queued[0].run);
  await expect.poll(() => page.evaluate((k) => localStorage.getItem(k), PENDING_KEY)).toBe('[]');
});

test('leaving the rankings ("off"): nothing is submitted', async ({ page }) => {
  await preload(page, { ranking: { choice: 'off', id: null, changed: 1 } });
  const w = await mockWorker(page);
  await openArcade(page);
  const over = await waitOver(page);
  expect(over.sent).toBe('none');
  await page.waitForTimeout(500);
  expect(w.submitted).toHaveLength(0);
  expect((await page.evaluate((k) => localStorage.getItem(k), PENDING_KEY)) ?? '[]').toBe('[]');
});

test('the page hidden for 3 s: the run does not tick meanwhile', async ({ page }) => {
  await preload(page);
  await openArcade(page);
  await live(page, 4);
  const setHidden = (hidden: boolean) =>
    page.evaluate((h) => {
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => h });
      Object.defineProperty(document, 'visibilityState', {
        configurable: true,
        get: () => (h ? 'hidden' : 'visible'),
      });
      document.dispatchEvent(new Event('visibilitychange'));
    }, hidden);
  await setHidden(true);
  // a frame or two may still be in flight
  await page.waitForTimeout(300);
  const before = (await arcadeState(page))!.tick;
  await page.waitForTimeout(3000);
  expect((await arcadeState(page))!.tick).toBe(before);
  await setHidden(false);
  await live(page, before + 4);
});

test.describe('touch', () => {
  test.use({ viewport: { width: 390, height: 740 }, hasTouch: true, deviceScaleFactor: 2 });

  const touch = (
    cdp: CDPSession,
    type: 'touchStart' | 'touchMove' | 'touchEnd',
    x: number,
    y: number,
  ) =>
    cdp.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: type === 'touchEnd' ? [] : [{ x, y, id: 1 }],
    });

  test('a drag to the right walks right', async ({ page }) => {
    await preload(page);
    await openArcade(page);
    await countdown(page, 0);
    await live(page, 1);
    const start = (await arcadeState(page))!;
    const cdp = await page.context().newCDPSession(page);
    await touch(cdp, 'touchStart', 120, 400);
    for (let i = 1; i <= 8; i++) await touch(cdp, 'touchMove', 120 + i * 8, 400);
    await expect
      .poll(async () => (await arcadeState(page))!.player.x, { timeout: 5000 })
      .toBeGreaterThan(start.player.x);
    await touch(cdp, 'touchEnd', 184, 400);
    const after = (await arcadeState(page))!.player;
    // lifted: it stands
    await page.waitForTimeout(400);
    expect((await arcadeState(page))!.player).toEqual(after);
  });
});
