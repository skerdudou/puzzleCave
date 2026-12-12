import type { Dir } from '@puzzlecave/core';

/** What the d-pad needs of a pointer (a Phaser pointer is one). */
export interface DpadPointer {
  id: number;
  x: number;
  y: number;
  isDown: boolean;
}

/**
 * The finger on the on-screen d-pad, without its drawing: the finger that went down on it, and
 * the direction it holds. A new finger takes the d-pad over; the finger slides from one direction
 * to another without lifting; at the centre it holds none; slid off, lifted or cancelled, it
 * stops. Each change of the direction held is told to `onDir` (null: none), and shown with
 * `show`.
 */
export class DpadFinger<P extends DpadPointer = DpadPointer> {
  private finger: P | null = null;
  private held: Dir | null = null;

  constructor(
    /** the d-pad direction under (x, y): null at its centre, undefined off it */
    private readonly at: (x: number, y: number) => Dir | null | undefined,
    private readonly onDir: (dir: Dir | null, p: P) => void,
    private readonly show: (dir: Dir | null) => void,
  ) {}

  /** The finger on the d-pad (its pointer id), if any. */
  get pointer(): number | null {
    return this.finger?.id ?? null;
  }

  /** The direction held (null: none). */
  get dir(): Dir | null {
    return this.held;
  }

  /**
   * A finger went down on the d-pad: it takes it over, and presses even the direction already
   * held (a second thumb's tap on it is a move).
   */
  press(p: P): void {
    this.finger = p;
    this.held = null;
    this.follow(p);
  }

  /**
   * A pointer moved (or went down): if it is the d-pad's finger, the direction under it is held,
   * a new one at once (no lift needed); none at the centre; off the d-pad it stops.
   */
  follow(p: P): void {
    if (p.id !== this.pointer) return;
    const dir = p.isDown ? this.at(p.x, p.y) : undefined;
    if (dir === undefined) return this.end();
    if (dir === this.held) return;
    this.paint(dir);
    this.onDir(dir, p);
  }

  /** The finger on the d-pad is lifted, cancelled or slid off (or the d-pad goes): it stops. */
  end(): void {
    const p = this.finger;
    this.finger = null;
    if (p) this.onDir(null, p);
    this.paint(null);
  }

  /** Finger `p` still holds `dir` on the d-pad (asked before each repeat). */
  holding(p: P, dir: Dir): boolean {
    return p.isDown && this.pointer === p.id && this.held === dir;
  }

  private paint(dir: Dir | null): void {
    this.held = dir;
    this.show(dir);
  }
}
