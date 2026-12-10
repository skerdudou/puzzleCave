import type { Dir } from '@puzzlecave/core';

/**
 * The arcade's directions asked for: the last one pressed and not yet walked, and the ones held
 * (keys by their code, the finger as 'finger'), the last held leading. Before "GO !" a press is
 * not kept, but what is held counts once the run is live: a key or a finger held through the
 * countdown walks at "GO !", one pressed and let go meanwhile does nothing.
 */
export class ArcadeInput {
  private queued: Dir | null = null;
  private readonly held = new Map<string, Dir>();

  /** Direction `dir` pressed by `id`: held from now on; walked at once only when `live`. */
  down(id: string, dir: Dir, live: boolean): void {
    this.held.set(id, dir);
    if (live) this.queued = dir;
  }

  /** `id` let go. */
  up(id: string): void {
    this.held.delete(id);
  }

  /** The direction `id` holds, if any. */
  holds(id: string): Dir | undefined {
    return this.held.get(id);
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

  /** The move to make now: the one pressed (`pressed`, taken), else the last one held. */
  take(): { dir: Dir; pressed: boolean } | null {
    if (this.queued) {
      const dir = this.queued;
      this.queued = null;
      return { dir, pressed: true };
    }
    const dir = [...this.held.values()].at(-1);
    return dir ? { dir, pressed: false } : null;
  }
}
