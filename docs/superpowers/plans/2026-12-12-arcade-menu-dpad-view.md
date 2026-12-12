# Arcade: its menu, the d-pad, the same view for everyone — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An arcade menu (Jouer, Classement, Retour, the player's best), the levels' d-pad as the only touch control, and a view window that shows every player the same cells.

**Architecture:** Display and controls only: the core's rules, the replay, the Worker and the save do not change. A new `ArcadeMenuScene` sits between the main menu and `ArcadeScene`. The levels' d-pad leaves `GameScene` for a reusable control used by both scenes. `ArcadeScene.zoomTo` fits a fixed window of cells and masks the rest.

**Tech Stack:** Phaser 4, TypeScript, Vite, Vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-09-arcade-design.md` — section "Revision 2026-12-12" (binding), plus the earlier decisions.

## Global Constraints

- Branch `worktree-arcade-proto` (now at main b3a22b4 plus these commits); commit per task; never push (the user merges or asks).
- No change to `packages/core`, `packages/records`, the save format or the run's rules: a run's text and replay stay the same.
- The walk stays 10 steps/s (core `MOVE_TICKS = 4`); a d-pad button held walks on; a direction held through "GO !" walks at GO (as the keyboard today).
- 5 languages (fr, en, de, es, it): every new i18n key in all five; screens fit 320×568; keyboard and touch.
- Debug only where it belongs: `import.meta.env.DEV || (PREVIEW && app.author)` (seed, C, `?seed=`).
- The levels' d-pad must behave exactly as before in a level (its e2e tests: `touch.spec.ts`, `tapZones.spec.ts`, `fit.spec.ts`).
- Comments in full English sentences like the surrounding code; chat with the user in French.
- No full suites before the user's visual OK, except the last task's run (`npm test`, `npx playwright test`).

## Review Focus

1. A d-pad finger held while the run ends, or the scene restarts: no stuck direction in the next run (Task 2).
2. Landscape phone (e.g. 740×360) and portrait (320×568): the window never sits under the d-pad nor under the heading, and nothing past the window's right edge is visible, not even darkened (Task 3).
3. Resizing / rotating mid-run: the window is recomputed, the run goes on (Task 3).
4. Escape from the ranking screen opened from the arcade menu returns to the arcade menu, not to the main menu or into a run (Task 1).
5. The release (arcade off): the main menu is unchanged and nothing reaches the arcade menu (Task 1).

---

### Task 1: The arcade menu

**Files:** Create `packages/game/src/scenes/ArcadeMenuScene.ts`; Modify `MenuScene.ts` (the Arcade button starts `'ArcadeMenu'`), `ArcadeScene.ts` (end screen "Menu" and Escape → `'ArcadeMenu'`), `ArcadeRankingScene.ts` (`from` gains `'ArcadeMenu'`), `main.ts` (register), `i18n.ts` (keys if needed); e2e `arcade.spec.ts`, `fit.spec.ts`.

**Interfaces — Produces:** scene key `'ArcadeMenu'`; debug `scene: 'ArcadeMenu'`, buttons `arcadePlay`, `arcadeRanking`, `back`.

- [ ] **Step 1:** The scene, modelled on `MenuScene` (same column of `sameWidth` buttons, keyboard focus order Jouer, Classement, Retour; Escape = Retour → `'Menu'`): the title `t('arcade')`; the player's best `t('arcadeBest')` with `formatTime(save.arcade.best)` when there is one, and the place when `lastArcadeRanked()` matches a row of the board (fetched on entry, `fetchArcadeBoard`; offline: the best alone); **Jouer** → `'Arcade'`; **Classement** → `'ArcadeRanking'` `{ from: 'ArcadeMenu' }`; **Retour** → `'Menu'`. The arcade music (`syncMusic(..., 'music-arcade')`) plays here; the main menu's preload stays.
- [ ] **Step 2:** `ArcadeScene`: the end screen's "Menu" and Escape during a run → `'ArcadeMenu'`. The ranking from the end screen keeps `{ from: 'Arcade' }`.
- [ ] **Step 3:** e2e: menu → Arcade → the arcade menu shows; Jouer starts the countdown; Escape in a run returns to the arcade menu; Classement and back returns to the arcade menu; Retour → main menu; the best shows after a run. `fit.spec.ts`: the arcade menu fits 320×568 in the five languages.
- [ ] **Step 4:** Screenshots (320×568, 900×520) checked by the implementer; commit `Arcade: a menu of its own (Jouer, Classement, Retour, the player's best)`.

### Task 2: The d-pad, the only touch control of the arcade

**Files:** Create `packages/game/src/input/dpadControl.ts` (+ test where pure); Modify `GameScene.ts` (uses it, same behaviour), `ArcadeScene.ts`, `arcadeInput.ts` (the joystick goes); e2e `arcade.spec.ts`.

**Interfaces — Produces:** a `DpadControl` built from `touch.ts`'s `dpadLayout` / `dpadLayoutSide` / `dpadHitBox` / `dpadDirAt` and the drawing now in `GameScene` (`padFollow`, `padEnd`, `padShow`, `padPaint`): `new DpadControl(scene, { side: boolean, onDir: (dir: Dir | null) => void })`, `.box` (its touch area, CSS px, for layouts to avoid), `.destroy()`. `GameScene` keeps every current behaviour (a second thumb's tap is a move, a finger slides between directions, corners count).

- [ ] **Step 1:** Extract the d-pad from `GameScene` into `DpadControl` without changing it; run `touch.spec.ts`, `tapZones.spec.ts`, `fit.spec.ts` (they must pass unchanged).
- [ ] **Step 2:** `ArcadeScene` on a touch device: a `DpadControl` (side in landscape, as `GameScene.sidePad()` decides); `onDir(dir)` holds that direction in `ArcadeInput` (`down`/`up` as a key would), so a held button walks on at 10 steps/s and a direction held through GO walks at GO. The finger joystick and its code go. Not on a non-touch device. Released on run end, restart and shutdown (no stuck direction).
- [ ] **Step 3:** e2e (`hasTouch`): the d-pad shows in the arcade; holding Right walks right (x grows), releasing stops; a drag on the cave does nothing; portrait and landscape.
- [ ] **Step 4:** Screenshots (portrait and landscape phone) checked; commit `Arcade: the levels' d-pad, the only touch control`.

### Task 3: The same view for everyone

**Files:** Modify `packages/game/src/scenes/ArcadeScene.ts` (zoom, mask), `render/arcadePages.ts` / `render/arcadeFire.ts` only if they draw past the window; e2e `arcade.spec.ts`, `fit.spec.ts`.

**Interfaces — Produces:** debug `arcade.window: { cols: number, rows: number, x: number, y: number, w: number, h: number }` (cells and CSS px).

- [ ] **Step 1:** `zoomTo`: the window is `wide = BEHIND + reachAt(redX) + preview(redX)` columns by the rows `rowsInView()` gives (as now); the zoom is the largest that fits it in the free space — the screen under the heading, minus the d-pad's box when there is one (at the right in landscape, below in portrait); the window centred in that space. Everything outside the window is drawn opaque (the deep rock colour of `rockFill`, or the page background), including the area past the preview that `beyond` only darkened today (the darkened preview inside the window stays as now).
- [ ] **Step 2:** Unit test the window fitting as a pure function (`arcadeView.ts`: `fitWindow(free: Box, cols: number, rows: number): { scale, x, y, w, h }`): wide, tall and square spaces; the window's aspect kept; never larger than the space.
- [ ] **Step 3:** e2e: at 740×360, 900×520 and 320×568 the same `arcade.window.cols` and `.rows` for the same run position (e.g. at the start and after a few seconds); the window inside the free space (not under the d-pad's box on touch). Resizing mid-run keeps the run going (tick grows) and recomputes the window.
- [ ] **Step 4:** Screenshots in the three sizes checked; then `npm test` and `npx playwright test` (whole suites); commit `Arcade: the same window of cells for every screen`.
