import { expect, test, type CDPSession, type Page, type Route } from '@playwright/test';
import { arcade } from '@puzzlecave/core';
import { encodedSave, storedSave } from './storedSave';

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
  /** the window of cells: its cells, its box on the screen (CSS px) */
  window: { cols: number; rows: number; x: number; y: number; w: number; h: number };
  /** the play zone (columns), the view's offset in it, the fire's glow on its left edge (0 to 1) */
  zone: { cols: number; offset: number; glow: number };
  /** the heading: each key icon's distance from the time, the time's font size (CSS px) */
  hud: { keys: number[]; timeSize: number };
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

/** Clicks a button of the scene on screen (its debug position). */
async function clickButton(page: Page, id: string): Promise<void> {
  await expect
    .poll(async () => ((await field(page, 'buttons')) as Pc | undefined)?.[id])
    .toBeTruthy();
  const [x, y] = ((await field(page, 'buttons')) as Record<string, [number, number]>)[id]!;
  await page.mouse.click(x, y);
}

/** The arcade's menu shown over its cave (its buttons answering). */
const waitMenu = (page: Page) =>
  expect
    .poll(async () => `${await field(page, 'scene')} ${await field(page, 'arcadeMenu')}`)
    .toBe('Arcade true');

/** The menu, then its Arcade button clicked: the arcade's menu shows over its cave. */
async function openArcadeMenu(page: Page): Promise<void> {
  await page.goto('/');
  await waitScene(page, 'Menu');
  await clickButton(page, 'arcade');
  await waitMenu(page);
}

/**
 * The arcade's menu, then Play: the countdown starts on the cave shown. On the menu nothing
 * counts: no countdown, no tick, no d-pad (its place kept on a touch screen).
 */
async function openArcade(page: Page): Promise<void> {
  await openArcadeMenu(page);
  const seed = await field(page, 'arcadeSeed');
  expect(await field(page, 'arcadeCountdown')).toBeNull();
  expect((await arcadeState(page))?.tick).toBe(0);
  expect(await field(page, 'dpad')).toBeNull();
  await clickButton(page, 'arcadePlay');
  await expect.poll(() => field(page, 'arcadeMenu')).toBe(false);
  // the run is the one shown
  expect(await field(page, 'arcadeSeed')).toBe(seed);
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

test('Arcade opens on its menu, nothing counting; Play: its countdown counts 3, 2, 1, GO and nothing moves meanwhile', async ({
  page,
}) => {
  await preload(page);
  await openArcadeMenu(page);
  // the menu over its cave: an arrow moves the focus, not the player; nothing ticks, no countdown
  const shown = (await arcadeState(page))!;
  await page.keyboard.press('ArrowRight');
  await page.waitForTimeout(1000);
  expect((await arcadeState(page))?.tick).toBe(0);
  expect((await arcadeState(page))?.player).toEqual(shown.player);
  expect(await field(page, 'arcadeCountdown')).toBeNull();
  expect(await field(page, 'arcadeMenu')).toBe(true);
  // Play: the countdown on the cave shown
  const seed = await field(page, 'arcadeSeed');
  await clickButton(page, 'arcadePlay');
  await expect.poll(() => field(page, 'arcadeMenu')).toBe(false);
  expect(await field(page, 'arcadeSeed')).toBe(seed);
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

test('the view scrolls in a wider zone: at its left at the start, at its right with the player far ahead, the fire then glowing on its edge', async ({
  page,
}) => {
  await preload(page);
  await openArcade(page);
  await live(page, 4);
  const start = (await arcadeState(page))!;
  // the reach is 60 columns; the view shows a third of it at first, the zone all of it
  expect(start.limitX - start.redX).toBeGreaterThanOrEqual(59);
  expect(start.limitX - start.redX).toBeLessThanOrEqual(60);
  expect(start.zone.cols - start.window.cols).toBeCloseTo(40, 0);
  // the player near the zone's left edge: the view near its left too
  const room = start.zone.cols - start.window.cols;
  expect(start.zone.offset).toBeLessThan(0.25 * room);
  // the player put (debugging aid) in the middle of the zone: the view half way along it, the
  // fire out of sight, its glow on the view's left edge
  const putAt = (f: number) =>
    page.evaluate((f) => {
      const run = (
        window as unknown as {
          arcadeRun: { player: { x: number; y: number }; redX: number; limitX: number };
        }
      ).arcadeRun;
      const left = run.redX - 0.5;
      run.player = { x: Math.round(left + f * (run.limitX - left)), y: run.player.y };
    }, f);
  await putAt(0.5);
  // the view glides there (about 0.4 s): about half way along the zone (the player put there
  // again as the fire comes on)
  await expect
    .poll(async () => (await putAt(0.5), (await arcadeState(page))!.zone.offset / room), {
      timeout: 5_000,
    })
    .toBeGreaterThan(0.35);
  const mid = (await arcadeState(page))!;
  expect(mid.zone.offset).toBeLessThan(0.65 * room);
  expect(mid.zone.glow).toBeGreaterThan(0.2);
  // just short of the limit: the view (nearly) at the zone's right edge (the limit in sight),
  // the fire further out of sight: its glow fainter
  await expect
    .poll(async () => {
      await putAt(0.97);
      const s = (await arcadeState(page))!;
      return s.zone.cols - s.window.cols - s.zone.offset;
    })
    .toBeLessThan(0.08 * room);
  const ahead = (await arcadeState(page))!;
  expect(ahead.zone.glow).toBeLessThan(mid.zone.glow);
  // the view keeps its cells: only where it stands changes
  expect(ahead.window.cols).toBeCloseTo(start.window.cols, 1);
});

test('standing still, the fire ends the run; R starts a new run; Escape gives it up: the menu over its cave, Play a new one', async ({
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
  const seed = await field(page, 'arcadeSeed');
  // Escape in the countdown: a rock on the player, then the menu over the same cave
  await page.keyboard.press('Escape');
  await expect
    .poll(() => (field(page, 'arcadeOver') as Promise<Over | null>).then((o) => o?.cause))
    .toBe('quit');
  await waitMenu(page);
  expect(await field(page, 'arcadeSeed')).toBe(seed);
  expect(await field(page, 'arcadeCountdown')).toBeNull();
  expect((await arcadeState(page))?.tick).toBe(0);
  // Play: a new run on a new cave
  await page.keyboard.press('Enter');
  await expect.poll(() => field(page, 'arcadeMenu')).toBe(false);
  await countdown(page, 3);
  expect(await field(page, 'arcadeSeed')).not.toBe(seed);
  // Escape, Escape: the run given up, then the main menu
  await page.keyboard.press('Escape');
  await waitMenu(page);
  await page.keyboard.press('Escape');
  await waitScene(page, 'Menu');
});

test('a run given up: no best, nothing sent; given up or lost on the start, no statistics', async ({
  page,
}) => {
  await preload(page, participating);
  const w = await mockWorker(page);
  await openArcade(page);
  // well into the run: given up
  await live(page, 120);
  const seed = await field(page, 'arcadeSeed');
  await page.keyboard.press('Escape');
  const quit = (await expect
    .poll(() => field(page, 'arcadeOver'))
    .toBeTruthy()
    .then(() => field(page, 'arcadeOver'))) as Over;
  expect(quit.cause).toBe('quit');
  expect(quit.ms).toBeGreaterThanOrEqual(120 * 25);
  await waitMenu(page);
  expect(await field(page, 'arcadeSeed')).toBe(seed);
  // the cave as it was: its run stopped
  const stopped = (await arcadeState(page))!.tick;
  await page.waitForTimeout(500);
  expect((await arcadeState(page))!.tick).toBe(stopped);
  // no best on the panel, nothing sent or queued
  const texts = await page.evaluate(() =>
    (window as unknown as { __pcTexts: () => { text: string }[] })
      .__pcTexts()
      .map((b) => b.text)
      .join('|'),
  );
  expect(texts).not.toContain('Best: ');
  expect(w.submitted).toHaveLength(0);
  expect((await page.evaluate((k) => localStorage.getItem(k), PENDING_KEY)) ?? '[]').toBe('[]');
  // Play: a new cave; standing still, the fire ends it on the start: its best kept and sent, the
  // save written (with whatever was counted so far): no arcade statistics at all
  await clickButton(page, 'arcadePlay');
  await expect.poll(() => field(page, 'arcadeMenu')).toBe(false);
  const second = await field(page, 'arcadeSeed');
  expect(second).not.toBe(seed);
  const over = await waitOver(page);
  expect(over.cause).toBe('red');
  await expect.poll(() => w.submitted.length).toBe(1);
  expect(arcade.parseArcadeRun(w.submitted[0]!.run)!.seed).toBe(second);
  const save = (await storedSave(page))!;
  expect(save.arcade?.best).toBe(over.ms);
  expect(save.stats).toBeTruthy();
  for (const device of Object.values(save.play?.devices ?? {}))
    expect(device.arcade).toBeUndefined();
});

test('the arcade menu: Ranking and back return to it, Menu and Escape go to the main menu', async ({
  page,
}) => {
  await preload(page);
  await openArcadeMenu(page);
  await clickButton(page, 'arcadeRanking');
  await waitScene(page, 'ArcadeRanking');
  await page.keyboard.press('Escape');
  await waitMenu(page);
  await clickButton(page, 'back');
  await waitScene(page, 'Menu');
  await clickButton(page, 'arcade');
  await waitMenu(page);
  await page.keyboard.press('Escape');
  await waitScene(page, 'Menu');
  // the keys: Play is focused at once, one arrow down focuses Ranking; Enter opens it
  await clickButton(page, 'arcade');
  await waitMenu(page);
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await waitScene(page, 'ArcadeRanking');
});

test("the heading's ✕ gives the run up, as Escape; past the start, counted as a run given up", async ({
  page,
}) => {
  await preload(page);
  await openArcadeMenu(page);
  // on the menu: no ✕ (its panel has Menu)
  expect(((await field(page, 'arcadeHud')) as Pc).quit).toBeUndefined();
  await clickButton(page, 'arcadePlay');
  await live(page, 40);
  // the player put on a piece (the console's run): a run given up there counts
  const piece = await page.evaluate(() => {
    const run = (window as unknown as { arcadeRun: arcade.ArcadeRun }).arcadeRun;
    run.player.x = 60;
    return run.pieceAt(60);
  });
  expect(piece).not.toBe(arcade.START_PIECE);
  const [x, y] = ((await field(page, 'arcadeHud')) as Record<string, [number, number]>).quit!;
  await page.mouse.click(x, y);
  await expect
    .poll(async () => ((await field(page, 'arcadeOver')) as Over | null)?.cause)
    .toBe('quit');
  await waitMenu(page);
  expect(((await field(page, 'arcadeHud')) as Pc).quit).toBeUndefined();
  // the statistics: one run, given up (no best, no piece)
  await expect
    .poll(async () => {
      const save = await storedSave(page);
      return Object.values(save?.play?.devices ?? {}).map((d) => d.arcade);
    })
    .toEqual([
      expect.objectContaining({ runs: 1, bestMs: 0, pieces: {}, deathTimes: { 'quit:0': 1 } }),
    ]);
});

test('the arcade ranking, a phone turned: the board fetched shown again, still scrolling', async ({
  page,
}) => {
  const rows = Array.from({ length: 40 }, (_, i) => ({
    by: 'ABC',
    ticks: 9000 - i * 100,
    at: AT + i,
  }));
  await mockWorker(page, { rows });
  await page.setViewportSize({ width: 360, height: 740 });
  await preload(page);
  await openArcadeMenu(page);
  await clickButton(page, 'arcadeRanking');
  await waitScene(page, 'ArcadeRanking');
  await expect.poll(() => field(page, 'arcadeRankingState')).toBe('rows');
  // landscape, then portrait again: laid out again at once each time (not left loading)
  for (const size of [
    { width: 740, height: 360 },
    { width: 360, height: 740 },
  ]) {
    // marked stale: only the layout made for the new size writes it again
    await page.evaluate(() => {
      (window as unknown as { __pc: Pc }).__pc.arcadeRankingState = 'stale';
    });
    await page.setViewportSize(size);
    await expect.poll(() => field(page, 'arcadeRankingState')).toBe('rows');
    expect(((await field(page, 'arcadeRankingRows')) as unknown[]).length).toBe(40);
  }
  // the list still scrolls (End: to its bottom)
  await page.keyboard.press('End');
  await expect.poll(() => field(page, 'arcadeRankingScrollY')).toBeGreaterThan(0);
});

test('the arcade menu shows the best after a run, with its place', async ({ page }) => {
  await preload(page, participating);
  await mockWorker(page, { rows: [{ by: 'ABC', ticks: 400, at: AT }] });
  await openArcade(page);
  const over = await waitOver(page);
  expect(over.best).toBe(true);
  // the run sent and ranked, then Escape: the main menu; Arcade again: its menu
  await expect.poll(async () => ((await field(page, 'arcadeOver')) as Over).sent).toBe('ranked');
  await page.keyboard.press('Escape');
  await waitScene(page, 'Menu');
  await clickButton(page, 'arcade');
  await waitMenu(page);
  await expect
    .poll(async () =>
      page.evaluate(() =>
        (window as unknown as { __pcTexts: () => { text: string }[] })
          .__pcTexts()
          .map((b) => b.text)
          .join('|'),
      ),
    )
    .toContain('Best: ');
  await expect.poll(() => field(page, 'arcadeMenuRank')).toBe(1);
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
  // the end screen's third button (Play again, Ranking, Menu): the main menu
  const buttons = (
    (await page.evaluate(() =>
      (
        window as unknown as {
          __pcTexts: () => { button: boolean; x: number; y: number; w: number; h: number }[];
        }
      ).__pcTexts(),
    )) as { button: boolean; x: number; y: number; w: number; h: number }[]
  )
    .filter((b) => b.button)
    .sort((a, b) => a.y - b.y);
  const menu = buttons[2]!;
  await page.mouse.click(menu.x + menu.w / 2, menu.y + menu.h / 2);
  await waitScene(page, 'Menu');
});

test("a run ranked, then Menu: the main menu; Arcade again, its menu says the run's place", async ({
  page,
}) => {
  await preload(page, participating);
  // the board with the run once ranked (second)
  await mockWorker(page, {
    rows: [
      { by: 'XYZ', ticks: 900, at: AT - 1 },
      { by: 'ABC', ticks: 400, at: AT },
    ],
    submit: { ok: true, rank: 2, ticks: 400, at: AT },
  });
  await openArcade(page);
  const over = await waitOver(page);
  expect(over.sent).toBe('ranked');
  expect(over.rank).toBe(2);
  // the end screen's Menu button (its third): the main menu, then Arcade again
  // its buttons answer the pointer from the frame after they were made: a moment first
  await page.waitForTimeout(500);
  const buttons = (
    (await page.evaluate(() =>
      (
        window as unknown as {
          __pcTexts: () => { button: boolean; x: number; y: number; w: number; h: number }[];
        }
      ).__pcTexts(),
    )) as { button: boolean; x: number; y: number; w: number; h: number }[]
  )
    .filter((b) => b.button)
    .sort((a, b) => a.y - b.y);
  const menu = buttons[2]!;
  await page.mouse.click(menu.x + menu.w / 2, menu.y + menu.h / 2);
  await waitScene(page, 'Menu');
  await clickButton(page, 'arcade');
  await waitMenu(page);
  await expect.poll(() => field(page, 'arcadeMenuRank')).toBe(2);
  await expect
    .poll(() =>
      page.evaluate(() =>
        (window as unknown as { __pcTexts: () => { text: string }[] })
          .__pcTexts()
          .map((b) => b.text)
          .join('|'),
      ),
    )
    .toContain('Top 100: rank 2');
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
  test.use({ hasTouch: true, deviceScaleFactor: 2 });

  /** One finger (id 1) down, moved or lifted at (x, y), CSS px. */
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
  const dpad = async (page: Page) => {
    await expect.poll(() => field(page, 'dpad')).toBeTruthy();
    return (await field(page, 'dpad')) as Record<
      'up' | 'down' | 'left' | 'right',
      [number, number]
    >;
  };
  const playerX = async (page: Page) => (await arcadeState(page))!.player.x;

  for (const [name, viewport] of [
    ['portrait', { width: 390, height: 740 }],
    ['landscape', { width: 740, height: 360 }],
  ] as const)
    test.describe(name, () => {
      test.use({ viewport });

      test('the d-pad is the control, hidden on the menu with its place kept: Right held walks right, let go it stops; a drag on the cave does nothing', async ({
        page,
      }) => {
        await preload(page);
        await openArcadeMenu(page);
        // the menu: no d-pad, its place kept: the window of cells the same for the countdown
        expect(await field(page, 'dpad')).toBeNull();
        const menuState = (await arcadeState(page))!;
        await clickButton(page, 'arcadePlay');
        await expect.poll(() => field(page, 'arcadeMenu')).toBe(false);
        await countdown(page, 3);
        const pad = await dpad(page);
        const counting = (await arcadeState(page))!.window;
        for (const k of ['x', 'y', 'w', 'h'] as const)
          expect(Math.abs(counting[k] - menuState.window[k])).toBeLessThan(0.5);
        // as in a level: at the bottom, centred, in portrait; at the right side in landscape
        if (name === 'portrait') {
          expect(pad.down[1]).toBeGreaterThan(viewport.height * 0.8);
          expect(Math.abs(pad.up[0] - viewport.width / 2)).toBeLessThan(2);
        } else {
          expect(pad.left[0]).toBeGreaterThan(viewport.width * 0.7);
          expect(Math.abs(pad.left[1] - viewport.height / 2)).toBeLessThan(2);
        }
        await countdown(page, 0);
        await live(page, 1);
        const cdp = await page.context().newCDPSession(page);
        // a drag on the cave, away from the d-pad: no joystick any more
        const before = await playerX(page);
        await touch(cdp, 'touchStart', 60, 200);
        for (let i = 1; i <= 10; i++) await touch(cdp, 'touchMove', 60 + i * 10, 200);
        await page.waitForTimeout(400);
        await touch(cdp, 'touchEnd', 160, 200);
        expect(await playerX(page)).toBe(before);
        // Right held: it walks on, at most 10 steps a second
        const t0 = (await arcadeState(page))!.tick;
        await touch(cdp, 'touchStart', ...pad.right);
        await expect
          .poll(() => playerX(page), { timeout: 5000 })
          .toBeGreaterThanOrEqual(before + 3);
        await touch(cdp, 'touchEnd', ...pad.right);
        const s = (await arcadeState(page))!;
        expect(s.player.x - before).toBeLessThanOrEqual((s.tick - t0) / 4 + 1);
        // let go: it stands
        await page.waitForTimeout(150);
        const after = await playerX(page);
        await page.waitForTimeout(400);
        expect(await playerX(page)).toBe(after);
      });
    });

  /** The d-pad's touch area, CSS px: its buttons and half a button around them, on the screen. */
  const padBox = (pad: Record<'up' | 'down' | 'left' | 'right', [number, number]>) => {
    const size = pad.left[1] - pad.up[1];
    const x = Math.max(0, pad.left[0] - size);
    const y = Math.max(0, pad.up[1] - size);
    return { x, y, r: pad.right[0] + size, b: pad.down[1] + size };
  };
  type Win = ArcadeState['window'];
  /**
   * The window once laid out again for a new screen: its size no longer `was`'s (the rows easing
   * in at the start change it by less than a pixel a frame).
   */
  const newWindow = async (page: Page, was: Win | null): Promise<Win> => {
    if (was)
      await expect
        .poll(async () => {
          const win = (await arcadeState(page))!.window;
          return Math.max(Math.abs(win.w - was.w), Math.abs(win.h - was.h));
        })
        .toBeGreaterThan(5);
    return (await arcadeState(page))!.window;
  };
  const SIZES = [
    { width: 740, height: 360 },
    { width: 900, height: 520 },
    { width: 320, height: 568 },
  ];

  test('every screen sees the same window of cells, clear of the d-pad; a resize keeps the run going', async ({
    page,
  }) => {
    await preload(page);
    await page.setViewportSize(SIZES[0]!);
    await openArcade(page);
    // the countdown: the run stands at its start; the window fits each screen beside or above
    // the d-pad, and shows the same cells
    await countdown(page, 2);
    const atStart: Win[] = [];
    const boxes: ReturnType<typeof padBox>[] = [];
    for (const size of SIZES) {
      await page.setViewportSize(size);
      const win = await newWindow(page, atStart.at(-1) ?? null);
      expect((await arcadeState(page))!.tick).toBe(0);
      // laid out again with the window (null until drawn): the d-pad for this screen
      const pad = await dpad(page);
      const box = padBox(pad);
      // under the heading, on the screen, centred in its free space, not under the d-pad
      expect(win.y).toBeGreaterThanOrEqual(39);
      expect(win.x).toBeGreaterThanOrEqual(-0.01);
      expect(win.x + win.w).toBeLessThanOrEqual(size.width + 0.01);
      expect(win.y + win.h).toBeLessThanOrEqual(size.height + 0.01);
      if (size.width > size.height) expect(win.x + win.w).toBeLessThanOrEqual(box.x + 0.01);
      else expect(win.y + win.h).toBeLessThanOrEqual(box.y + 0.01);
      atStart.push(win);
      boxes.push(box);
    }
    // the columns exactly; the rows still easing in at the start (by a tenth or so, the same on
    // every screen at the same moment): settled, they are compared exactly at the end
    for (const win of atStart.slice(1)) {
      expect(win.cols).toBe(atStart[0]!.cols);
      expect(Math.abs(win.rows - atStart[0]!.rows)).toBeLessThan(0.25);
    }
    // the run going: a resize lays the window out again, the run goes on
    await countdown(page, 0);
    await live(page, 20);
    const before = (await arcadeState(page))!;
    await page.setViewportSize(SIZES[0]!);
    const win = await newWindow(page, before.window);
    expect(win.x + win.w).toBeLessThanOrEqual(padBox(await dpad(page)).x + 0.01);
    await live(page, before.tick + 20);
    // the run over (it stood still): its last view, the rows settled, the same cells on every
    // screen; no d-pad on the end screen, its place kept: the window clear of it as in the run
    await waitOver(page);
    await page.waitForTimeout(2000);
    const atEnd: Win[] = [];
    for (const [i, size] of SIZES.entries()) {
      await page.setViewportSize(size);
      const win = await newWindow(page, atEnd.at(-1) ?? null);
      expect(await field(page, 'dpad')).toBeNull();
      const box = boxes[i]!;
      expect(win.y).toBeGreaterThanOrEqual(39);
      if (size.width > size.height) expect(win.x + win.w).toBeLessThanOrEqual(box.x + 0.01);
      else expect(win.y + win.h).toBeLessThanOrEqual(box.y + 0.01);
      atEnd.push(win);
    }
    for (const win of atEnd.slice(1)) {
      expect(win.cols).toBe(atEnd[0]!.cols);
      expect(win.rows).toBeCloseTo(atEnd[0]!.rows, 3);
    }
    expect(atEnd[0]!.cols).toBeGreaterThan(atStart[0]!.cols);
    // Escape on the end screen: the main menu
    await page.keyboard.press('Escape');
    await waitScene(page, 'Menu');
  });

  test('Right held through "GO !" walks at GO; a new run while it is held starts with nothing held', async ({
    page,
  }) => {
    await preload(page);
    await openArcade(page);
    const pad = await dpad(page);
    await countdown(page, 2);
    const start = await playerX(page);
    const cdp = await page.context().newCDPSession(page);
    await touch(cdp, 'touchStart', ...pad.right);
    await countdown(page, 0);
    await expect.poll(() => playerX(page), { timeout: 5000 }).toBeGreaterThan(start);
    // R: a new run, the finger still down on the d-pad: it does not walk in the new run
    await page.keyboard.press('r');
    await countdown(page, 3);
    const again = await playerX(page);
    await live(page, 16);
    expect(await playerX(page)).toBe(again);
    await touch(cdp, 'touchEnd', ...pad.right);
  });
});

/** Gives the run at hand `n` keys (the dev build's window.arcadeRun). */
const carryKeys = (page: Page, n: number) =>
  page.evaluate((n) => {
    (window as unknown as { arcadeRun: { keys: number } }).arcadeRun.keys = n;
  }, n);
const hud = async (page: Page) => (await arcadeState(page))!.hud;

test('the keys carried show from the first one in every run, not only the first run', async ({
  page,
}) => {
  await preload(page);
  await openArcade(page);
  await carryKeys(page, 3);
  await expect.poll(async () => (await hud(page)).keys.length).toBe(3);
  const first = (await hud(page)).keys;
  // a new run: the icons of the last one are gone with it, the new ones start beside the time
  await page.keyboard.press('r');
  await expect.poll(async () => (await hud(page)).keys.length).toBe(0);
  for (const n of [1, 2, 5]) {
    await carryKeys(page, n);
    await expect.poll(async () => (await hud(page)).keys.length).toBe(n);
    expect((await hud(page)).keys[0]).toBe(first[0]);
  }
});

test("the heading's texts follow the screen's size during a run", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await preload(page);
  await openArcade(page);
  const small = (await hud(page)).timeSize;
  await page.setViewportSize({ width: 2560, height: 1440 });
  await expect.poll(async () => (await hud(page)).timeSize).toBe(small * 2);
  await page.setViewportSize({ width: 1280, height: 720 });
  await expect.poll(async () => (await hud(page)).timeSize).toBe(small);
});

test("a new run leaves nothing of the last one behind: the texts' canvases stay as many", async ({
  page,
}) => {
  await preload(page);
  await openArcade(page);
  await page.keyboard.press('r');
  await expect.poll(() => field(page, 'arcadeCountdown')).toBe(3);
  const canvases = await field(page, 'canvases');
  for (let n = 0; n < 4; n++) {
    const seed = await field(page, 'arcadeSeed');
    await page.keyboard.press('r');
    await expect.poll(() => field(page, 'arcadeSeed')).not.toBe(seed);
  }
  expect(await field(page, 'canvases')).toBe(canvases);
});
