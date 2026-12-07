// The browser's Back (a phone's back button or gesture, Alt+←): inside the game it goes back a
// screen, like Escape, instead of leaving the page; on the menu, a second Back leaves.

/** What Back does on a screen: the one-screen-back of Escape, or leave the game (the menu). */
export type BackAction = 'escape' | 'leave';

/** The menu (and the loading and welcome screens) are the game's first screen: Back leaves there. */
export function backAction(scene: string | undefined): BackAction {
  return scene === undefined || scene === 'Menu' || scene === 'Boot' || scene === 'Welcome'
    ? 'leave'
    : 'escape';
}

/**
 * How many history entries the game keeps above the page's own: one per Back it answers in a
 * row without the player touching anything (Game → Select → Menu → the warning is 3; a replay
 * opened from the result screen adds one or two).
 */
export const RESERVE = 6;

const GUARD = 'puzzlecave-back';

/** What the game needs of `window.history`. */
export interface HistoryLike {
  readonly state: unknown;
  pushState(state: unknown, unused: string): void;
  go(delta: number): void;
}

/**
 * What one move in the history was: a Back on a screen (`escape`), a Back on the menu (`warn`),
 * a Forward, or the game's own drop to the page's entry after a warning (`landed`).
 */
export type BackResult = 'escape' | 'warn' | 'forward' | 'landed';

/**
 * The game's entries above the page's own, numbered 1 to RESERVE (the page's own entry is 0).
 *
 * Chrome skips, on Back, an entry that added another without the player doing anything on it:
 * an entry put back in the popstate of a Back is pushed without a user gesture, and the Back
 * after it then leaves the page at once. So a Back only takes an entry off; the entries are
 * topped up on a key or a touch (`topUp`), which are user gestures.
 *
 * A first Back on the menu warns and drops to the page's own entry: the next Back is the
 * browser's own, which leaves (the page before, or closes an installed app). The game never
 * goes below its own entry itself: an installed app has nothing below it, and a `go` past the
 * start of the history does nothing at all (it used to, and Back then emptied the reserve).
 */
export class BackHistory {
  private depth: number;
  /** the depth the game's own `go` is taking the browser to (its popstate is no Back) */
  private landing: number | undefined;

  constructor(private readonly h: HistoryLike) {
    this.depth = this.current();
  }

  /** The depth of the entry the browser is on. */
  private current(): number {
    const s = this.h.state as { pc?: string; n?: number } | null;
    return s?.pc === GUARD && typeof s.n === 'number' ? s.n : 0;
  }

  /**
   * Pushes the entries missing up to RESERVE (call it on a user gesture): after a warning, a
   * touch puts the entries back, and a Back on the menu warns again.
   */
  topUp(): void {
    this.depth = this.current();
    while (this.depth < RESERVE) {
      this.depth++;
      this.h.pushState({ pc: GUARD, n: this.depth }, '');
    }
  }

  /** The browser moved in the history (a popstate), on `scene`. */
  popped(scene: string | undefined): BackResult {
    const was = this.depth;
    this.depth = this.current();
    if (this.landing !== undefined && this.depth === this.landing) {
      this.landing = undefined;
      return 'landed';
    }
    this.landing = undefined;
    if (this.depth > was) return 'forward';
    if (backAction(scene) === 'escape') return 'escape';
    // the menu: down to the page's own entry, where the next Back is the browser's (leaves)
    if (this.depth > 0) {
      this.landing = 0;
      this.h.go(-this.depth);
    }
    return 'warn';
  }
}

/**
 * Installs it on the page: Back on a screen gives it an Escape, on the menu `warn`s, and the
 * next Back leaves. The entries are pushed on a key or a touch only, never at load or when a
 * screen opens (which may follow a Back): before the first one, Back leaves the page as usual.
 * `warn` returns what takes its warning away, done as soon as the menu is left (`sceneChanged`,
 * returned).
 */
export function installBackButton(
  topScene: () => string | undefined,
  warn: () => () => void,
): { sceneChanged: () => void } {
  const back = new BackHistory(history);
  let unwarn: (() => void) | undefined;
  // a real press only (an event the game sends itself is no user gesture)
  const topUp = (e: Event) => e.isTrusted && back.topUp();
  // pointerup (not pointerdown) is a user gesture on a touch screen
  window.addEventListener('pointerup', topUp, true);
  // not Escape: it is no user gesture
  window.addEventListener('keydown', (e) => e.key !== 'Escape' && topUp(e), true);
  window.addEventListener('popstate', () => {
    const r = back.popped(topScene());
    if (r === 'escape')
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape' }));
    else if (r === 'warn') {
      unwarn?.();
      unwarn = warn();
    }
  });
  return {
    sceneChanged: () => {
      unwarn?.();
      unwarn = undefined;
    },
  };
}
