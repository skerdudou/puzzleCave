import { describe, expect, test } from 'vitest';
import { ArcadeClock, COUNT_STEP_MS } from './arcadeClock';

const TICK = 25;

/** Frames of `ms` each until `total` ms have passed; the steps shown on the way. */
function run(clock: ArcadeClock, total: number, ms = 16): (number | null)[] {
  const shown: (number | null)[] = [];
  for (let t = 0; t < total; t += ms) {
    const s = clock.frame(Math.min(ms, total - t));
    if (s !== null) shown.push(s);
  }
  return shown;
}

function ticks(clock: ArcadeClock): number {
  let n = 0;
  while (clock.takeTick()) n++;
  return n;
}

describe('the countdown', () => {
  test('3, 2, 1, then GO, a step every COUNT_STEP_MS', () => {
    const clock = new ArcadeClock(TICK);
    expect(clock.step).toBe(3);
    expect(run(clock, COUNT_STEP_MS - 1)).toEqual([]);
    expect(run(clock, 1)).toEqual([2]);
    expect(run(clock, COUNT_STEP_MS)).toEqual([1]);
    expect(run(clock, COUNT_STEP_MS)).toEqual([0]);
    expect(clock.step).toBe(0);
    // GO shown a step too, then nothing
    run(clock, COUNT_STEP_MS);
    expect(clock.step).toBeNull();
  });

  test('no tick and no input before GO; the ticks start at GO', () => {
    const clock = new ArcadeClock(TICK);
    run(clock, 3 * COUNT_STEP_MS - 1);
    expect(clock.live).toBe(false);
    expect(ticks(clock)).toBe(0);
    // GO reached 49 ms into a frame: those ms are the run's, nothing before them
    clock.frame(50);
    expect(clock.step).toBe(0);
    expect(clock.live).toBe(true);
    expect(ticks(clock)).toBe(1);
    expect(clock.acc).toBe(49 - TICK);
  });

  test('its progress, 0 at the start to 1 at GO', () => {
    const clock = new ArcadeClock(TICK);
    expect(clock.progress).toBe(0);
    run(clock, 1.5 * COUNT_STEP_MS);
    expect(clock.progress).toBeCloseTo(0.5);
    run(clock, 1.5 * COUNT_STEP_MS);
    expect(clock.progress).toBe(1);
    run(clock, 5000);
    expect(clock.progress).toBe(1);
  });

  test('again from 3 at a restart', () => {
    const clock = new ArcadeClock(TICK);
    run(clock, 5000);
    expect(ticks(clock)).toBeGreaterThan(0);
    clock.restart();
    expect(clock.step).toBe(3);
    expect(clock.live).toBe(false);
    expect(clock.acc).toBe(0);
    run(clock, 1000);
    expect(ticks(clock)).toBe(0);
  });
});

describe('the run time', () => {
  test('a frame counts 100 ms at most (a long stall is not a burst of ticks)', () => {
    const clock = new ArcadeClock(TICK);
    run(clock, 5 * COUNT_STEP_MS);
    ticks(clock);
    clock.frame(2000);
    expect(ticks(clock)).toBe(4);
  });

  test('nothing counts once the run is over', () => {
    const clock = new ArcadeClock(TICK);
    run(clock, 5 * COUNT_STEP_MS);
    ticks(clock);
    clock.frame(50, false);
    expect(ticks(clock)).toBe(0);
  });

  test('nothing counts while the game is hidden: neither ticks nor the countdown', () => {
    const clock = new ArcadeClock(TICK);
    clock.hide();
    run(clock, 3000);
    expect(clock.step).toBe(3);
    clock.show();
    run(clock, 5 * COUNT_STEP_MS);
    ticks(clock);
    clock.hide();
    run(clock, 3000);
    expect(ticks(clock)).toBe(0);
    clock.show();
    clock.frame(50);
    expect(ticks(clock)).toBe(2);
  });
});
