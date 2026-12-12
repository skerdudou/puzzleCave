import type { Dir } from '@puzzlecave/core';

/**
 * How long a direction held waits after its first step before it walks on (ms): the levels' own
 * pause before a key repeats (their `repeatDelays` at the arcade's 10 steps a second), so a tap
 * is one step and a hold walks.
 */
export const ARCADE_REPEAT_DELAY = 200;

/** A direction held: since when it counts (ms of the run), or null until the run is live. */
interface Held {
  dir: Dir;
  since: number | null;
}

/**
 * The arcade's directions asked for: the last one pressed and not yet walked, and the ones held
 * (keys by their code, the d-pad as 'dpad'), the last held leading. A press walks at once; held,
 * it walks on only after ARCADE_REPEAT_DELAY. Before "GO !" a press is not kept, but what is
 * held counts once the run is live: a key or a d-pad button held through the countdown walks at
 * "GO !" (then on after the delay), one pressed and let go meanwhile does nothing. Times are the
 * run's (ms), given by the caller.
 */
export class ArcadeInput {
  private queued: Dir | null = null;
  private readonly held = new Map<string, Held>();

  /** Direction `dir` pressed by `id` at `now`: held from now on; walked at once only when `live`. */
  down(id: string, dir: Dir, live: boolean, now: number): void {
    // a new entry last in the map: the last held leads
    this.held.delete(id);
    this.held.set(id, { dir, since: live ? now : null });
    if (live) this.queued = dir;
  }

  /** `id` let go. */
  up(id: string): void {
    this.held.delete(id);
  }

  /** Everything let go (the window blurred, the game hidden: their releases go unseen). */
  releaseAll(): void {
    this.held.clear();
  }

  /** Nothing pressed nor held (a new run). */
  reset(): void {
    this.queued = null;
    this.held.clear();
  }

  /**
   * The move to make at `now`: the one pressed (`pressed`, taken), else the last one held once
   * its delay has passed (one held through "GO !": at once, its delay counted from then on).
   */
  take(now: number): { dir: Dir; pressed: boolean } | null {
    if (this.queued) {
      const dir = this.queued;
      this.queued = null;
      return { dir, pressed: true };
    }
    const held = [...this.held.values()].at(-1);
    if (!held) return null;
    if (held.since === null) {
      held.since = now;
      return { dir: held.dir, pressed: false };
    }
    return now - held.since >= ARCADE_REPEAT_DELAY ? { dir: held.dir, pressed: false } : null;
  }
}
