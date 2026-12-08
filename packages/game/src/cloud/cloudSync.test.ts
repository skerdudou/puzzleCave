import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import {
  decodeSave,
  defaultSave,
  encodeSave,
  exportCloud,
  importSave,
  type KV,
  type SaveData,
} from '../save';
import { CloudSync, deletionMark, isDeletionMark, type CloudAuth } from './cloudSync';
import { NeedsClick } from './googleAuth';
import type { ReplayConflict } from './merge';
import { RemoteError, type RemoteSave } from './remote';

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

const DEV = 'DDDDDDDDDDDDDDDDDDDDDD';
const OTHER = 'OOOOOOOOOOOOOOOOOOOOOO';
const level = (bestMoves: number) => ({ completed: true, bestMoves, medals: {} });

/** A fake remote holding the Drive file's text; `fail` makes the next calls throw it. */
function fakeRemote(text: string | null = null) {
  const r = {
    text,
    reads: 0,
    writes: 0,
    fail: null as Error | null,
    gate: null as Promise<void> | null,
    async read() {
      if (r.fail) throw r.fail;
      r.reads++;
      if (r.gate) await r.gate;
      return r.text;
    },
    async write(t: string) {
      if (r.fail) throw r.fail;
      if (r.writeGate) await r.writeGate;
      r.writes++;
      r.text = t;
    },
    /** the next writes wait for it (a slow request) */
    writeGate: null as Promise<void> | null,
    removes: 0,
    async remove() {
      r.removes++;
      r.text = null;
    },
  };
  return r satisfies RemoteSave;
}

function fakeAuth(connected = true) {
  const a = {
    connected,
    email: connected ? 'me@example.com' : null,
    connects: 0,
    /** the grant revoked at Google (only Delete my Drive save may) */
    revokes: 0,
    async revoke() {
      a.revokes++;
      a.connected = false;
    },
    firstSyncPending: false,
    accessLost: false,
    async connect() {
      a.connects++;
      a.connected = true;
      a.firstSyncPending = true;
    },
    markFirstSynced() {
      a.firstSyncPending = false;
    },
    async disconnect() {
      a.connected = false;
      a.firstSyncPending = false;
    },
    renewFails: false,
    async renewOnTap() {
      if (a.renewFails) throw new NeedsClick();
    },
  };
  return a satisfies CloudAuth;
}

const mem = (): KV & { data: Record<string, string> } => {
  const data: Record<string, string> = {};
  return { data, getItem: (k) => data[k] ?? null, setItem: (k, v) => void (data[k] = v) };
};

function make(
  opts: {
    remote?: ReturnType<typeof fakeRemote>;
    auth?: ReturnType<typeof fakeAuth>;
    data?: SaveData;
    confirm?: boolean;
  } = {},
) {
  const remote = opts.remote ?? fakeRemote();
  const auth = opts.auth ?? fakeAuth();
  const box = {
    data: opts.data ?? defaultSave(),
    sets: 0,
    asked: [] as ReplayConflict[][],
    /** the gone dates this device split off at, with the Drive writes done by then */
    splits: [] as { at: number; writes: number }[],
    /** each time this device left the shared save for good (the Drive save deleted, access lost) */
    leftAll: [] as { reason: 'deleted' | 'lost'; fromHere: boolean }[],
  };
  const storage = mem();
  const events = { online: () => {}, visibility: (_hidden: boolean) => {} };
  const sync = new CloudSync({
    auth,
    remote,
    getData: () => box.data,
    setData: (d) => {
      box.data = d;
      box.sets++;
    },
    storage,
    corruptKey: 'cloud.corrupt',
    device: () => DEV,
    onSplit: (at) => void box.splits.push({ at, writes: remote.writes }),
    onLeftAll: (reason, fromHere) => void box.leftAll.push({ reason, fromHere }),
    confirmConflicts: async (c) => {
      box.asked.push(c);
      return opts.confirm ?? true;
    },
    listen: (online, visibility) => {
      events.online = online;
      events.visibility = visibility;
    },
  });
  return { sync, remote, auth, box, storage, events };
}

const remoteSave = (r: { text: string | null }) => importSave(r.text!);

test('first connection with an empty Drive pushes the local save', async () => {
  const data = { ...defaultSave(), levels: { a: level(5) } };
  const { sync, remote, auth } = make({ auth: fakeAuth(false), data });
  expect(sync.status).toBe('off');
  await sync.connect();
  expect(auth.connects).toBe(1);
  expect(remoteSave(remote).levels).toEqual({ a: level(5) });
  expect(sync.status).toBe('synced');
  expect(sync.lastSyncAt).not.toBeNull();
});

test('first connection merges and asks about conflicts; refusing disconnects and changes nothing', async () => {
  const local = {
    ...defaultSave(),
    replays: { a: { mode: 'normal' as const, moves: 'UU', savedAt: 9 } },
  };
  const drive = {
    ...defaultSave(),
    levels: { b: level(3) },
    replays: { a: { mode: 'normal' as const, moves: 'DD', savedAt: 1 } },
  };
  const refused = make({
    auth: fakeAuth(false),
    data: local,
    remote: fakeRemote(exportCloud(drive)),
    confirm: false,
  });
  await refused.sync.connect();
  expect(refused.box.asked).toEqual([[{ levelId: 'a', local: local.replays.a }]]);
  expect(refused.auth.connected).toBe(false);
  expect(refused.box.sets).toBe(0);
  expect(refused.remote.writes).toBe(0);
  expect(refused.sync.status).toBe('off');

  const accepted = make({
    auth: fakeAuth(false),
    data: local,
    remote: fakeRemote(exportCloud(drive)),
  });
  await accepted.sync.connect();
  expect(accepted.box.data.replays.a!.moves).toBe('DD');
  expect(accepted.box.data.levels).toEqual({ b: level(3) });
});

test('a change is pushed once after 3 s, however many changes', async () => {
  const { sync, remote, box } = make({ remote: fakeRemote(exportCloud(defaultSave())) });
  await sync.start();
  const before = remote.writes;
  box.data = { ...box.data, levels: { a: level(4) } };
  sync.changed();
  sync.changed();
  await vi.advanceTimersByTimeAsync(2900);
  expect(remote.writes).toBe(before);
  sync.changed();
  await vi.advanceTimersByTimeAsync(3000);
  expect(remote.writes).toBe(before + 1);
  expect(remoteSave(remote).levels).toEqual({ a: level(4) });
});

test('a change during a sync triggers one more sync', async () => {
  const { sync, remote, box } = make({ remote: fakeRemote(exportCloud(defaultSave())) });
  let open!: () => void;
  remote.gate = new Promise((r) => (open = r));
  const first = sync.syncNow();
  await vi.advanceTimersByTimeAsync(0);
  box.data = { ...box.data, levels: { a: level(7) } };
  sync.changed();
  remote.gate = null;
  open();
  await first;
  await vi.advanceTimersByTimeAsync(0);
  expect(remote.reads).toBe(2);
  expect(remoteSave(remote).levels).toEqual({ a: level(7) });
});

test('a Drive file of a newer version is never written: status updateNeeded', async () => {
  const newer = encodeSave(JSON.stringify({ version: 99, levels: {} }));
  const { sync, remote } = make({ remote: fakeRemote(newer) });
  await sync.syncNow();
  expect(sync.status).toBe('updateNeeded');
  expect(remote.writes).toBe(0);
  expect(remote.text).toBe(newer);
});

test('an unreadable Drive file is kept aside, then replaced', async () => {
  const data = { ...defaultSave(), levels: { a: level(2) } };
  const { sync, remote, storage } = make({ remote: fakeRemote('garbage'), data });
  await sync.syncNow();
  expect(storage.data['cloud.corrupt']).toBe('garbage');
  expect(remoteSave(remote).levels).toEqual({ a: level(2) });
  expect(sync.status).toBe('synced');
});

test('offline: status offline, local data untouched, synced again on online', async () => {
  const data = { ...defaultSave(), levels: { a: level(2) } };
  const { sync, remote, box, events } = make({
    remote: fakeRemote(exportCloud(defaultSave())),
    data,
  });
  remote.fail = new RemoteError('offline');
  await sync.start();
  expect(sync.status).toBe('offline');
  expect(box.data).toBe(data);
  remote.fail = null;
  events.online();
  await vi.advanceTimersByTimeAsync(0);
  expect(sync.status).toBe('synced');
  expect(remoteSave(remote).levels).toEqual({ a: level(2) });
});

test('NeedsClick: status needsClick; reconnect syncs', async () => {
  const { sync, remote } = make({ remote: fakeRemote(exportCloud(defaultSave())) });
  remote.fail = new NeedsClick();
  await sync.syncNow();
  expect(sync.status).toBe('needsClick');
  remote.fail = null;
  await sync.reconnect();
  expect(sync.status).toBe('synced');
});

test('pushReset writes resetAt and pushes at once', async () => {
  vi.setSystemTime(123_456);
  const drive = { ...defaultSave(), levels: { a: level(1) } };
  const { sync, remote, box } = make({ remote: fakeRemote(exportCloud(drive)) });
  await sync.pushReset();
  expect(box.data.resetAt).toBe(123_456);
  expect(remoteSave(remote)).toMatchObject({ resetAt: 123_456, levels: {} });
});

test('hidden with a pending change syncs at once', async () => {
  const { sync, remote, box, events } = make({ remote: fakeRemote(exportCloud(defaultSave())) });
  await sync.start();
  const before = remote.writes;
  box.data = { ...box.data, levels: { a: level(9) } };
  sync.changed();
  events.visibility(true);
  await vi.advanceTimersByTimeAsync(0);
  expect(remote.writes).toBe(before + 1);
});

test('access lost at Google: reconnection needed; reconnect connects again', async () => {
  const auth = fakeAuth(false);
  auth.accessLost = true;
  const { sync, remote, box } = make({ auth, remote: fakeRemote(exportCloud(defaultSave())) });
  expect(sync.status).toBe('needsClick');
  expect(sync.connected).toBe(false);
  await sync.syncNow();
  expect(sync.status).toBe('needsClick');
  // lost on an earlier visit: left then, not again
  expect(box.leftAll).toEqual([]);
  await sync.reconnect();
  expect(auth.connects).toBe(1);
  expect(sync.status).toBe('synced');
  expect(remote.reads).toBeGreaterThan(0);
});

test('access lost during a sync: reconnection needed, not "not connected"', async () => {
  const { sync, remote, auth } = make({ remote: fakeRemote(exportCloud(defaultSave())) });
  remote.fail = new NeedsClick();
  // Google refused the renewal during the call: the auth is no longer connected afterwards
  auth.accessLost = true;
  const read = remote.read.bind(remote);
  remote.read = async () => {
    auth.connected = false;
    return read();
  };
  await sync.syncNow();
  expect(sync.status).toBe('needsClick');
});

test('access lost leaves once', async () => {
  const { sync, remote, auth, box } = make({ remote: fakeRemote(exportCloud(defaultSave())) });
  // Google refused the renewal (invalid_grant): GoogleAuth forgot the tokens, marked lost
  remote.fail = new NeedsClick();
  const read = remote.read.bind(remote);
  remote.read = async () => {
    auth.connected = false;
    auth.accessLost = true;
    return read();
  };
  await sync.syncNow();
  expect(box.leftAll).toEqual([{ reason: 'lost', fromHere: false }]);
  expect(sync.status).toBe('needsClick');
  await sync.syncNow();
  sync.changed();
  await vi.advanceTimersByTimeAsync(5000);
  expect(box.leftAll).toHaveLength(1);
  expect(remote.writes).toBe(0);
});

test('a renewal refused for another reason does not leave', async () => {
  const { sync, remote, box } = make({ remote: fakeRemote(exportCloud(defaultSave())) });
  remote.fail = new NeedsClick();
  await sync.syncNow();
  expect(sync.status).toBe('needsClick');
  expect(box.leftAll).toEqual([]);
});

test('the deletion mark reads as a newer version to an older game', () => {
  // an older game (before the mark) reads it as any Drive file: a newer version, never corrupt
  // (which it would replace with its own save)
  const mark = deletionMark(42);
  expect(decodeSave(mark)).toBe('{"version":1000,"deleted":42}');
  expect(() => importSave(mark)).toThrow('version');
});

test('isDeletionMark recognises the framed mark and rejects a normal save', () => {
  expect(isDeletionMark(deletionMark(42))).toBe(true);
  expect(isDeletionMark(exportCloud(defaultSave()))).toBe(false);
  expect(isDeletionMark('garbage')).toBe(false);
  // unframed, or not a date
  expect(isDeletionMark('{"deleted":42}')).toBe(false);
  expect(isDeletionMark(encodeSave('{"version":1000,"deleted":"x"}'))).toBe(false);
});

test("a slow revoke: no sync meanwhile reads this device's own mark", async () => {
  const { sync, remote, auth, box } = make({ remote: fakeRemote(exportCloud(defaultSave())) });
  let open!: () => void;
  const gate = new Promise<void>((r) => (open = r));
  const revoke = auth.revoke;
  auth.revoke = async () => {
    await gate;
    await revoke();
  };
  const deleting = sync.deleteRemote();
  await vi.advanceTimersByTimeAsync(0);
  expect(remote.writes).toBe(1);
  // a change, then the page hidden, while the revoke is under way
  sync.changed();
  await sync.syncNow();
  await vi.advanceTimersByTimeAsync(5000);
  open();
  await deleting;
  expect(remote.reads).toBe(0);
  expect(box.leftAll).toEqual([{ reason: 'deleted', fromHere: true }]);
});

test('delete writes the deletion mark, revokes and leaves', async () => {
  vi.setSystemTime(1_000_000);
  const { sync, remote, auth, box } = make({ remote: fakeRemote(exportCloud(defaultSave())) });
  await sync.deleteRemote();
  expect(remote.text).toBe(deletionMark(1_000_000));
  expect(remote.removes).toBe(0);
  expect(auth.revokes).toBe(1);
  expect(auth.connected).toBe(false);
  expect(box.leftAll).toEqual([{ reason: 'deleted', fromHere: true }]);
  expect(sync.status).toBe('off');
  sync.changed();
  await vi.advanceTimersByTimeAsync(5000);
  expect(remote.writes).toBe(1);
});

test('delete offline: nothing revoked, still connected', async () => {
  const { sync, remote, auth, box } = make({ remote: fakeRemote(exportCloud(defaultSave())) });
  remote.fail = new RemoteError('offline');
  await sync.deleteRemote();
  expect(auth.revokes).toBe(0);
  expect(auth.connected).toBe(true);
  expect(box.leftAll).toEqual([]);
  expect(sync.status).toBe('offline');
});

test('a second delete while one runs returns the same promise', async () => {
  const { sync, remote, auth } = make({ remote: fakeRemote(exportCloud(defaultSave())) });
  let open!: () => void;
  remote.writeGate = new Promise((r) => (open = r));
  const first = sync.deleteRemote();
  const second = sync.deleteRemote();
  expect(second).toBe(first);
  open();
  await first;
  expect(remote.writes).toBe(1);
  expect(auth.revokes).toBe(1);
});

test('a sync that reads the deletion mark writes nothing and leaves', async () => {
  const data = { ...defaultSave(), levels: { a: level(4) } };
  const { sync, remote, auth, box } = make({ data, remote: fakeRemote(deletionMark(5)) });
  await sync.syncNow();
  expect(remote.writes).toBe(0);
  expect(remote.text).toBe(deletionMark(5));
  expect(auth.connected).toBe(false);
  expect(auth.revokes).toBe(0);
  expect(box.leftAll).toEqual([{ reason: 'deleted', fromHere: false }]);
  expect(box.data).toBe(data);
  expect(sync.status).toBe('off');
  sync.changed();
  await vi.advanceTimersByTimeAsync(5000);
  expect(remote.writes).toBe(0);
});

test("a first connection over the deletion mark writes this device's save", async () => {
  const data = { ...defaultSave(), levels: { a: level(4) } };
  const { sync, remote, box } = make({
    auth: fakeAuth(false),
    data,
    remote: fakeRemote(deletionMark(5)),
  });
  await sync.connect();
  expect(remoteSave(remote).levels).toEqual({ a: level(4) });
  expect(box.leftAll).toEqual([]);
  expect(sync.status).toBe('synced');
});

test('an interrupted first sync stays a first sync (merged, not replaced by a reset)', async () => {
  const local = {
    ...defaultSave(),
    levels: { a: level(5) },
    replays: { r: { mode: 'normal' as const, moves: 'UU', savedAt: 9 } },
  };
  // the Drive was reset by another device: a plain sync would take it as it is
  const drive = {
    ...defaultSave(),
    resetAt: 500,
    replays: { r: { mode: 'normal' as const, moves: 'DD', savedAt: 1 } },
  };
  const { sync, remote, auth, box } = make({
    auth: fakeAuth(false),
    data: local,
    remote: fakeRemote(exportCloud(drive)),
  });
  remote.fail = new RemoteError('offline');
  await sync.connect();
  expect(sync.status).toBe('offline');
  expect(auth.firstSyncPending).toBe(true);
  remote.fail = null;
  await sync.syncNow();
  expect(box.data.levels).toEqual({ a: level(5) });
  expect(box.asked).toHaveLength(1);
  expect(auth.firstSyncPending).toBe(false);
});

test('a pending change does not bring a deleted save back', async () => {
  const { sync, remote, box } = make({ remote: fakeRemote(exportCloud(defaultSave())) });
  box.data = { ...box.data, levels: { a: level(4) } };
  sync.changed();
  await vi.advanceTimersByTimeAsync(2900);
  // the deletion mark's write takes a while: the change's timer comes due meanwhile
  let done!: () => void;
  remote.writeGate = new Promise((r) => (done = r));
  const deleting = sync.deleteRemote();
  await vi.advanceTimersByTimeAsync(5000);
  done();
  await deleting;
  await vi.advanceTimersByTimeAsync(5000);
  expect(isDeletionMark(remote.text!)).toBe(true);
  expect(remote.writes).toBe(1);
});

/** A save with this device's compartment and another device's one changed at otherAt (none: null). */
function shared(otherAt: number | null): SaveData {
  const d = defaultSave();
  d.stats = { id: 'A'.repeat(22), since: 0, changed: 0 };
  d.play = {
    devices: { [DEV]: { launches: 2, playMs: 0, attempts: {}, changed: 100 } },
    gone: {},
    firstWin: {},
  };
  if (otherAt !== null)
    d.play.devices[OTHER] = { launches: 3, playMs: 0, attempts: { a: 1 }, changed: otherAt };
  return d;
}

test('leave with another device writes the gone mark, then splits', async () => {
  vi.setSystemTime(1_000_000);
  const data = shared(900_000);
  const drive = { ...shared(900_000), levels: { b: level(3) } };
  const { sync, remote, auth, box } = make({ data, remote: fakeRemote(exportCloud(drive)) });
  expect(await sync.leave()).toBe('split');
  const written = remoteSave(remote);
  expect(written.play!.gone).toEqual({ [DEV]: 1_000_000 });
  expect(Object.keys(written.play!.devices)).toEqual([OTHER]);
  // merged with the Drive's save, not written over it
  expect(written.levels).toEqual({ b: level(3) });
  expect(box.splits).toEqual([{ at: 1_000_000, writes: 1 }]);
  expect(auth.connected).toBe(false);
  expect(sync.status).toBe('off');
});

test('leave waits for the running sync', async () => {
  vi.setSystemTime(1_000_000);
  const remote = fakeRemote(exportCloud(shared(900_000)));
  const { sync, box } = make({ data: shared(900_000), remote });
  let open!: () => void;
  remote.gate = new Promise((r) => (open = r));
  const syncing = sync.syncNow();
  const leaving = sync.leave();
  await vi.advanceTimersByTimeAsync(0);
  expect(remote.reads).toBe(1);
  remote.gate = null;
  open();
  await syncing;
  expect(await leaving).toBe('split');
  expect(remote.reads).toBe(2);
  expect(box.splits).toHaveLength(1);
});

test('leave offline forgets the tokens and keeps the shared id', async () => {
  vi.setSystemTime(1_000_000);
  const remote = fakeRemote(exportCloud(shared(900_000)));
  const { sync, auth, box } = make({ data: shared(900_000), remote });
  remote.fail = new RemoteError('offline');
  expect(await sync.leave()).toBe('kept');
  expect(box.splits).toEqual([]);
  expect(auth.connected).toBe(false);
  expect(auth.revokes).toBe(0);
  expect(sync.status).toBe('off');
  expect(box.data.stats!.id).toBe('A'.repeat(22));
});

test('leave over an unreadable or missing Drive file does not split', async () => {
  vi.setSystemTime(1_000_000);
  for (const text of ['garbage', null]) {
    const remote = fakeRemote(text);
    const { sync, box } = make({ data: shared(900_000), remote });
    expect(await sync.leave()).toBe('kept');
    expect(box.splits).toEqual([]);
    expect(remote.writes).toBe(0);
  }
});

test('leave as the only device does not split and does not revoke', async () => {
  for (const data of [shared(null), shared(1)]) {
    // alone, or the other device an orphan (unchanged for more than 60 days)
    vi.setSystemTime(61 * 24 * 3600 * 1000 + 1);
    const remote = fakeRemote(exportCloud(data));
    const { sync, auth, box } = make({ data, remote });
    expect(await sync.leave()).toBe('kept');
    // the Drive's copy read (it may hold another device): nothing to write
    expect(remote.reads).toBe(1);
    expect(remote.writes).toBe(0);
    expect(box.splits).toEqual([]);
    expect(auth.connected).toBe(false);
    expect(auth.revokes).toBe(0);
    expect(sync.status).toBe('off');
  }
});

test('leave never revokes', async () => {
  vi.setSystemTime(1_000_000);
  const { sync, auth } = make({
    data: shared(900_000),
    remote: fakeRemote(exportCloud(shared(900_000))),
  });
  expect(await sync.leave()).toBe('split');
  expect(auth.revokes).toBe(0);
  expect(auth.connected).toBe(false);
});

test('a second leave while one runs returns the same promise', async () => {
  vi.setSystemTime(1_000_000);
  const remote = fakeRemote(exportCloud(shared(900_000)));
  const { sync, box } = make({ data: shared(900_000), remote });
  let open!: () => void;
  remote.writeGate = new Promise((r) => (open = r));
  const first = sync.leave();
  const second = sync.leave();
  expect(second).toBe(first);
  open();
  expect(await first).toBe('split');
  expect(remote.writes).toBe(1);
  expect(box.splits).toHaveLength(1);
});

test('leave decides on the merged save: another device only on the Drive splits', async () => {
  vi.setSystemTime(1_000_000);
  // this device's save predates the other device's first sync
  const remote = fakeRemote(exportCloud(shared(900_000)));
  const { sync, box } = make({ data: shared(null), remote });
  expect(await sync.leave()).toBe('split');
  expect(box.splits).toEqual([{ at: 1_000_000, writes: 1 }]);
  expect(remoteSave(remote).play!.gone).toEqual({ [DEV]: 1_000_000 });
});

test("leave whose write fails keeps the merged save: the other device's compartment in it", async () => {
  vi.setSystemTime(1_000_000);
  const remote = fakeRemote(exportCloud(shared(900_000)));
  const { sync, box } = make({ data: shared(null), remote });
  let fail!: () => void;
  remote.writeGate = new Promise((_, reject) => (fail = () => reject(new RemoteError('offline'))));
  const leaving = sync.leave();
  await vi.advanceTimersByTimeAsync(0);
  fail();
  expect(await leaving).toBe('kept');
  expect(box.splits).toEqual([]);
  // the stats wait for a reconnect: the save holds a device still sharing it
  expect(Object.keys(box.data.play!.devices).sort()).toEqual([DEV, OTHER].sort());
  expect(box.data.play!.gone).toEqual({});
});

test('a leave while the first sync is pending neither reads nor merges', async () => {
  vi.setSystemTime(1_000_000);
  // the Drive's save was reset after this device's progress: a plain merge would drop it
  const drive = { ...shared(900_000), resetAt: 950_000 };
  const remote = fakeRemote(exportCloud(drive));
  const auth = fakeAuth();
  auth.firstSyncPending = true;
  const data = { ...shared(null), levels: { a: level(5) } };
  const { sync, box } = make({ data, remote, auth });
  expect(await sync.leave()).toBe('kept');
  expect(remote.reads).toBe(0);
  expect(remote.writes).toBe(0);
  expect(box.sets).toBe(0);
  expect(box.data.levels).toEqual({ a: level(5) });
  expect(box.splits).toEqual([]);
  expect(auth.connected).toBe(false);
  expect(sync.status).toBe('off');
});

test('leave over a deletion mark leaves all', async () => {
  vi.setSystemTime(1_000_000);
  const remote = fakeRemote(deletionMark(5));
  const { sync, auth, box } = make({ data: shared(900_000), remote });
  expect(await sync.leave()).toBe('left');
  expect(remote.writes).toBe(0);
  expect(remote.text).toBe(deletionMark(5));
  expect(box.splits).toEqual([]);
  expect(box.leftAll).toEqual([{ reason: 'deleted', fromHere: false }]);
  expect(auth.connected).toBe(false);
  expect(auth.revokes).toBe(0);
  expect(sync.status).toBe('off');
});
