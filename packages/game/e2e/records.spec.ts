import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page, type Route } from '@playwright/test';
import { levelFingerprint, parseSolution, type Dir } from '@puzzlecave/core';
import { parseTmx } from '@puzzlecave/tiled';
import { goToLevel } from './select';
import { encodedSave, storedSave } from './storedSave';

// pc-56: the first level of Hard (a chapter with a ranking), the shortest ranked solution. The
// development server is in author mode: every level is playable without unlocking it.
const ID = 'pc-56';
// pc-01: Easy, no ranking
const EASY = 'pc-01';
const levelsDir = new URL('../../../levels/', import.meta.url);
const read = (name: string) => readFileSync(fileURLToPath(new URL(name, levelsDir)), 'utf8');
const FP = levelFingerprint(parseTmx(read(`${ID}.tmx`), ID, (src) => read(src)));
const solution = parseSolution(read(`solutions/${ID}.sol`));
const easySolution = parseSolution(read(`solutions/${EASY}.sol`));
const N = solution.length;
const letters = (moves: readonly Dir[]) => moves.map((d) => d[0]!.toUpperCase()).join('');
const KEY = { up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight' } as const;
const PENDING_KEY = 'puzzlecave.records.pending';
const LIVE_KEY = 'puzzlecave.records.live';
/** the date the mocked Worker gives an accepted entry */
const AT = Date.UTC(2026, 11, 5, 9);

type Pc = Record<string, unknown>;
const debug = (page: Page): Promise<Pc> =>
  page.evaluate(() => (window as unknown as { __pc?: Pc }).__pc ?? {});
const field = async (page: Page, k: string) => (await debug(page))[k];
// a scene change goes through a fade: always polled
const waitScene = (page: Page, name: string) => expect.poll(() => field(page, 'scene')).toBe(name);
/** A toast (role status, `★ text ★`): achievements earned by the run may come first (3.2 s each). */
const toast = (page: Page, text: string) =>
  expect(page.getByRole('status').filter({ hasText: text })).toBeVisible({ timeout: 25_000 });

test.use({ locale: 'en-US' });
// a run, its toasts queued behind the achievements' ones, and maybe a reload
test.setTimeout(90_000);

interface Submitted {
  level: string;
  mode: string;
  moves: string;
  by: string;
  fp: string;
}

type SubmitReply = 'abort' | Record<string, unknown>;

/** The mocked records Worker: what it answers, and what it was sent. */
interface Worker {
  best: Record<string, unknown>;
  board: { entries: unknown[] };
  submit: SubmitReply;
  submitted: Submitted[];
}

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, POST, OPTIONS',
  'access-control-allow-headers': 'content-type',
};

/** A ranking of `count` entries led by the saved solution: the run enters (count < 10). */
const bestEntering = (count = 3) => ({
  [ID]: { top: { moves: N, by: null }, cutoff: null, count, fp: FP },
});

async function mockWorker(page: Page, init: Partial<Worker> = {}): Promise<Worker> {
  const w: Worker = {
    best: bestEntering(),
    board: { entries: [] },
    submit: { ok: true, moves: N, rank: 3, record: false, at: AT },
    submitted: [],
    ...init,
  };
  // the e2e builds fetch the records only for a page that opts in (src/records/api.ts)
  await page.addInitScript(() => localStorage.setItem('puzzlecave.e2e.records', '1'));
  await page.route('http://records.test/**', async (route: Route) => {
    const req = route.request();
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    const url = new URL(req.url());
    if (url.pathname === '/best') return route.fulfill({ json: w.best, headers: CORS });
    if (url.pathname === '/board') return route.fulfill({ json: w.board, headers: CORS });
    if (url.pathname === '/submit') {
      if (w.submit === 'abort') return route.abort('internetdisconnected');
      w.submitted.push(req.postDataJSON() as Submitted);
      return route.fulfill({ json: w.submit, headers: CORS });
    }
    return route.abort();
  });
  return w;
}

/** Writes a save in the storage before the page loads (only the first time: a reload keeps it). */
async function preload(page: Page, save: object): Promise<void> {
  await page.addInitScript(
    (encoded) => {
      if (!localStorage.getItem('puzzlecave.save.v1'))
        localStorage.setItem('puzzlecave.save.v1', encoded);
    },
    encodedSave({ version: 2, settings: {}, levels: {}, replays: {}, ...save }),
  );
}

const storage = (page: Page, key: string) => page.evaluate((k) => localStorage.getItem(k), key);

/** The menu, then the select screen on `id`; the live records fetched first (when mocked). */
async function toLevel(page: Page, id: string, live = true): Promise<void> {
  await page.goto('/');
  await waitScene(page, 'Menu');
  // the live table is read when the result is laid out: fetched and cached before the run
  if (live) await expect.poll(() => storage(page, LIVE_KEY)).toContain(ID);
  await page.keyboard.press('Enter');
  await waitScene(page, 'Select');
  await goToLevel(page, id);
}

/** Plays `moves` on the selected level, up to the result screen with its medals shown. */
async function play(page: Page, moves: readonly Dir[]): Promise<void> {
  await page.keyboard.press('Enter');
  await waitScene(page, 'Game');
  for (const d of moves) await page.keyboard.press(KEY[d]);
  await waitScene(page, 'Result');
  await expect.poll(() => field(page, 'resultAnimDone'), { timeout: 15_000 }).toBe(true);
}

/** The ranked run, up to its offer. */
async function playToOffer(page: Page): Promise<void> {
  await play(page, solution);
  await expect
    .poll(() => field(page, 'recordOffer'))
    .toEqual({ kind: 'optimum', from: null, to: N });
}

/** Clicks the button labelled `label` on the screen on top (read again until the click lands). */
async function clickText(page: Page, label: string, then: () => Promise<unknown>): Promise<void> {
  await expect(async () => {
    const boxes = await page.evaluate(() =>
      (
        window as unknown as {
          __pcTexts: () => {
            text: string;
            x: number;
            y: number;
            w: number;
            h: number;
            button: boolean;
          }[];
        }
      ).__pcTexts(),
    );
    const b = boxes.find((t) => t.button && t.text.trim() === label);
    expect(b, `a button "${label}"`).toBeDefined();
    await page.mouse.click(b!.x + b!.w / 2, b!.y + b!.h / 2);
    await then();
  }).toPass({ timeout: 10_000 });
}

test('a signed send: the entry, a blocked trigram, then J.P; the save keeps it', async ({
  page,
}) => {
  const worker = await mockWorker(page);
  await toLevel(page, ID);
  await playToOffer(page);
  expect(await field(page, 'recordOfferText')).toBe(`You found the optimum (${N} moves)! Sign it?`);

  // Sign: focused with an arrow, pressed with Enter; the entry starts at AAA (no initials saved)
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect.poll(() => field(page, 'trigramOpen')).toBe(true);
  expect(await field(page, 'trigram')).toBe('AAA');

  // a blocked trigram: said so, the entry stays
  for (const k of ['k', 'k', 'k']) await page.keyboard.press(k);
  await expect.poll(() => field(page, 'trigram')).toBe('KKK');
  await page.keyboard.press('Enter');
  await expect.poll(() => field(page, 'trigramBlocked')).toBe(true);
  expect(await field(page, 'trigramOpen')).toBe(true);
  expect(worker.submitted).toEqual([]);

  // back to the first letter (right from the last wraps), then J.P: a separator in the middle
  await page.keyboard.press('ArrowRight');
  await expect.poll(() => field(page, 'trigramCursor')).toBe(0);
  for (const k of ['j', '.', 'p']) await page.keyboard.press(k);
  await expect.poll(() => field(page, 'trigram')).toBe('J.P');
  await page.keyboard.press('Enter');

  await expect.poll(() => worker.submitted.length).toBe(1);
  expect(worker.submitted[0]).toEqual({
    level: ID,
    mode: 'normal',
    moves: letters(solution),
    by: 'J.P',
    fp: FP,
  });
  expect(await field(page, 'recordOffer')).toBeNull();
  await toast(page, 'Sent: rank 3!');
  const save = await storedSave(page);
  expect(save?.trigram).toBe('J.P');
  expect(save?.sent).toEqual([{ level: ID, at: AT }]);

  // answered: leaving sends nothing more
  await page.keyboard.press('Escape');
  await waitScene(page, 'Select');
  expect(worker.submitted).toHaveLength(1);
});

test('the Next button without an answer: sent anonymously, once', async ({ page }) => {
  const worker = await mockWorker(page, {
    submit: { ok: true, moves: N, rank: 1, record: false, at: AT },
  });
  await toLevel(page, ID);
  await playToOffer(page);
  await clickText(page, 'Next', () => waitScene(page, 'Game'));
  await expect.poll(() => worker.submitted.length).toBe(1);
  expect(worker.submitted[0]!.by).toBe('???');
  expect(worker.submitted[0]!.moves).toBe(letters(solution));
  await toast(page, 'Record sent!');
  expect(worker.submitted).toHaveLength(1);
  // an anonymous send does not make initials
  expect((await storedSave(page))?.trigram).toBeUndefined();
});

test('a not-ranked answer: the top 10 moved on', async ({ page }) => {
  const worker = await mockWorker(page, {
    submit: { ok: false, reason: 'not-ranked', cutoff: N },
  });
  await toLevel(page, ID);
  await playToOffer(page);
  // Anonymous: focused with two arrows (Sign, then Anonymous)
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect.poll(() => worker.submitted.length).toBe(1);
  expect(worker.submitted[0]!.by).toBe('???');
  await toast(page, 'The top 10 moved on meanwhile');
  expect((await storedSave(page))?.sent).toBeUndefined();
  expect(await storage(page, PENDING_KEY)).not.toContain(ID);
});

test('offline: kept as pending, then sent at the next launch', async ({ page }) => {
  const worker = await mockWorker(page, { submit: 'abort' });
  await preload(page, { trigram: 'ABC' });
  await toLevel(page, ID);
  await playToOffer(page);
  // Sign, then OK at once: the saved initials
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect.poll(() => field(page, 'trigram')).toBe('ABC');
  await page.keyboard.press('Enter');
  await expect.poll(() => field(page, 'recordSentBy')).toBe('ABC');
  await toast(page, 'No connection: it will be sent later');
  expect(worker.submitted).toEqual([]);
  const pending = JSON.parse((await storage(page, PENDING_KEY)) ?? '[]') as Submitted[];
  expect(pending).toEqual([
    { level: ID, mode: 'normal', moves: letters(solution), by: 'ABC', fp: FP },
  ]);

  // online again: the next launch sends it, after the live records
  worker.submit = { ok: true, moves: N, rank: 2, record: false, at: AT };
  await page.reload();
  await expect.poll(() => worker.submitted.length).toBe(1);
  expect(worker.submitted[0]).toEqual(pending[0]);
  await expect.poll(() => storage(page, PENDING_KEY)).toBe('[]');
  await expect.poll(async () => (await storedSave(page))?.sent).toEqual([{ level: ID, at: AT }]);
});

test('the ranking from the select screen: rows, own entry lit, labels, Back', async ({ page }) => {
  const AT2 = Date.UTC(2026, 11, 3, 10);
  await mockWorker(page, {
    board: {
      entries: [
        { rank: 1, moves: N - 2, by: 'ABC+', at: null, mode: 'normal' },
        { rank: 2, moves: N, by: null, at: null, mode: 'normal' },
        { rank: 3, moves: N, by: 'J.P', at: AT, mode: 'normal' },
        { rank: 4, moves: N + 1, by: '???', at: AT2, mode: 'master' },
      ],
    },
  });
  await preload(page, { trigram: 'J.P', sent: [{ level: ID, at: AT }] });
  await toLevel(page, ID);
  await expect.poll(() => field(page, 'rankingButton')).not.toBeNull();
  await page.keyboard.press('c');
  await waitScene(page, 'Ranking');
  await expect.poll(() => field(page, 'rankingState')).toBe('rows');
  const rows = (await field(page, 'rankingRows')) as {
    rank: number;
    moves: number;
    label: string;
    date: string;
    mine: boolean;
  }[];
  expect(rows.map((r) => [r.rank, r.moves, r.label, r.mine])).toEqual([
    [1, N - 2, 'ABC+', false],
    [2, N, '???', false],
    [3, N, 'J.P', true],
    [4, N + 1, '???', false],
  ]);
  expect(rows[0]!.date).toBe('—');
  expect(rows[2]!.date).not.toBe('—');
  expect(await field(page, 'rankingLegend')).toBe(true);

  await clickText(page, '‹ Back', () => waitScene(page, 'Select'));
  expect(await field(page, 'levelId')).toBe(ID);
});

test('the ranking from the result: nothing sent, the offer again, sent once on leaving', async ({
  page,
}) => {
  const worker = await mockWorker(page);
  await toLevel(page, ID);
  await playToOffer(page);
  await clickText(page, 'Ranking', () => waitScene(page, 'Ranking'));
  await expect.poll(() => field(page, 'rankingState')).toBe('empty');
  await page.keyboard.press('Escape');
  await waitScene(page, 'Result');
  expect(worker.submitted).toEqual([]);
  await expect
    .poll(() => field(page, 'recordOffer'))
    .toEqual({ kind: 'optimum', from: null, to: N });
  expect(worker.submitted).toEqual([]);

  // left without an answer: sent anonymously, once
  await page.keyboard.press('Escape');
  await waitScene(page, 'Select');
  await expect.poll(() => worker.submitted.length).toBe(1);
  expect(worker.submitted[0]!.by).toBe('???');
  await toast(page, 'Sent: rank 3!');
  expect(worker.submitted).toHaveLength(1);
});

test('Watch replay from the result: nothing sent, the offer again, sent once on leaving', async ({
  page,
}) => {
  const worker = await mockWorker(page);
  await toLevel(page, ID);
  await playToOffer(page);
  await clickText(page, 'Watch replay', () => waitScene(page, 'Replay'));
  // a while in the replay player: still nothing sent
  await expect.poll(() => field(page, 'replayTotal')).toBe(N);
  await page.waitForTimeout(300);
  expect(worker.submitted).toEqual([]);
  await page.keyboard.press('Escape');
  await waitScene(page, 'Result');
  await expect
    .poll(() => field(page, 'recordOffer'))
    .toEqual({ kind: 'optimum', from: null, to: N });
  expect(worker.submitted).toEqual([]);

  // left without an answer: sent anonymously, once
  await page.keyboard.press('Escape');
  await waitScene(page, 'Select');
  await expect.poll(() => worker.submitted.length).toBe(1);
  expect(worker.submitted[0]!.by).toBe('???');
  await toast(page, 'Sent: rank 3!');
  expect(worker.submitted).toHaveLength(1);
});

test('no offer when the run does not enter the full top 10', async ({ page }) => {
  // the 10th has the run's moves: a tie does not enter
  const worker = await mockWorker(page, {
    best: { [ID]: { top: { moves: N, by: null }, cutoff: N, count: 10, fp: FP } },
  });
  await toLevel(page, ID);
  await play(page, solution);
  expect(await field(page, 'recordOffer')).toBeNull();
  expect(await field(page, 'trigramOpen')).toBe(false);
  await page.keyboard.press('Escape');
  await waitScene(page, 'Select');
  expect(await field(page, 'recordSentBy')).toBeUndefined();
  expect(worker.submitted).toEqual([]);
});

test('no offer, and no Ranking button, on an unranked level', async ({ page }) => {
  const worker = await mockWorker(page);
  await toLevel(page, EASY);
  await expect.poll(() => field(page, 'rankingButton')).toBeNull();
  await play(page, easySolution);
  expect(await field(page, 'recordOffer')).toBeNull();
  await page.keyboard.press('Escape');
  await waitScene(page, 'Select');
  expect(await field(page, 'recordSentBy')).toBeUndefined();
  expect(worker.submitted).toEqual([]);
});
