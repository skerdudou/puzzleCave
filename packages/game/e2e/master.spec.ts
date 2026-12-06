import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import { initialState, replay, step, type Dir, parseSolution } from '@puzzlecave/core';
import { parseTmx } from '@puzzlecave/tiled';
import { FRAME_MS } from './fps';
import { goToLevel } from './select';
import { encodedSave } from './storedSave';

// pc-31, a level of the Medium chapter (master mode exists there, not on Easy)
const ID = 'pc-31';
const levelsDir = new URL('../../../levels/', import.meta.url);
const read = (name: string) => readFileSync(fileURLToPath(new URL(name, levelsDir)), 'utf8');
const level = parseTmx(read(`${ID}.tmx`), ID, (src) => read(src));
const solution = parseSolution(read(`solutions/${ID}.sol`));

/** a prefix of the solution then one move that walks into water (master mode: drowned) */
function drowning(): Dir[] {
  const dirs: Dir[] = ['up', 'down', 'left', 'right'];
  for (let k = 0; k <= solution.length; k++) {
    const prefix = solution.slice(0, k);
    const s = k === 0 ? initialState(level, 'master') : replay(level, prefix, 'master');
    const d = dirs.find((d) => step(s, d).state.status === 'drowned');
    if (d) return [...prefix, d];
  }
  throw new Error(`${ID}: no water next to the solution path`);
}

const KEY = { up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight' } as const;
const debug = (page: Page) =>
  page.evaluate(() => (window as unknown as { __pc?: Record<string, unknown> }).__pc ?? {});
const field = async (page: Page, k: string) => (await debug(page))[k];
type Rows = { kind: string; tiers: { medal: string; text: string }[] }[];

async function play(page: Page, moves: readonly Dir[]): Promise<void> {
  for (const d of moves) await page.keyboard.press(KEY[d]);
}

test('master mode: locked before gold, no undo, water drowns, grand master', async ({ page }) => {
  const gold = level.thresholds.goldMoves!;
  expect(solution.length).toBeLessThanOrEqual(level.thresholds.platinumMoves ?? gold);
  await page.goto('/');
  await expect.poll(() => field(page, 'scene')).toBe('Menu');
  await page.keyboard.press('Enter');
  await expect.poll(() => field(page, 'scene')).toBe('Select');

  // Easy chapter: no master mode, no master limits, P does nothing
  expect(await field(page, 'master')).toBe('none');
  expect(((await field(page, 'thresholds')) as Rows)[0]!.tiers.map((t) => t.medal)).toEqual([
    'gold',
    'silver',
    'bronze',
  ]);

  // Medium chapter, pc-31: master limits shown, master mode locked until gold
  await goToLevel(page, ID);
  expect(await field(page, 'master')).toBe('locked');
  // master mode has its own third row: master (gold moves), then grand master (platinumMoves);
  // the time limit, the gold time, is in the box's rules
  const rows = (await field(page, 'thresholds')) as Rows;
  expect(rows.map((r) => r.kind)).toEqual(['moves', 'time', 'master']);
  expect(rows[0]!.tiers.map((t) => t.medal)).toEqual(['gold', 'silver', 'bronze']);
  const grandMaster = level.thresholds.platinumMoves!;
  expect(rows[2]!.tiers).toEqual([
    { medal: 'master', text: `≤ ${gold} moves` },
    // pc-31 is proven optimal: grand master is its optimum, "="
    { medal: 'grandMaster', text: `= ${grandMaster} moves` },
  ]);
  expect(await field(page, 'masterLine')).toBe('');
  await page.keyboard.press('KeyP');
  await page.waitForTimeout(300);
  expect(await field(page, 'scene')).toBe('Select');

  // gold in normal mode opens master mode
  await page.keyboard.press('Enter');
  await expect.poll(() => field(page, 'scene')).toBe('Game');
  expect(await field(page, 'mode')).toBe('normal');
  await play(page, solution);
  await expect.poll(() => field(page, 'scene')).toBe('Result');
  expect(((await field(page, 'lastAward')) as { moves?: string }).moves).toBe('gold');
  // the result's master line: where the player stands, not this run
  expect(await field(page, 'resultMasterLine')).toBe('Not finished yet');
  await page.keyboard.press('Escape');
  await expect.poll(() => field(page, 'scene')).toBe('Select');
  expect(await field(page, 'master')).toBe('open');
  expect(await field(page, 'masterLine')).toBe('Not finished yet');

  // master mode: undo does nothing, not even after a restart
  await page.keyboard.press('KeyP');
  await expect.poll(() => field(page, 'scene')).toBe('Game');
  expect(await field(page, 'mode')).toBe('master');
  expect(await field(page, 'canUndo')).toBe(false);
  await play(page, solution.slice(0, 2));
  await expect.poll(() => field(page, 'moves')).toBe(2);
  await page.keyboard.press('KeyU');
  await page.waitForTimeout(200);
  expect(await field(page, 'moves')).toBe(2);
  await page.keyboard.press('KeyR');
  await expect.poll(() => field(page, 'moves')).toBe(0);
  await page.keyboard.press('KeyU');
  await page.waitForTimeout(200);
  expect(await field(page, 'moves')).toBe(0);

  // walking into water loses
  await play(page, drowning());
  await expect.poll(() => field(page, 'status')).toBe('drowned');
  await page.keyboard.press('KeyU');
  await page.waitForTimeout(200);
  expect(await field(page, 'status')).toBe('drowned');

  // a new attempt from scratch, finished within the grand master limit
  await page.keyboard.press('KeyR');
  await expect.poll(() => field(page, 'moves')).toBe(0);
  await play(page, solution);
  await expect.poll(() => field(page, 'scene')).toBe('Result');
  // the scripted run is within the gold time: a time medal, and grand master
  expect(await field(page, 'lastAward')).toMatchObject({ moves: 'gold', master: 'grandMaster' });
  const last = (await field(page, 'lastResult')) as { mode: string; timeMs: number };
  expect(last.mode).toBe('master');
  // the master line of the result is this run, on its own line
  expect(await field(page, 'resultMasterLine')).toMatch(
    new RegExp(`^Grand master: ${solution.length} · 0:\\d\\d\\.\\d\\d$`),
  );
  await page.keyboard.press('Escape');
  await expect.poll(() => field(page, 'scene')).toBe('Select');
  // the selection screen: the master record as the record over all runs, its medal beside it
  expect(await field(page, 'masterLine')).toMatch(
    new RegExp(`^Best: ${solution.length} moves · 0:\\d\\d\\.\\d\\d$`),
  );
  expect(await field(page, 'masterMedal')).toBe('grandMaster');
});

/** a winning route made slower than silver: the first move and its way back, repeated */
function slow(): Dir[] {
  const back = { up: 'down', down: 'up', left: 'right', right: 'left' } as const;
  const silver = Math.ceil((level.thresholds.goldMoves! * 11) / 10);
  const pairs = Math.ceil((silver + 1 - solution.length) / 2);
  const first = solution[0]!;
  return [...Array.from({ length: pairs }, () => [first, back[first]]).flat(), ...solution];
}

test('result screen: a master button, only where master mode is open', async ({ page }) => {
  await page.goto('/');
  await expect.poll(() => field(page, 'scene')).toBe('Menu');
  await page.keyboard.press('Enter');
  await expect.poll(() => field(page, 'scene')).toBe('Select');
  // Easy chapter: no master mode, no button (P does nothing)
  await page.keyboard.press('Enter');
  await expect.poll(() => field(page, 'scene')).toBe('Game');
  await play(page, parseSolution(read('solutions/pc-01.sol')));
  await expect.poll(() => field(page, 'scene')).toBe('Result');
  expect(await field(page, 'resultMasterButton')).toBe(false);
  await page.keyboard.press('KeyP');
  await page.waitForTimeout(300);
  expect(await field(page, 'scene')).toBe('Result');
  await page.keyboard.press('Escape');

  // Medium level, no gold yet: no button
  await expect.poll(() => field(page, 'scene')).toBe('Select');
  await goToLevel(page, ID);
  await page.keyboard.press('Enter');
  await expect.poll(() => field(page, 'scene')).toBe('Game');
  await play(page, slow());
  await expect.poll(() => field(page, 'scene')).toBe('Result');
  expect((await field(page, 'lastAward')) as { moves?: string }).not.toMatchObject({
    moves: 'gold',
  });
  expect(await field(page, 'resultMasterButton')).toBe(false);
  await page.keyboard.press('KeyP');
  await page.waitForTimeout(300);
  expect(await field(page, 'scene')).toBe('Result');

  // gold opens master mode: the button appears, P starts the same level in master mode
  await page.keyboard.press('KeyR');
  await expect.poll(() => field(page, 'scene')).toBe('Game');
  await play(page, solution);
  await expect.poll(() => field(page, 'scene')).toBe('Result');
  expect(await field(page, 'resultMasterButton')).toBe(true);
  await page.keyboard.press('KeyP');
  await expect.poll(() => field(page, 'scene')).toBe('Game');
  expect(await field(page, 'mode')).toBe('master');
  expect(await field(page, 'levelId')).toBe(ID);

  // after a master run Replay already plays master mode again: no duplicate button
  await play(page, solution);
  await expect.poll(() => field(page, 'scene')).toBe('Result');
  expect(await field(page, 'resultMasterButton')).toBe(false);
});

/** a save where pc-31 has gold (master mode open) and the Medium chapter is open */
async function withMasterOpen(page: Page): Promise<void> {
  const chapters = JSON.parse(read('chapters.json')) as { levels: string[] }[];
  const levels: Record<string, unknown> = {};
  for (const id of [...chapters[0]!.levels, 'pc-19', ID])
    levels[id] = { completed: true, medals: { moves: 'gold' } };
  await page.addInitScript(
    (save) => {
      if (!localStorage.getItem('puzzlecave.save.v1'))
        localStorage.setItem('puzzlecave.save.v1', save);
    },
    encodedSave({ version: 1, settings: {}, levels }),
  );
}

/** the page's visibility, as the browser reports it when the app is left (Phaser listens) */
async function setHidden(page: Page, hidden: boolean): Promise<void> {
  await page.evaluate((h) => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => h });
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => (h ? 'hidden' : 'visible'),
    });
    document.dispatchEvent(new Event('visibilitychange'));
  }, hidden);
}

test('master mode: a countdown to the gold time, paused while hidden; past it the run fails', async ({
  page,
}) => {
  // pc-31: master mode's limit is its gold time, 11.7 s
  expect(level.thresholds.goldTime).toBe(11.7);
  const LIMIT = 11_700;
  await page.clock.install();
  await withMasterOpen(page);
  await page.goto('/');
  await expect.poll(() => field(page, 'scene')).toBe('Menu');
  await page.keyboard.press('Enter');
  await expect.poll(() => field(page, 'scene')).toBe('Select');
  await goToLevel(page, ID);
  await page.keyboard.press('KeyP');
  await expect.poll(() => field(page, 'scene')).toBe('Game');
  expect(await field(page, 'mode')).toBe('master');
  // before the first move, the whole limit
  expect(await field(page, 'timeLeftMs')).toBe(LIMIT);
  expect(await field(page, 'timeWarn')).toBe(false);

  // from here the page's time only moves when the test says so (a jump, then a few frames).
  // The countdown shown is refreshed by a game step, and the e2e frame cap (e2e/fps.ts) steps
  // only every FRAME_MS: RUN lets at least one step follow a jump, and the value read can be
  // up to one RUN old.
  const RUN = Math.max(50, Math.ceil(2 * FRAME_MS));
  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 1000);
  const after = async (ms: number) => {
    await page.clock.fastForward(ms);
    await page.clock.runFor(RUN);
  };
  /** the countdown shown: at most `target`, and at most a few frames above the truth */
  const left = async (target: number) => {
    const v = (await field(page, 'timeLeftMs')) as number;
    expect(v).toBeLessThanOrEqual(target + Math.max(70, RUN));
    expect(v).toBeGreaterThanOrEqual(target);
  };
  await play(page, solution.slice(0, 1));
  expect(await field(page, 'moves')).toBe(1);
  await after(6000);
  await left(LIMIT - 6000 - RUN);
  expect(await field(page, 'timeWarn')).toBe(false);
  await after(3500);
  // the last quarter of an 11.7 s limit (2.9 s): the countdown warns
  await left(LIMIT - 9500 - 2 * RUN);
  expect(await field(page, 'timeWarn')).toBe(true);

  // a minute in another app: not counted
  await setHidden(page, true);
  await page.clock.fastForward(60_000);
  await setHidden(page, false);
  await page.clock.runFor(RUN);
  expect(await field(page, 'status')).toBe('playing');
  await left(LIMIT - 9500 - 3 * RUN);

  // past the limit: failed, like drowning; moves do nothing more
  await after(3000);
  expect(await field(page, 'status')).toBe('timeout');
  expect(await field(page, 'timeLeftMs')).toBe(0);
  await play(page, solution.slice(1, 2));
  await page.clock.runFor(200);
  expect(await field(page, 'moves')).toBe(1);
  expect(await field(page, 'scene')).toBe('Game');

  // R: a new attempt, a new clock
  await page.keyboard.press('KeyR');
  await page.clock.runFor(50);
  expect(await field(page, 'status')).toBe('playing');
  expect(await field(page, 'moves')).toBe(0);
  expect(await field(page, 'timeLeftMs')).toBe(LIMIT);
  await page.clock.resume();
});

test('normal mode: no time limit, the clock does not count while hidden', async ({ page }) => {
  await page.clock.install();
  await withMasterOpen(page);
  await page.goto('/');
  await expect.poll(() => field(page, 'scene')).toBe('Menu');
  await page.keyboard.press('Enter');
  await expect.poll(() => field(page, 'scene')).toBe('Select');
  await goToLevel(page, ID);
  await page.keyboard.press('Enter');
  await expect.poll(() => field(page, 'scene')).toBe('Game');
  expect(await field(page, 'timeLeftMs')).toBeNull();
  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 1000);
  await play(page, solution.slice(0, 1));
  // far past pc-31's gold time (master mode's limit): nothing happens in normal mode
  await page.clock.fastForward(30_000);
  await page.clock.runFor(50);
  await setHidden(page, true);
  await page.clock.fastForward(60_000);
  await setHidden(page, false);
  await page.clock.runFor(50);
  expect(await field(page, 'status')).toBe('playing');
  await play(page, solution.slice(1));
  await page.clock.runFor(500);
  await expect.poll(() => field(page, 'scene')).toBe('Result');
  // 25.1 s of play: the hidden minute is not in the time
  expect(((await field(page, 'lastResult')) as { timeMs: number }).timeMs).toBe(30_100);
  await page.clock.resume();
});

/** From the menu to the selection screen, on pc-31. */
async function selectLevel(page: Page): Promise<void> {
  await page.goto('/');
  await expect.poll(() => field(page, 'scene')).toBe('Menu');
  await page.keyboard.press('Enter');
  await goToLevel(page, ID);
}

/** A master run of `moves` from the selection screen, back to it from the result. */
async function masterRun(page: Page, moves: readonly Dir[]): Promise<void> {
  await page.keyboard.press('KeyP');
  await expect.poll(() => field(page, 'scene')).toBe('Game');
  expect(await field(page, 'mode')).toBe('master');
  await play(page, moves);
  await expect.poll(() => field(page, 'scene')).toBe('Result');
}

test('master mode: master within gold, then grand master, which a later master run keeps', async ({
  page,
}) => {
  // the gold reference route: above platinumMoves, within goldMoves, safe in master mode
  const goldRoute = parseSolution(read(`solutions/gold/${ID}.sol`));
  expect(goldRoute.length).toBeGreaterThan(level.thresholds.platinumMoves!);
  expect(goldRoute.length).toBeLessThanOrEqual(level.thresholds.goldMoves!);
  expect(replay(level, goldRoute, 'master').status).toBe('won');
  await withMasterOpen(page);
  await selectLevel(page);
  expect(await field(page, 'masterMedal')).toBeNull();

  await masterRun(page, goldRoute);
  expect(await field(page, 'lastAward')).toMatchObject({ moves: 'gold', master: 'master' });
  expect(await field(page, 'resultReveal')).toContain('master:master:new');
  expect(await field(page, 'resultMasterLine')).toMatch(
    new RegExp(`^Master: ${goldRoute.length} · 0:\\d\\d\\.\\d\\d$`),
  );
  await page.keyboard.press('Escape');
  await expect.poll(() => field(page, 'scene')).toBe('Select');
  expect(await field(page, 'masterMedal')).toBe('master');

  await masterRun(page, solution);
  expect(await field(page, 'lastAward')).toMatchObject({ master: 'grandMaster' });
  expect(await field(page, 'resultReveal')).toContain('master:grandMaster:new');
  await page.keyboard.press('Escape');
  await expect.poll(() => field(page, 'scene')).toBe('Select');
  expect(await field(page, 'masterMedal')).toBe('grandMaster');

  // master again: the grand master stays, and the result shows it
  await masterRun(page, goldRoute);
  expect(await field(page, 'resultReveal')).toContain('master:grandMaster:owned');
  await page.keyboard.press('Escape');
  await expect.poll(() => field(page, 'scene')).toBe('Select');
  expect(await field(page, 'masterMedal')).toBe('grandMaster');
});

test('master mode: a slow run within the gold time and the grand master moves is grand master', async ({
  page,
}) => {
  // pc-31: master mode's limit, the gold time, is 11.7 s; both medals only need their moves
  expect(level.thresholds.goldTime).toBe(11.7);
  expect(solution.length).toBeLessThanOrEqual(level.thresholds.platinumMoves!);
  await page.clock.install();
  await withMasterOpen(page);
  await selectLevel(page);
  await page.keyboard.press('KeyP');
  await expect.poll(() => field(page, 'scene')).toBe('Game');
  expect(await field(page, 'mode')).toBe('master');
  // the page's time only moves when the test says so: the first move starts the clock, then
  // 9 s pass (slow, but within the limit) before the rest of the solution
  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 1000);
  await play(page, solution.slice(0, 1));
  expect(await field(page, 'moves')).toBe(1);
  await page.clock.fastForward(9000);
  await page.clock.runFor(50);
  expect(await field(page, 'status')).toBe('playing');
  await play(page, solution.slice(1));
  await page.clock.runFor(500);
  await expect.poll(() => field(page, 'scene')).toBe('Result');
  const last = (await field(page, 'lastResult')) as { mode: string; timeMs: number };
  expect(last.mode).toBe('master');
  expect(last.timeMs).toBeGreaterThan(9000);
  expect(last.timeMs).toBeLessThan(11_700);
  expect(await field(page, 'lastAward')).toEqual({
    moves: 'gold',
    time: 'gold',
    master: 'grandMaster',
  });
  expect(await field(page, 'resultMasterLine')).toMatch(
    new RegExp(`^Grand master: ${solution.length} · 0:09\\.\\d\\d$`),
  );
  await page.clock.resume();
  await page.keyboard.press('Escape');
  await expect.poll(() => field(page, 'scene')).toBe('Select');
  expect(await field(page, 'masterMedal')).toBe('grandMaster');
  expect(await field(page, 'masterLine')).toMatch(
    new RegExp(`^Best: ${solution.length} moves · 0:09\\.\\d\\d$`),
  );
});

test('a save of version 1: a platinum becomes grand master, a master run within gold master', async ({
  page,
}) => {
  // the medium chapter's first level (master mode there, like ID's chapter)
  const PLATINUM_ID = 'pc-34';
  const chapters = JSON.parse(read('chapters.json')) as { levels: string[] }[];
  const levels: Record<string, unknown> = {};
  for (const id of chapters[0]!.levels) levels[id] = { completed: true, medals: { moves: 'gold' } };
  // a platinum without gold, on a level of a chapter with master mode (pc-19, the former drowning
  // challenge, is now in the first chapter, which has none): grand master, master mode open
  levels[PLATINUM_ID] = { completed: true, medals: { moves: 'silver', platinum: true } };
  // a best master run within gold but above platinumMoves: master
  levels[ID] = {
    completed: true,
    masterBestMoves: level.thresholds.goldMoves!,
    masterBestTimeMs: 9000,
    medals: { moves: 'gold' },
  };
  await page.addInitScript(
    (save) => localStorage.setItem('puzzlecave.save.v1', save),
    encodedSave({ version: 1, settings: {}, levels }),
  );
  await selectLevel(page);
  expect(await field(page, 'masterMedal')).toBe('master');
  await goToLevel(page, PLATINUM_ID);
  expect(await field(page, 'masterMedal')).toBe('grandMaster');
  expect(await field(page, 'master')).toBe('open');
});
