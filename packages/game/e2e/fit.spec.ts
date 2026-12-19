import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import { type Dir, parseSolution } from '@puzzlecave/core';
import { loadPack } from '@puzzlecave/tiled';
import { clickScrolled } from './options';
import { goToLevel } from './select';
import { encodedSave } from './storedSave';

// Silkscreen is wide: every screen, in every language, on a small phone, a phone and a phone in
// landscape, keeps its texts on the screen and its buttons apart.

const levelsDir = new URL('../../../levels/', import.meta.url);
const read = (name: string) => readFileSync(fileURLToPath(new URL(name, levelsDir)), 'utf8');
const chapters = JSON.parse(read('chapters.json')) as { id: string; levels: string[] }[];
const names = Object.fromEntries(
  loadPack(fileURLToPath(levelsDir)).levels.map((l) => [l.id, l.name]),
);
// screenshots of every screen checked (PC_SHOTS=1), git-ignored
const shots = fileURLToPath(new URL('../.oneshot/shots/', import.meta.url));
const KEY = { up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight' } as const;

type Box = {
  text: string;
  x: number;
  y: number;
  w: number;
  h: number;
  button: boolean;
  fixed: boolean;
};
/**
 * The band at the top of the menu screens, CSS px (src/ui.ts HEADER_BAND; not imported: ui.ts
 * loads Phaser). Some of these screens grow the interface past 1280 × 720: the check below only
 * needs a lower bound.
 */
const HEADER_BAND = 48;
const debug = (page: Page) =>
  page.evaluate(() => (window as unknown as { __pc?: Record<string, unknown> }).__pc ?? {});
const field = async (page: Page, k: string) => (await debug(page))[k];
/** The replay's actions for the player (the author's tools, shown in author mode, left out). */
const playerActions = async (page: Page) =>
  ((await field(page, 'replayActions')) as string[]).filter(
    (a) => a !== 'tiled' && a !== 'solution',
  );
const sceneIs = (page: Page, scene: string) => expect.poll(() => field(page, 'scene')).toBe(scene);

const overlap = (a: Box, b: Box) =>
  a.x < b.x + b.w - 0.5 && b.x < a.x + a.w - 0.5 && a.y < b.y + b.h - 0.5 && b.y < a.y + a.h - 0.5;

/** waits two frames, so that what the scene drew last is what the test reads */
const frames = (page: Page) =>
  page.evaluate(
    () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(null)))),
  );

/**
 * A save in `lang`: the first level of every chapter but Easy done in gold (its record and
 * master lines shown, master mode open), pc-40 too; pc-01 not done (its result is a first finish).
 */
function save(lang: string): string {
  const levels: Record<string, unknown> = {};
  const gold = {
    completed: true,
    bestMoves: 999,
    bestTimeMs: 599_990,
    medals: { moves: 'gold', time: 'gold' },
  };
  for (const c of chapters.slice(1)) levels[c.levels[0]!] = gold;
  levels['pc-40'] = gold;
  levels['pc-35'] = {
    ...gold,
    masterBestMoves: 999,
    masterBestTimeMs: 599_990,
    medals: { ...gold.medals, master: 'master' },
  };
  return encodedSave({
    version: 1,
    settings: { lang },
    levels,
    arcade: { best: 3_550 * 25, at: 1 },
  });
}

const LANGS = ['en', 'fr', 'de', 'es', 'it'] as const;
// phones (touch, every language), and PC screens where the interface grows with the screen
// (1.5×, 2×: the 1280×720 layout scaled; English, and German's long words)
const VIEWS = [
  { width: 320, height: 568, touch: true, langs: LANGS },
  { width: 360, height: 740, touch: true, langs: LANGS },
  { width: 740, height: 360, touch: true, langs: LANGS },
  { width: 1920, height: 1080, touch: false, langs: ['en', 'de'] },
  { width: 2560, height: 1440, touch: false, langs: ['en', 'de'] },
] as const;

/**
 * Checks the scene's texts, adding what is wrong to `failures`: on the screen across (and, `tall`,
 * down: a screen that does not scroll), buttons apart (and, `hud`, off the texts).
 */
function checker(
  page: Page,
  { width, height }: { width: number; height: number },
  lang: string,
  failures: string[],
) {
  return async (where: string, hud = false, tall = false) => {
    await frames(page);
    if (process.env.PC_SHOTS)
      await page.screenshot({
        path: `${shots}fit-${width}x${height}-${lang}-${where.replaceAll(' ', '-')}.png`,
      });
    const boxes = (await page.evaluate(() =>
      (window as unknown as { __pcTexts: () => Box[] }).__pcTexts(),
    )) as Box[];
    expect(boxes.length, where).toBeGreaterThan(0);
    const name = (b: Box) => JSON.stringify(b.text.slice(0, 40));
    for (const b of boxes) {
      if (b.x < -0.5 || b.x + b.w > width + 0.5)
        failures.push(`${where}: ${name(b)} x ${b.x.toFixed(1)}..${(b.x + b.w).toFixed(1)}`);
      if (tall && (b.y < -0.5 || b.y + b.h > height + 0.5))
        failures.push(`${where}: ${name(b)} y ${b.y.toFixed(1)}..${(b.y + b.h).toFixed(1)}`);
    }
    for (let i = 0; i < boxes.length; i++)
      for (let j = i + 1; j < boxes.length; j++) {
        const [a, b] = [boxes[i]!, boxes[j]!];
        // content scrolled under the band at the top (fixed) is hidden by it, not over it
        const scrolled = a.fixed !== b.fixed ? (a.fixed ? b : a) : null;
        if (scrolled && scrolled.y < HEADER_BAND) continue;
        if ((a.button && b.button) || (hud && a.button !== b.button))
          if (overlap(a, b)) failures.push(`${where}: ${name(a)} overlaps ${name(b)}`);
      }
    return boxes;
  };
}

// The welcome screen's two steps (the cloud save on: the save first), which do not scroll: all of
// them on the screen, on every view checked below and a small phone in landscape.
for (const { width, height, touch, langs } of [
  ...VIEWS,
  { width: 568, height: 320, touch: true, langs: LANGS },
]) {
  test.describe(`${width}×${height}`, () => {
    test.use({
      viewport: { width, height },
      hasTouch: touch,
      deviceScaleFactor: touch ? 2 : 1,
    });
    for (const lang of langs) {
      test(`the welcome screen fits (${lang})`, async ({ page }) => {
        await page.addInitScript((s) => {
          localStorage.setItem('puzzlecave.save.v1', s);
          localStorage.setItem('puzzlecave.e2e.welcome', '1');
          localStorage.setItem('puzzlecave.e2e.cloud', '1');
        }, save(lang));
        const failures: string[] = [];
        const check = checker(page, { width, height }, lang, failures);
        // the welcome at the first Play (from the menu)
        await page.goto('/');
        await sceneIs(page, 'Menu');
        await page.keyboard.press('Enter');
        await sceneIs(page, 'Welcome');
        // step 1, the save (the cloud on; this save has progress: "Continue my game", the longer
        // label), from the keyboard
        expect(await field(page, 'welcomeStep')).toBe('save');
        await check('welcome save', false, true);
        await page.keyboard.press('ArrowDown');
        await expect.poll(() => field(page, 'focus')).toBe('newGame');
        await page.keyboard.press('Enter');
        // step 2, the questions
        await expect.poll(() => field(page, 'welcomeStep')).toBe('questions');
        await check('welcome', false, true);
        await page.keyboard.press('ArrowDown');
        await page.keyboard.press('Enter');
        await expect.poll(() => field(page, 'trigramOpen')).toBe(true);
        await check('welcome initials entry', false, true);
        await page.keyboard.press('Enter');
        await expect.poll(() => field(page, 'trigramOpen')).toBe(false);
        await check('welcome initials chosen', false, true);
        // Options with the cloud on: the Drive section and its hint, off the buttons
        await page.keyboard.press('ArrowUp');
        await expect.poll(() => field(page, 'focus')).toBe('go');
        await page.keyboard.press('Enter');
        // on to the levels (Play led to the welcome), then back to the menu
        await sceneIs(page, 'Select');
        await page.keyboard.press('Escape');
        await sceneIs(page, 'Menu');
        // Play, Arcade, Options
        for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowDown');
        await page.keyboard.press('Enter');
        await sceneIs(page, 'Options');
        await check('options drive', true);
        expect(failures).toEqual([]);
      });
    }
  });
}

for (const { width, height, touch, langs } of VIEWS) {
  test.describe(`${width}×${height}`, () => {
    test.use({
      viewport: { width, height },
      hasTouch: touch,
      deviceScaleFactor: touch ? 2 : 1,
    });
    for (const lang of langs) {
      test(`every screen fits (${lang})`, async ({ page }) => {
        test.setTimeout(90_000);
        await page.addInitScript((s) => localStorage.setItem('puzzlecave.save.v1', s), save(lang));
        const failures: string[] = [];
        const check = checker(page, { width, height }, lang, failures);

        // the welcome screen first, at the first Play (the e2e builds show it only to a page that
        // asks)
        await page.addInitScript(() => localStorage.setItem('puzzlecave.e2e.welcome', '1'));
        await page.goto('/');
        await sceneIs(page, 'Menu');
        await page.keyboard.press('Enter');
        await sceneIs(page, 'Welcome');
        await check('welcome');
        // the initials' entry, from the keyboard, then confirmed (AAA): shown on their row
        await page.keyboard.press('ArrowDown');
        await page.keyboard.press('Enter');
        await expect.poll(() => field(page, 'trigramOpen')).toBe(true);
        await check('welcome initials entry');
        await page.keyboard.press('Enter');
        await expect.poll(() => field(page, 'trigramOpen')).toBe(false);
        await check('welcome initials chosen');
        // back from the first button to the last one, "Let's go"
        await page.keyboard.press('ArrowUp');
        await expect.poll(() => field(page, 'focus')).toBe('go');
        await page.keyboard.press('Enter');
        // on to the levels (Play led to the welcome), then back to the menu
        await sceneIs(page, 'Select');
        await page.keyboard.press('Escape');
        await sceneIs(page, 'Menu');
        await check('menu');

        // Play, Arcade, Options
        for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowDown');
        await page.keyboard.press('Enter');
        await sceneIs(page, 'Options');
        await check('options top');
        await page.keyboard.press('End');
        await check('options bottom');
        // leaving the ranking asks first ("Sure?" in the button's place): the screen still fits
        await clickScrolled(page, 'rankOff');
        await expect.poll(() => field(page, 'armed')).toBe('rankOff');
        await check('options leaving the ranking');
        await page.keyboard.press('Escape');
        await sceneIs(page, 'Menu');

        // Achievements, the menu's fourth button
        for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowDown');
        await page.keyboard.press('Enter');
        await sceneIs(page, 'Achievements');
        await check('achievements top');
        await page.keyboard.press('End');
        await check('achievements bottom');
        await page.keyboard.press('Escape');
        await sceneIs(page, 'Menu');

        await page.keyboard.press('Enter');
        for (const c of chapters) {
          await goToLevel(page, c.levels[0]!);
          await check(`select ${c.id}`);
          await page.keyboard.press('ArrowRight');
          await expect.poll(() => field(page, 'levelId')).toBe(c.levels[1]);
          await check(`select ${c.id} 2nd`);
        }

        const game = async (id: string, mode: 'normal' | 'master') => {
          await goToLevel(page, id);
          await page.keyboard.press(mode === 'master' ? 'KeyP' : 'Enter');
          await sceneIs(page, 'Game');
          await expect.poll(() => field(page, 'mode')).toBe(mode);
          await expect.poll(() => field(page, 'levelId')).toBe(id);
          // the HUD drawn (touch: once its buttons answer)
          await expect.poll(() => field(page, touch ? 'hudButtons' : 'hudLayout')).toBeTruthy();
          const where = `game ${id} ${mode}`;
          const boxes = await check(where, true);
          // the key's art before the keys' counter: on the screen, off every text
          const hud = (await field(page, 'hudLayout')) as { keyIcon: Box | null };
          const icon = hud.keyIcon;
          if (!icon) failures.push(`${where}: no key icon`);
          else {
            if (icon.x < -0.5 || icon.x + icon.w > width + 0.5)
              failures.push(`${where}: key icon x ${icon.x}..${icon.x + icon.w}`);
            for (const b of boxes)
              if (overlap(icon, b))
                failures.push(`${where}: key icon overlaps ${JSON.stringify(b.text.slice(0, 40))}`);
          }
          // the level's name shown whole (not cut with "…")
          const shown = await field(page, 'hudName');
          if (shown !== names[id]) failures.push(`game ${id} ${mode}: name shown as ${shown}`);
          await page.keyboard.press('Escape');
          await sceneIs(page, 'Select');
        };
        await game('pc-40', 'normal');
        await game('pc-40', 'master');
        await game('pc-47', 'normal');

        // pc-01 solved: a first finish, then again (its records shown)
        await goToLevel(page, 'pc-01');
        await page.keyboard.press('Enter');
        for (const again of [false, true]) {
          await sceneIs(page, 'Game');
          for (const d of parseSolution(read('solutions/pc-01.sol')) as Dir[])
            await page.keyboard.press(KEY[d]);
          await sceneIs(page, 'Result');
          await expect.poll(() => field(page, 'resultAnimDone'), { timeout: 10_000 }).toBe(true);
          await check(again ? 'result pc-01 again' : 'result pc-01');
          await page.keyboard.press('KeyR');
        }

        // pc-40 solved (gold held there): the result with the master mode button
        await page.keyboard.press('Escape');
        await sceneIs(page, 'Select');
        await goToLevel(page, 'pc-40');
        await page.keyboard.press('Enter');
        await sceneIs(page, 'Game');
        for (const d of parseSolution(read('solutions/pc-40.sol')) as Dir[])
          await page.keyboard.press(KEY[d]);
        await sceneIs(page, 'Result');
        await expect.poll(() => field(page, 'resultAnimDone'), { timeout: 10_000 }).toBe(true);
        expect(await field(page, 'resultMasterButton')).toBe(true);
        await check('result pc-40 master button');

        // its replay: with the run's actions to save it, then saved ("Saved", greyed, and export)
        await page.keyboard.press('KeyV');
        await sceneIs(page, 'Replay');
        await expect.poll(() => playerActions(page)).toEqual(['save', 'export']);
        await check('replay unsaved');
        const actions = (await field(page, 'replayActionButtons')) as Record<
          string,
          [number, number]
        >;
        await page.mouse.click(...actions.save!);
        await expect.poll(() => field(page, 'replaySaveDone')).toBe(true);
        await check('replay just saved');
        // the saved replay from the selection screen (V): export, import, delete
        await page.keyboard.press('Escape');
        await sceneIs(page, 'Result');
        await page.keyboard.press('Escape');
        await sceneIs(page, 'Select');
        await page.keyboard.press('KeyV');
        await sceneIs(page, 'Replay');
        await expect.poll(() => playerActions(page)).toEqual(['export', 'import', 'delete']);
        await check('replay saved');

        expect(failures).toEqual([]);
      });
    }
  });
}

// The arcade: its scene (countdown, then the run), its end screen and its ranking screen, on a
// small phone, in every language.
test.describe('320×568 arcade', () => {
  test.use({ viewport: { width: 320, height: 568 }, hasTouch: true, deviceScaleFactor: 2 });
  for (const lang of LANGS) {
    test(`the arcade fits (${lang})`, async ({ page }) => {
      test.setTimeout(90_000);
      const rows = Array.from({ length: 12 }, (_, i) => ({
        by: i % 2 ? 'ABC' : '???',
        ticks: 4000 - i * 150,
        at: Date.UTC(2026, 11, 9, 9, i),
      }));
      await page.addInitScript(() => localStorage.setItem('puzzlecave.e2e.records', '1'));
      // the player's own run on the board (its fourth row): the arcade menu says the place
      const mine = JSON.stringify({ ticks: rows[3]!.ticks, at: rows[3]!.at });
      await page.addInitScript((m) => {
        localStorage.setItem('puzzlecave.arcade.mine', m);
        localStorage.setItem('puzzlecave.preview.arcade.mine', m);
      }, mine);
      await page.route('http://records.test/arcade/board', (route) =>
        route.fulfill({
          json: { rows },
          headers: { 'access-control-allow-origin': '*' },
        }),
      );
      await page.addInitScript((s) => localStorage.setItem('puzzlecave.save.v1', s), save(lang));
      const failures: string[] = [];
      const check = checker(page, { width: 320, height: 568 }, lang, failures);
      await page.goto('/');
      await sceneIs(page, 'Menu');
      await check('menu with arcade');
      // Play, Arcade
      for (let i = 0; i < 2; i++) await page.keyboard.press('ArrowDown');
      await page.keyboard.press('Enter');
      // the arcade's menu over its cave, its place once the board is fetched: on the screen
      // (scaled down to fit, like the end screen), its buttons apart
      await sceneIs(page, 'Arcade');
      await expect.poll(() => field(page, 'arcadeMenu')).toBe(true);
      await expect.poll(() => field(page, 'arcadeMenuRank')).toBe(4);
      await check('arcade menu', false, true);
      // Play
      await page.keyboard.press('Enter');
      await expect.poll(() => field(page, 'arcadeMenu')).toBe(false);
      await expect.poll(() => field(page, 'arcadeCountdown')).toBe(3);
      await check('arcade countdown', false, true);
      // "GO !" shows only a moment: polled often (as in arcade.spec), not to miss it
      await expect.poll(() => field(page, 'arcadeCountdown'), { intervals: [30] }).toBe(0);
      await check('arcade run', false, true);
      // the window of cells: as wide as the screen, under the heading, above the d-pad's touch
      // area (its buttons and half a button around them)
      await expect.poll(() => field(page, 'dpad')).toBeTruthy();
      const pad = (await field(page, 'dpad')) as Record<'up' | 'left', [number, number]>;
      const win = (
        (await field(page, 'arcade')) as { window: Record<'x' | 'y' | 'w' | 'h', number> }
      ).window;
      const size = pad.left[1] - pad.up[1];
      expect(win.x).toBeCloseTo(0, 1);
      expect(win.w).toBeCloseTo(320, 1);
      expect(win.y).toBeGreaterThanOrEqual(39);
      expect(win.y + win.h).toBeLessThanOrEqual(pad.up[1] - size + 0.01);
      // standing still, the fire ends it
      await expect.poll(() => field(page, 'arcadeOver'), { timeout: 45_000 }).toBeTruthy();
      const end = await check('arcade end', false, true);
      // the ranking screen, from the end screen's second button (Play again, Ranking, Menu; the
      // heading's full screen button, above the panel, left out)
      const [, ranking] = end.filter((b) => b.button && b.y >= 40).sort((a, b) => a.y - b.y);
      await page.touchscreen.tap(ranking!.x + ranking!.w / 2, ranking!.y + ranking!.h / 2);
      await sceneIs(page, 'ArcadeRanking');
      await expect.poll(() => field(page, 'arcadeRankingState')).toBe('rows');
      await check('arcade ranking', false);
      await page.keyboard.press('End');
      await check('arcade ranking bottom', false);
      expect(failures).toEqual([]);
    });
  }
});
