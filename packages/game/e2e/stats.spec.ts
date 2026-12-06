import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import { parseSolution } from '@puzzlecave/core';

const solution = parseSolution(
  readFileSync(
    fileURLToPath(new URL('../../../levels/solutions/pc-01.sol', import.meta.url)),
    'utf8',
  ),
);
const KEY = { up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight' } as const;
const debug = (page: Page) =>
  page.evaluate(() => (window as unknown as { __pc?: Record<string, unknown> }).__pc ?? {});
const scene = async (page: Page) => (await debug(page)).scene;

interface Level {
  level: string;
  completed: boolean;
  attempts: number;
  winAt?: number;
}
interface Body {
  id: string;
  device: string;
  seq: number;
  launches: number;
  levels: Level[];
}

test.use({ locale: 'en-US' });

test('a won level reaches the Worker with its attempts', async ({ page }) => {
  const raw: string[] = [];
  await page.addInitScript(() => {
    // the e2e builds send nothing unless the page opts in (src/stats/api.ts)
    localStorage.setItem('puzzlecave.e2e.stats', '1');
    // a page that can be hidden on demand
    let hidden = false;
    Object.defineProperty(document, 'hidden', { get: () => hidden });
    (window as unknown as { __hide: () => void }).__hide = () => {
      hidden = true;
      document.dispatchEvent(new Event('visibilitychange'));
    };
  });
  await page.route('http://records.test/stats', async (route) => {
    const req = route.request();
    const cors = {
      'access-control-allow-origin': '*',
      'access-control-allow-methods': 'GET, POST, OPTIONS',
      'access-control-allow-headers': 'content-type',
    };
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    raw.push(req.postData() ?? '');
    return route.fulfill({ json: { ok: true }, headers: cors });
  });

  await page.goto('/');
  await expect.poll(() => scene(page)).toBe('Menu');
  await page.keyboard.press('Enter');
  await expect.poll(() => scene(page)).toBe('Select');
  await page.keyboard.press('Enter');
  await expect.poll(() => scene(page)).toBe('Game');
  expect((await debug(page)).levelId).toBe('pc-01');

  // a first run, restarted after a move, then a second one won
  await page.keyboard.press(KEY[solution[0]!]);
  await page.keyboard.press('KeyR');
  for (const d of solution) await page.keyboard.press(KEY[d]);
  await expect.poll(() => scene(page)).toBe('Result');

  // the boot batch was sent: a hidden page sends again only 15 minutes after it. The clock moves
  // on 16 minutes, then the page is hidden until the second batch leaves (a hide while the boot
  // batch's answer is still on its way sends nothing: that send is not over)
  await expect.poll(() => raw.length).toBe(1);
  await page.evaluate(() => {
    const real = Date.now;
    Date.now = () => real() + 16 * 60 * 1000;
  });
  await expect
    .poll(async () => {
      await page.evaluate(() => (window as unknown as { __hide: () => void }).__hide());
      return raw.length;
    })
    .toBeGreaterThanOrEqual(2);

  const bodies = raw.map((r) => JSON.parse(r) as Body);
  const ids = new Set(bodies.map((b) => b.id));
  expect(ids.size).toBe(1);
  expect([...ids][0]).toMatch(/^[A-Za-z0-9_-]{22}$/);
  expect(bodies.some((b) => b.launches >= 1)).toBe(true);
  for (const r of raw) expect(r).not.toMatch(/"(trigram|by)"/);

  // the batches add up to the two attempts; the win is the second one
  let before = 0;
  let win: number | null = null;
  for (const b of bodies) {
    const l = b.levels.find((x) => x.level === 'pc-01');
    if (!l) continue;
    if (l.completed && l.winAt !== undefined && win === null) win = before + l.winAt;
    before += l.attempts;
  }
  expect(before).toBe(2);
  expect(win).toBe(2);
});
