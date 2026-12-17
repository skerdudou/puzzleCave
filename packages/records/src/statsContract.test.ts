// The contract between the game and the Worker: totals as the game's StatsTracker builds them
// pass the Worker's check unchanged (the two packages mirror the Totals type, they share no code).
import { describe, expect, it } from 'vitest';
import { defaultSave } from '../../game/src/save';
import {
  countArcadeRun,
  countAttempt,
  countFirstWin,
  countLaunch,
  countPlay,
} from '../../game/src/stats/play';
import { StatsTracker } from '../../game/src/stats/tracker';
import { parseTotals } from './statsBatch';

const ID = 'AAAAAAAAAAAAAAAAAAAAAA';
const DEV_1 = 'DDDDDDDDDDDDDDDDDDDDDD';
const DEV_2 = 'EEEEEEEEEEEEEEEEEEEEEE';

function memory() {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
  };
}

/** A save with something played (else there is nothing to send). */
const playedSave = () => {
  const d = defaultSave();
  d.levels = { 'pc-01': { completed: true, medals: {} } };
  return d;
};

describe('stats contract', () => {
  it("the game's totals, with a first win and two devices, pass parseTotals unchanged", () => {
    const data = defaultSave();
    data.stats = { id: ID, since: 0, changed: 0 };
    data.levels = {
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
    };
    countLaunch(data, DEV_1, 1000, 'touch');
    countPlay(data, DEV_1, 90_000, 2000);
    // pc-01: lost once on the other device, then won here (its first win); pc-02: tried
    countAttempt(data, DEV_2, 'pc-01', 500);
    countAttempt(data, DEV_1, 'pc-01', 3000);
    countFirstWin(data, 'pc-01');
    countAttempt(data, DEV_1, 'pc-02', 4000);

    const totals = new StatsTracker(memory(), 'k').next(data, '1.1.3')!;
    expect(totals).toMatchObject({ stamp: 4000, launches: 1, gameMs: 90_000 });
    expect(totals.forms).toEqual({ touch: 90_000, desktop: 0 });
    expect(totals.levels.map((l) => l.level)).toEqual(['pc-01', 'pc-02', 'pc-03']);
    expect(totals.levels[0]).toMatchObject({ attempts: 2, firstWin: 2 });
    const wire = JSON.parse(JSON.stringify(totals)) as unknown;
    expect(parseTotals(wire, () => true)).toEqual(totals);
  });

  it("the game's arcade totals, from two devices, pass parseTotals unchanged", () => {
    const data = defaultSave();
    data.stats = { id: ID, since: 0, changed: 0 };
    const day = 24 * 3600 * 1000;
    countArcadeRun(data, DEV_1, { ms: 47_000, cause: 'rock', phase: 2, piece: 'maze11' }, 1000);
    countArcadeRun(data, DEV_1, { ms: 3000, cause: 'red', phase: 0, piece: 'open' }, 40 * day);
    countArcadeRun(data, DEV_2, { ms: 900_000, cause: 'water', phase: 3, piece: 'ferry13' }, 500);
    const totals = new StatsTracker(memory(), 'k').next(data, '1.2.0')!;
    expect(totals.arcade).toMatchObject({ runs: 3, bestMs: 900_000 });
    const wire = JSON.parse(JSON.stringify(totals)) as unknown;
    expect(parseTotals(wire, () => true)).toEqual(totals);
  });

  it("the game's settings and platform, with every ranking choice, pass parseTotals unchanged", () => {
    const data = playedSave();
    data.stats = { id: ID, since: 0, changed: 0 };
    data.trigram = 'ABC';
    const env = { lang: 'fr', cloud: true, platform: 'web', form: 'touch' as const };
    for (const choice of ['initials', 'anonymous', 'off', undefined] as const) {
      if (choice === undefined) delete data.ranking;
      else data.ranking = { choice, id: choice === 'off' ? null : ID, changed: 1 };
      const totals = new StatsTracker(memory(), 'k').next(data, '1.1.4', env)!;
      expect(Object.keys(totals.settings!)).toHaveLength(17);
      expect(totals.settings!.ranking).toBe(choice ?? 'none');
      const wire = JSON.parse(JSON.stringify(totals)) as unknown;
      expect(parseTotals(wire, () => true)).toEqual(totals);
    }
  });

  it('totals from an older client, with floatingBlocks in the settings, still parse', () => {
    const data = playedSave();
    data.stats = { id: ID, since: 0, changed: 0 };
    const totals = new StatsTracker(memory(), 'k').next(data, '1.1.4', {
      lang: 'fr',
      cloud: true,
      platform: 'web',
      form: 'touch',
    })!;
    const wire = JSON.parse(JSON.stringify(totals)) as { settings: Record<string, unknown> };
    wire.settings.floatingBlocks = true;
    const parsed = parseTotals(wire, () => true);
    expect(parsed).not.toBeNull();
    expect(parsed!.settings).toMatchObject({ floatingBlocks: true });
  });
});
