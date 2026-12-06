import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { defaultSave, encodeSave, exportCloud, importSave, type KV, type SaveData } from '../save';
import { CloudSync, type CloudAuth } from './cloudSync';
import { NeedsClick } from './googleAuth';
import type { ReplayConflict } from './merge';
import { RemoteError, type RemoteSave } from './remote';

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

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
      r.writes++;
      r.text = t;
    },
    removeGate: null as Promise<void> | null,
    async remove() {
      if (r.removeGate) await r.removeGate;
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
  const box = { data: opts.data ?? defaultSave(), sets: 0, asked: [] as ReplayConflict[][] };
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
  const { sync, remote } = make({ auth, remote: fakeRemote(exportCloud(defaultSave())) });
  expect(sync.status).toBe('needsClick');
  expect(sync.connected).toBe(false);
  await sync.syncNow();
  expect(sync.status).toBe('needsClick');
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

test('disconnect and deleteRemote', async () => {
  const { sync, remote, auth } = make({ remote: fakeRemote(exportCloud(defaultSave())) });
  await sync.deleteRemote();
  expect(remote.text).toBeNull();
  expect(auth.connected).toBe(false);
  expect(sync.status).toBe('off');
  sync.changed();
  await vi.advanceTimersByTimeAsync(5000);
  expect(remote.writes).toBe(0);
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
  // the DELETE request takes a while: the change's timer comes due meanwhile
  let done!: () => void;
  remote.removeGate = new Promise((r) => (done = r));
  const deleting = sync.deleteRemote();
  await vi.advanceTimersByTimeAsync(5000);
  done();
  await deleting;
  await vi.advanceTimersByTimeAsync(5000);
  expect(remote.text).toBeNull();
  expect(remote.writes).toBe(0);
});
