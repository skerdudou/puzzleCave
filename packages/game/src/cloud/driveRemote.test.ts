import { expect, test } from 'vitest';
import { DriveRemote } from './driveRemote';
import { RemoteError } from './remote';

/**
 * A fake Drive API: files in appDataFolder by id; answers the calls DriveRemote makes. `unauthorised`
 * answers 401 to that many calls first; `down` makes fetch reject.
 */
function fakeDrive() {
  const files = new Map<string, { name: string; text: string }>();
  const log: string[] = [];
  const state = {
    unauthorised: 0,
    forbidden: false,
    down: false,
    nextId: 1,
    tokens: [] as string[],
    signals: [] as unknown[],
  };
  const fetchFn = async (input: string | URL | Request, init: RequestInit = {}) => {
    if (state.down) throw new TypeError('Failed to fetch');
    const url = new URL(String(input));
    const method = init.method ?? 'GET';
    state.tokens.push(String(new Headers(init.headers).get('Authorization')));
    state.signals.push(init.signal);
    if (state.forbidden) return new Response('{}', { status: 403 });
    log.push(`${method} ${url.pathname}`);
    if (state.unauthorised > 0) {
      state.unauthorised--;
      return new Response('{}', { status: 401 });
    }
    if (url.pathname === '/drive/v3/files' && method === 'GET') {
      expect(url.searchParams.get('spaces')).toBe('appDataFolder');
      const name = /name='([^']*)'/.exec(url.searchParams.get('q') ?? '')![1];
      const found = [...files].filter(([, f]) => f.name === name).map(([id]) => ({ id }));
      return Response.json({ files: found });
    }
    if (url.pathname === '/upload/drive/v3/files' && method === 'POST') {
      const form = init.body as FormData;
      const meta = JSON.parse(await (form.get('metadata') as Blob).text());
      expect(meta.parents).toEqual(['appDataFolder']);
      const id = `f${state.nextId++}`;
      files.set(id, { name: meta.name, text: await (form.get('file') as Blob).text() });
      return Response.json({ id });
    }
    const id = url.pathname.split('/').pop()!;
    const f = files.get(id);
    if (!f) return new Response('{}', { status: 404 });
    if (method === 'PATCH') f.text = String(init.body);
    else if (method === 'DELETE') files.delete(id);
    else if (url.searchParams.get('alt') === 'media') return new Response(f.text);
    return Response.json({ id });
  };
  return { files, log, state, fetchFn: fetchFn as typeof fetch };
}

const tokens = () => {
  const asked: boolean[] = [];
  const token = async (fresh = false) => {
    asked.push(fresh);
    return fresh ? 'fresh' : 'old';
  };
  return { asked, token };
};

test('read returns null when there is no file', async () => {
  const d = fakeDrive();
  expect(await new DriveRemote('save.json', tokens().token, d.fetchFn).read()).toBeNull();
});

test('write creates the file in appDataFolder then updates it', async () => {
  const d = fakeDrive();
  const r = new DriveRemote('save.json', tokens().token, d.fetchFn);
  await r.write('one');
  await r.write('two');
  expect([...d.files.values()]).toEqual([{ name: 'save.json', text: 'two' }]);
  expect(d.log.filter((l) => l.startsWith('POST'))).toHaveLength(1);
  expect(d.log.at(-1)).toBe('PATCH /upload/drive/v3/files/f1');
  expect(await r.read()).toBe('two');
  // another instance finds the same file
  expect(await new DriveRemote('save.json', tokens().token, d.fetchFn).read()).toBe('two');
  expect(await new DriveRemote('other.json', tokens().token, d.fetchFn).read()).toBeNull();
});

test('a 401 retries once with a fresh token', async () => {
  const d = fakeDrive();
  const t = tokens();
  d.state.unauthorised = 1;
  expect(await new DriveRemote('save.json', t.token, d.fetchFn).read()).toBeNull();
  expect(t.asked).toEqual([false, true]);
  expect(d.state.tokens).toEqual(['Bearer old', 'Bearer fresh']);
});

test('a second 401 throws RemoteError auth', async () => {
  const d = fakeDrive();
  d.state.unauthorised = 2;
  const err = await new DriveRemote('save.json', tokens().token, d.fetchFn).read().catch((e) => e);
  expect(err).toBeInstanceOf(RemoteError);
  expect(err.kind).toBe('auth');
});

test('a network failure throws RemoteError offline', async () => {
  const d = fakeDrive();
  d.state.down = true;
  const err = await new DriveRemote('save.json', tokens().token, d.fetchFn)
    .write('x')
    .catch((e) => e);
  expect(err).toBeInstanceOf(RemoteError);
  expect(err.kind).toBe('offline');
});

test('remove deletes the file', async () => {
  const d = fakeDrive();
  const r = new DriveRemote('save.json', tokens().token, d.fetchFn);
  await r.remove();
  await r.write('x');
  await r.remove();
  expect(d.files.size).toBe(0);
  expect(await r.read()).toBeNull();
});

test('a file deleted elsewhere is created again', async () => {
  const d = fakeDrive();
  const r = new DriveRemote('save.json', tokens().token, d.fetchFn);
  await r.write('x');
  d.files.clear();
  await r.write('y');
  expect([...d.files.values()]).toEqual([{ name: 'save.json', text: 'y' }]);
});

test('a file created elsewhere after a lookup found none is found (no duplicate)', async () => {
  const d = fakeDrive();
  const a = new DriveRemote('save.json', tokens().token, d.fetchFn);
  expect(await a.read()).toBeNull();
  await new DriveRemote('save.json', tokens().token, d.fetchFn).write('from b');
  expect(await a.read()).toBe('from b');
  await a.write('from a');
  expect([...d.files.values()]).toEqual([{ name: 'save.json', text: 'from a' }]);
  // removed, then written again by another device: found again
  await a.remove();
  await new DriveRemote('save.json', tokens().token, d.fetchFn).write('again');
  expect(await a.read()).toBe('again');
});

test('every call carries a timeout signal', async () => {
  const d = fakeDrive();
  const r = new DriveRemote('save.json', tokens().token, d.fetchFn);
  await r.write('x');
  await r.read();
  expect(d.state.signals.length).toBeGreaterThan(0);
  for (const s of d.state.signals) expect(s).toBeInstanceOf(AbortSignal);
});

test('a 403 (Drive access not granted) throws RemoteError auth', async () => {
  const d = fakeDrive();
  d.state.forbidden = true;
  const err = await new DriveRemote('save.json', tokens().token, d.fetchFn).read().catch((e) => e);
  expect(err).toBeInstanceOf(RemoteError);
  expect(err.kind).toBe('auth');
});
