/** Each step of the countdown ("3", "2", "1", "GO !"), ms. */
export const COUNT_STEP_MS = 700;
/** A frame counts this many ms at most: a long stall (a tab put back) is not a burst of ticks. */
const MAX_FRAME_MS = 100;

/** A step of the countdown: 3, 2, 1, then 0 for "GO !". */
export type CountStep = 3 | 2 | 1 | 0;

/**
 * The arcade's time, frame by frame: the countdown before a run (nothing counts, keys and touches
 * ignored), then the run's ticks from "GO !" on; nothing at all while the game is hidden. The
 * run itself (core) only knows ticks: it starts at "GO !" and never sees the countdown.
 */
export class ArcadeClock {
  /** the countdown's step shown; null once "GO !" has been shown its time */
  step: CountStep | null = 3;
  /** ms of the run not yet ticked (between two ticks: the drawing's part of the way) */
  acc = 0;
  /** ms into the step shown */
  private stepMs = 0;
  private hidden = false;

  constructor(private readonly tickMs: number) {}

  /** A new run: the countdown from 3 again, no time owed. */
  restart(): void {
    this.step = 3;
    this.stepMs = 0;
    this.acc = 0;
  }

  /** The run is under way ("GO !" or after): its ticks run, keys and touches count. */
  get live(): boolean {
    return this.step === 0 || this.step === null;
  }

  /** The countdown's progress, 0 at "3" to 1 at "GO !" (and after). */
  get progress(): number {
    if (this.live) return 1;
    return ((3 - this.step!) * COUNT_STEP_MS + this.stepMs) / (3 * COUNT_STEP_MS);
  }

  /**
   * A frame of `delta` ms: the countdown goes on, then the run's time once it is live (`playing`
   * false: the run is over, nothing more to tick). Gives the step newly shown in it, if any (its
   * beep).
   */
  frame(delta: number, playing = true): CountStep | null {
    if (this.hidden) return null;
    let d = Math.min(delta, MAX_FRAME_MS);
    let shown: CountStep | null = null;
    while (this.step !== null && this.step > 0) {
      const left = COUNT_STEP_MS - this.stepMs;
      if (d < left) {
        this.stepMs += d;
        return shown;
      }
      d -= left;
      this.stepMs = 0;
      this.step = (this.step - 1) as CountStep;
      shown = this.step;
    }
    // "GO !" stays a step, over the run already going
    if (this.step === 0) {
      this.stepMs += d;
      if (this.stepMs >= COUNT_STEP_MS) this.step = null;
    }
    if (playing) this.acc += d;
    return shown;
  }

  /** A tick due: taken from the time owed. */
  takeTick(): boolean {
    if (this.acc < this.tickMs) return false;
    this.acc -= this.tickMs;
    return true;
  }

  /** The game hidden (another app, the screen locked): no time counts until it shows again. */
  hide(): void {
    this.hidden = true;
  }
  show(): void {
    this.hidden = false;
  }
}
