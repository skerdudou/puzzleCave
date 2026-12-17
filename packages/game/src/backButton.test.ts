import { expect, test } from 'vitest';
import { BackHistory, RESERVE, backAction, type HistoryLike } from './backButton';

test('Back leaves the game from the menu, else goes back a screen like Escape', () => {
  expect(backAction('Menu')).toBe('leave');
  expect(backAction('Boot')).toBe('leave');
  expect(backAction('Welcome')).toBe('escape');
  expect(backAction(undefined)).toBe('leave');
  for (const s of ['Select', 'Game', 'Result', 'Options', 'Achievements', 'Replay'])
    expect(backAction(s)).toBe('escape');
});

/**
 * A browser history: the game's own entry (0) and its pushes, nothing before it (an installed
 * app). Like a browser, a `go` past either end does nothing; the browser's own Back from 0 leaves.
 */
class FakeHistory implements HistoryLike {
  entries: unknown[] = [null];
  index = 0;
  pushes = 0;
  left = false;
  get state(): unknown {
    return this.entries[this.index];
  }
  pushState(state: unknown): void {
    this.entries = this.entries.slice(0, this.index + 1);
    this.entries.push(state);
    this.index++;
    this.pushes++;
  }
  go(delta: number): void {
    const to = this.index + delta;
    if (to >= 0 && to < this.entries.length) this.index = to;
  }
  /** The player's Back: one entry down, or the app closes from the first entry. */
  back(): boolean {
    if (this.index === 0) this.left = true;
    else this.index--;
    return !this.left;
  }
}

/** The player's Back on `scene`, and the popstate of the game's own drop that may follow it. */
function back(h: FakeHistory, b: BackHistory, scene: string): string {
  if (!h.back()) return 'left';
  const at = h.index;
  const r = b.popped(scene);
  if (h.index !== at) expect(b.popped(scene)).toBe('landed');
  return r;
}

test('Back answers from the reserve: never a push on a Back, the menu warns then leaves', () => {
  const h = new FakeHistory();
  const b = new BackHistory(h);
  b.topUp(); // a tap (a user gesture)
  expect(h.index).toBe(RESERVE);
  const pushes = h.pushes;
  // in a level, Back to the selection, Back to the menu, Back at once
  expect(back(h, b, 'Game')).toBe('escape');
  expect(back(h, b, 'Select')).toBe('escape');
  expect(back(h, b, 'Menu')).toBe('warn');
  expect(h.left).toBe(false);
  // the bug: with nothing before the game (an installed app), it only closed once the
  // reserve was used up
  expect(back(h, b, 'Menu')).toBe('left');
  expect(h.pushes).toBe(pushes);
});

test('after the warning, the game is on its own entry: the next Back is the browser’s', () => {
  const h = new FakeHistory();
  const b = new BackHistory(h);
  b.topUp();
  expect(back(h, b, 'Menu')).toBe('warn');
  expect(h.index).toBe(0);
  expect(back(h, b, 'Menu')).toBe('left');
});

test('a touch after the warning: the reserve is back, and the menu warns again', () => {
  const h = new FakeHistory();
  const b = new BackHistory(h);
  b.topUp();
  expect(back(h, b, 'Menu')).toBe('warn');
  b.topUp();
  expect(h.index).toBe(RESERVE);
  expect(back(h, b, 'Menu')).toBe('warn');
  expect(h.left).toBe(false);
});

test('the reserve is topped up on the next gesture; Forward is not a Back', () => {
  const h = new FakeHistory();
  const b = new BackHistory(h);
  b.topUp();
  h.go(-1);
  expect(b.popped('Select')).toBe('escape');
  b.topUp();
  expect(h.index).toBe(RESERVE);
  h.go(-2);
  b.popped('Select');
  h.go(1);
  expect(b.popped('Select')).toBe('forward');
});

test('before any touch, Back on the menu leaves at once (the game has no entry yet)', () => {
  const h = new FakeHistory();
  const b = new BackHistory(h);
  expect(back(h, b, 'Menu')).toBe('left');
});
