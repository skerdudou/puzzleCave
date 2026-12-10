import { expect, test, vi } from 'vitest';
import type { ArcadeAnswer, ArcadeSubmission } from './arcadeApi';
import { makeArcadePending } from './arcadePending';

const ID = 'A'.repeat(22);
const sub = (run: string): ArcadeSubmission => ({ run, id: ID, by: 'ABC' });
const ok: ArcadeAnswer = { ok: true, rank: 1, ticks: 10, at: 1 };
const no = (reason: Extract<ArcadeAnswer, { ok: false }>['reason']): ArcadeAnswer => ({
  ok: false,
  reason,
});
function memory() {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
  };
}

test('kept for a retry on network, server and origin only', async () => {
  for (const [answer, kept] of [
    ['network', 1],
    [no('server'), 1],
    [no('origin'), 1],
    [no('bad-run'), 0],
    [no('too-long'), 0],
    [no('seed-taken'), 0],
    [no('not-ranked'), 0],
    [no('no-ranking'), 0],
    [no('bad-request'), 0],
    [ok, 0],
  ] as const) {
    const p = makeArcadePending(memory(), 'k');
    p.add(sub('aaa'));
    await p.flush(async () => answer);
    expect(p.size, JSON.stringify(answer)).toBe(kept);
  }
});

test('flush gives the answers received with their runs, none for a network failure', async () => {
  const p = makeArcadePending(memory(), 'k');
  p.add(sub('a'));
  p.add(sub('bb'));
  const send = vi.fn<(s: ArcadeSubmission) => Promise<ArcadeAnswer | 'network'>>();
  send.mockResolvedValueOnce(ok).mockResolvedValueOnce('network');
  // the longest run first
  expect(await p.flush(send)).toEqual([{ run: 'bb', answer: ok }]);
  expect(p.size).toBe(1);
});

test('flushes never overlap: one asked meanwhile runs after, once, for every caller', async () => {
  const p = makeArcadePending(memory(), 'k');
  p.add(sub('a'));
  let inFlight = 0;
  let most = 0;
  const sent: string[] = [];
  const gates: (() => void)[] = [];
  const send = async (s: ArcadeSubmission): Promise<ArcadeAnswer | 'network'> => {
    inFlight++;
    most = Math.max(most, inFlight);
    sent.push(s.run);
    await new Promise<void>((resolve) => gates.push(resolve));
    inFlight--;
    return ok;
  };
  const first = p.flush(send);
  // a run ended while the launch's flush is still sending
  p.add(sub('bb'));
  const second = p.flush(send);
  const third = p.flush(send);
  expect(second).toBe(third);
  while (sent.length < 2 || gates.length) {
    await Promise.resolve();
    gates.shift()?.();
    await new Promise((r) => setTimeout(r, 0));
  }
  expect(await first).toEqual([{ run: 'a', answer: ok }]);
  expect(await second).toEqual([{ run: 'bb', answer: ok }]);
  expect(sent).toEqual(['a', 'bb']);
  expect(most).toBe(1);
  expect(p.size).toBe(0);
});

test('at most 5 are kept: the longest runs', () => {
  const p = makeArcadePending(memory(), 'k');
  for (const run of ['a', 'bbbbbb', 'cc', 'ddd', 'eeee', 'fffff', 'gggggggg']) p.add(sub(run));
  expect(p.size).toBe(5);
});

test('kept across launches, the same run once', async () => {
  const storage = memory();
  const first = makeArcadePending(storage, 'k');
  first.add(sub('abc'));
  first.add(sub('abc'));
  expect(first.size).toBe(1);
  const second = makeArcadePending(storage, 'k');
  expect(second.size).toBe(1);
  const send = vi.fn(async (_s: ArcadeSubmission) => ok);
  await second.flush(send);
  expect(send).toHaveBeenCalledWith(sub('abc'));
  expect(makeArcadePending(storage, 'k').size).toBe(0);
});

test('stored entries of the wrong shape are ignored', () => {
  const storage = memory();
  storage.setItem(
    'k',
    JSON.stringify([
      sub('good'),
      { run: 'x', id: 'short', by: 'ABC' },
      { run: '', id: ID, by: 'ABC' },
      { run: 'x', id: ID },
      'junk',
      null,
    ]),
  );
  expect(makeArcadePending(storage, 'k').size).toBe(1);
  storage.setItem('k', 'not json');
  expect(makeArcadePending(storage, 'k').size).toBe(0);
});

test('a send that throws keeps the run', async () => {
  const p = makeArcadePending(memory(), 'k');
  p.add(sub('a'));
  await p.flush(async () => {
    throw new Error('boom');
  });
  expect(p.size).toBe(1);
});

test('a run of another ranking id is dropped unsent: the player left the ranking or adopted another id', async () => {
  for (const current of [null, 'B'.repeat(22)]) {
    const p = makeArcadePending(
      memory(),
      'k',
      () => current,
      () => 'XYZ',
    );
    p.add(sub('aaa'));
    const send = vi.fn(async (_s: ArcadeSubmission) => ok);
    expect(await p.flush(send)).toEqual([]);
    expect(send, String(current)).not.toHaveBeenCalled();
    expect(p.size).toBe(0);
  }
});

test("a run of the save's id is sent with the save's initials now (the player renamed)", async () => {
  const p = makeArcadePending(
    memory(),
    'k',
    () => ID,
    () => 'XYZ',
  );
  p.add(sub('aaa'));
  const send = vi.fn(async (_s: ArcadeSubmission) => ok);
  expect(await p.flush(send)).toEqual([{ run: 'aaa', answer: ok }]);
  expect(send).toHaveBeenCalledWith({ run: 'aaa', id: ID, by: 'XYZ' });
  expect(p.size).toBe(0);
});
