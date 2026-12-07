import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { fromAscii, levelFingerprint, type Dir } from '@puzzlecave/core';
import { defaultSave, type SaveData } from '../save';

// a corridor: the exit 4 moves right of the start
const level = fromAscii(['#######', '#@...E#', '#######'], { id: 'a' });
const FP = levelFingerprint(level);
const ID = 'A'.repeat(22);
const state = vi.hoisted(() => ({
  ranked: true,
  record: undefined as { moves: number; by?: string } | undefined,
  enters: undefined as { record: boolean } | undefined,
  pending: [] as unknown[],
  accepted: [] as unknown[][],
  sent: [] as unknown[][],
}));
vi.mock('../levels', () => ({ levelById: () => level, isRanked: () => state.ranked }));
vi.mock('./liveRecords', () => ({
  effectiveRecord: () => state.record,
  entersRanking: () => state.enters,
  applyAccepted: (...a: unknown[]) => state.accepted.push(a),
}));
vi.mock('./pending', () => ({ addPending: (s: unknown) => state.pending.push(s) }));
vi.mock('./sent', () => ({ markSent: (...a: unknown[]) => state.sent.push(a) }));

import { autoSend, runSubmission } from './autoSend';
import { bindRankingSave } from './identity';

const R: Dir = 'right';
const won: Dir[] = [R, R, R, R];
let data: SaveData;
let fetchMock: ReturnType<typeof vi.fn>;
const answer = (body: unknown, status = 200) =>
  fetchMock.mockResolvedValue(new Response(JSON.stringify(body), { status }));
const sentBody = () => JSON.parse(fetchMock.mock.calls[0]![1].body as string) as unknown;

beforeEach(() => {
  state.ranked = true;
  state.record = { moves: 6, by: 'XYZ' };
  state.enters = { record: false };
  state.pending = [];
  state.accepted = [];
  state.sent = [];
  data = { ...defaultSave(), ranking: { choice: 'initials', id: ID, changed: 1 }, trigram: 'J.P' };
  bindRankingSave(() => data);
  fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

test('participating, the run enters: sent with the id and the initials', async () => {
  answer({ ok: true, moves: 4, rank: 3, record: false, at: 99 });
  expect(await autoSend('a', 'normal', won)).toEqual({ kind: 'ranked', rank: 3, record: false });
  expect(String(fetchMock.mock.calls[0]![0])).toMatch(/\/submit$/);
  expect(sentBody()).toEqual({
    level: 'a',
    mode: 'normal',
    moves: 'RRRR',
    fp: FP,
    id: ID,
    by: 'J.P',
  });
  expect(state.accepted).toEqual([['a', FP, 'J.P', 4, false]]);
  expect(state.sent).toEqual([['a', 99]]);
});

test('participating anonymously: by ???', async () => {
  data.ranking = { choice: 'anonymous', id: ID, changed: 1 };
  answer({ ok: true, moves: 4, rank: 1, record: true, at: 99 });
  expect(await autoSend('a', 'normal', won)).toEqual({ kind: 'ranked', rank: 1, record: true });
  expect(sentBody()).toMatchObject({ id: ID, by: '???' });
});

test('participating, the run does not enter: nothing sent', async () => {
  state.enters = undefined;
  expect(await autoSend('a', 'normal', won)).toEqual({ kind: 'none' });
  expect(fetchMock).not.toHaveBeenCalled();
});

test('not participating, the run beats the best known: sent with neither id nor initials', async () => {
  data.ranking = { choice: 'off', id: null, changed: 1 };
  answer({ ok: true, moves: 4, rank: null, record: true, at: 99 });
  expect(await autoSend('a', 'normal', won)).toEqual({ kind: 'record' });
  expect(sentBody()).toEqual({ level: 'a', mode: 'normal', moves: 'RRRR', fp: FP });
  // never listed: not the live record, not an own entry
  expect(state.accepted).toEqual([]);
  expect(state.sent).toEqual([]);
});

test('not participating (or no choice yet), no record: nothing sent', async () => {
  data.ranking = { choice: 'off', id: null, changed: 1 };
  state.record = { moves: 4 };
  expect(await autoSend('a', 'normal', won)).toEqual({ kind: 'none' });
  delete data.ranking;
  expect(await autoSend('a', 'normal', won)).toEqual({ kind: 'none' });
  expect(fetchMock).not.toHaveBeenCalled();
});

test('an unranked level or a lost run: nothing sent', async () => {
  state.ranked = false;
  state.enters = undefined;
  data.ranking = { choice: 'off', id: null, changed: 1 };
  expect(await autoSend('a', 'normal', won)).toEqual({ kind: 'none' });
  state.ranked = true;
  expect(await autoSend('a', 'normal', [R, R])).toEqual({ kind: 'none' });
  expect(fetchMock).not.toHaveBeenCalled();
});

test('no connection: kept as pending, with its id', async () => {
  fetchMock.mockRejectedValue(new TypeError('offline'));
  expect(await autoSend('a', 'normal', won)).toEqual({ kind: 'pending' });
  expect(state.pending).toEqual([
    { level: 'a', mode: 'normal', moves: 'RRRR', fp: FP, id: ID, by: 'J.P' },
  ]);
});

test('not participating, a not-ranked answer: the record was beaten meanwhile', async () => {
  data.ranking = { choice: 'off', id: null, changed: 1 };
  answer({ ok: false, reason: 'not-ranked' }, 400);
  expect(await autoSend('a', 'normal', won)).toEqual({ kind: 'not-ranked', recordOnly: true });
});

test('a refused origin is retried later too', async () => {
  answer({ ok: false, reason: 'origin' }, 403);
  expect(await autoSend('a', 'normal', won)).toEqual({ kind: 'pending' });
  expect(state.pending).toHaveLength(1);
});

test.each([
  ['not-better', 'not-better'],
  ['not-ranked', 'not-ranked'],
  ['not-won', 'refused'],
  ['bad-trigram', 'refused'],
] as const)('a %s answer: %s, nothing kept', async (reason, kind) => {
  answer({ ok: false, reason }, 400);
  expect(await autoSend('a', 'normal', won)).toEqual({ kind });
  expect(state.pending).toEqual([]);
  expect(state.sent).toEqual([]);
});

test("not participating, the Worker could not open the record's issue: kept as pending", async () => {
  data.ranking = { choice: 'off', id: null, changed: 1 };
  answer({ ok: false, reason: 'server' });
  expect(await autoSend('a', 'normal', won)).toEqual({ kind: 'pending' });
  expect(state.pending).toEqual([{ level: 'a', mode: 'normal', moves: 'RRRR', fp: FP }]);
});

test('runSubmission: what a won run would send, null when nothing (no line shown for it)', () => {
  expect(runSubmission('a', 'normal', won)).toMatchObject({ id: ID, by: 'J.P' });
  state.enters = undefined;
  expect(runSubmission('a', 'normal', won)).toBeNull();
  data.ranking = { choice: 'off', id: null, changed: 1 };
  expect(runSubmission('a', 'normal', won)).toEqual({
    level: 'a',
    mode: 'normal',
    moves: 'RRRR',
    fp: FP,
  });
  state.record = { moves: 4 };
  expect(runSubmission('a', 'normal', won)).toBeNull();
  expect(fetchMock).not.toHaveBeenCalled();
});
