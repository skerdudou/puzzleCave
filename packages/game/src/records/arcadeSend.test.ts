import { describe, expect, test, vi } from 'vitest';
import { defaultSave, type SaveData } from '../save';
import type { ArcadeAnswer, ArcadeBoardRow, ArcadeSubmission } from './arcadeApi';
import type { ArcadeSent } from './arcadePending';
import { arcadeSubmission, sendArcadeRun } from './arcadeSend';

const ID = 'A'.repeat(22);
const TEXT = 'arcade 7 400 5:r';

function save(choice: 'initials' | 'anonymous' | 'off' | null, trigram?: string): SaveData {
  const data = defaultSave();
  if (choice) data.ranking = { choice, id: choice === 'off' ? null : ID, changed: 1 };
  if (trigram) data.trigram = trigram;
  return data;
}
const board = (n: number, ticks = 1000): ArcadeBoardRow[] =>
  Array.from({ length: n }, (_, i) => ({ by: 'XYZ', ticks: ticks + n - i, at: i }));
const run = (ticks: number) => ({ text: TEXT, ticks, ms: ticks * 25 });

describe('arcadeSubmission', () => {
  test('a new best beating the 100th is sent, signed', () => {
    expect(arcadeSubmission(save('initials', 'ABC'), run(1200), 0, board(100))).toEqual({
      run: TEXT,
      id: ID,
      by: 'ABC',
    });
    expect(arcadeSubmission(save('anonymous'), run(1200), 0, board(100))?.by).toBe('???');
  });

  test('nothing when the player takes no part (off, or not chosen yet)', () => {
    expect(arcadeSubmission(save('off'), run(1200), 0, null)).toBeNull();
    expect(arcadeSubmission(save(null), run(1200), 0, null)).toBeNull();
  });

  test('nothing when the run is not a new personal best', () => {
    expect(arcadeSubmission(save('anonymous'), run(400), 400 * 25, null)).toBeNull();
    expect(arcadeSubmission(save('anonymous'), run(400), 500 * 25, null)).toBeNull();
    expect(arcadeSubmission(save('anonymous'), run(401), 400 * 25, null)).not.toBeNull();
  });

  test('a full board: only a run beating its 100th (equal: the earlier run stays ahead)', () => {
    // board(100) runs from 1100 down to 1001 ticks
    expect(arcadeSubmission(save('anonymous'), run(1001), 0, board(100))).toBeNull();
    expect(arcadeSubmission(save('anonymous'), run(1002), 0, board(100))).not.toBeNull();
  });

  test('the board unknown (offline) or not full: sent', () => {
    expect(arcadeSubmission(save('anonymous'), run(10), 0, null)).not.toBeNull();
    expect(arcadeSubmission(save('anonymous'), run(10), 0, board(99))).not.toBeNull();
    expect(arcadeSubmission(save('anonymous'), run(10), 0, [])).not.toBeNull();
  });
});

describe('sendArcadeRun', () => {
  const sub: ArcadeSubmission = { run: TEXT, id: ID, by: 'ABC' };
  const ok: ArcadeAnswer = { ok: true, rank: 7, ticks: 400, at: 1 };
  const deps = (sent: ArcadeSent[]) => ({
    add: vi.fn<(s: ArcadeSubmission) => void>(),
    flush: vi.fn(async () => sent),
  });

  test('queued first, then flushed: the place given', async () => {
    const d = deps([
      { run: 'arcade 1 2 3', answer: { ok: true, rank: 1, ticks: 9, at: 1 } },
      { run: TEXT, answer: ok },
    ]);
    expect(await sendArcadeRun(sub, d)).toEqual({ sent: 'ranked', rank: 7 });
    expect(d.add).toHaveBeenCalledWith(sub);
    expect(d.add.mock.invocationCallOrder[0]).toBeLessThan(d.flush.mock.invocationCallOrder[0]!);
  });

  test('no answer (offline), or one worth trying again: queued', async () => {
    expect(await sendArcadeRun(sub, deps([]))).toEqual({ sent: 'queued' });
    expect(
      await sendArcadeRun(sub, deps([{ run: TEXT, answer: { ok: false, reason: 'server' } }])),
    ).toEqual({ sent: 'queued' });
  });

  test('the Worker not updated yet: kept, sent later; the game not updated in time: said', async () => {
    expect(
      await sendArcadeRun(sub, deps([{ run: TEXT, answer: { ok: false, reason: 'newer' } }])),
    ).toEqual({ sent: 'later' });
    expect(
      await sendArcadeRun(sub, deps([{ run: TEXT, answer: { ok: false, reason: 'outdated' } }])),
    ).toEqual({ sent: 'outdated' });
  });

  test('refused for good (not ranked, seed taken…): nothing said', async () => {
    for (const reason of ['not-ranked', 'seed-taken', 'bad-run'] as const)
      expect(
        await sendArcadeRun(sub, deps([{ run: TEXT, answer: { ok: false, reason } }])),
      ).toEqual({ sent: 'none' });
  });
});
