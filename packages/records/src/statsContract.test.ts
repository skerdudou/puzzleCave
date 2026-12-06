// The contract between the game and the Worker: a batch as the game's StatsTracker builds it
// passes the Worker's check unchanged (the two packages mirror the Batch type, they share no code).
import { describe, expect, it } from 'vitest';
import type { SaveData } from '../../game/src/save';
import { StatsTracker } from '../../game/src/stats/tracker';
import { parseBatch } from './statsBatch';

const ID = 'AAAAAAAAAAAAAAAAAAAAAA';

function memory() {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
  };
}

describe('stats contract', () => {
  it("a full send from the game's tracker, with a first win, passes parseBatch unchanged", () => {
    const tracker = new StatsTracker(memory(), 'k');
    tracker.launch();
    tracker.visible(0);
    // pc-01: lost once, then won (its first win); pc-02: tried, not won
    tracker.attempt('pc-01');
    tracker.endRun();
    tracker.attempt('pc-01');
    tracker.finished('pc-01', false, true);
    tracker.attempt('pc-02');
    tracker.endRun();
    const data = {
      stats: { id: ID, since: 0, changed: 0 },
      levels: {
        'pc-01': {
          completed: true,
          bestMoves: 42,
          bestTimeMs: 12_345,
          masterBestMoves: 44,
          masterBestTimeMs: 20_000,
          medals: { moves: 'gold', time: 'silver', master: 'grandMaster' },
        },
        'pc-02': { completed: false, medals: {} },
        // won on another device or before: in the full send, without attempts
        'pc-03': { completed: true, bestMoves: 10, medals: { moves: 'bronze' } },
      },
    } as unknown as SaveData;

    const batch = tracker.next(data, '1.1.0', 90_000)!;
    expect(batch.levels.map((l) => l.level)).toEqual(['pc-01', 'pc-02', 'pc-03']);
    expect(batch.levels[0]).toMatchObject({ attempts: 2, winAt: 2 });
    const wire = JSON.parse(JSON.stringify(batch)) as unknown;
    expect(parseBatch(wire, () => true)).toEqual(batch);
  });
});
