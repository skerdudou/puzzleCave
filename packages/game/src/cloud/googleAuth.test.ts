import { expect, test } from 'vitest';
import type { KV } from '../save';
import { GoogleAuth, NeedsClick, type Gis } from './googleAuth';

const WORKER = 'https://token.example';
const mem = (): KV & { data: Record<string, string> } => {
  const data: Record<string, string> = {};
  return { data, getItem: (k) => data[k] ?? null, setItem: (k, v) => void (data[k] = v) };
};

/** A fake GIS: the code client calls back with a code, the token client with a token. */
function fakeGis() {
  const seen: { hint?: string; prompt?: string; scope?: string }[] = [];
  const gis: Gis = {
    initCodeClient: (cfg) => ({
      requestCode: () => {
        seen.push({ scope: cfg.scope });
        cfg.callback({ code: 'c0de' });
      },
    }),
    initTokenClient: (cfg) => ({
      requestAccessToken: (o) => {
        seen.push({ hint: o?.hint, prompt: o?.prompt });
        cfg.callback({ access_token: 'tap', expires_in: 3599 });
      },
    }),
  };
  return { gis, seen };
}

/** A fake network: the Worker, userinfo and revoke. `refresh` answers the Worker's /refresh. */
function fakeNet(
  refresh: () => Response = () => Response.json({ access_token: 'at2', expires_in: 3599 }),
) {
  const calls: string[] = [];
  const fetchFn = async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = String(input);
    calls.push(url);
    if (url === `${WORKER}/exchange`) {
      expect(JSON.parse(String(init.body))).toEqual({ code: 'c0de' });
      return Response.json({ access_token: 'at1', expires_in: 3599, refresh_token: 'rt' });
    }
    if (url === `${WORKER}/refresh`) {
      expect(JSON.parse(String(init.body))).toEqual({ refresh_token: 'rt' });
      return refresh();
    }
    if (url.startsWith('https://www.googleapis.com/oauth2/v3/userinfo'))
      return Response.json({ email: 'me@example.com' });
    if (url.startsWith('https://oauth2.googleapis.com/revoke')) return new Response('');
    throw new Error(`unexpected ${url}`);
  };
  return { calls, fetchFn: fetchFn as typeof fetch };
}

function make(net = fakeNet(), storage = mem(), gis = fakeGis()) {
  const clock = { t: 1_000_000 };
  const auth = new GoogleAuth({
    clientId: 'cid',
    workerUrl: WORKER,
    storage,
    key: 'cloud',
    loadGis: async () => gis.gis,
    fetchFn: net.fetchFn,
    now: () => clock.t,
  });
  return { auth, clock, storage, net, gis };
}

test('connect stores the tokens and the email', async () => {
  const { auth, storage, gis } = make();
  expect(auth.connected).toBe(false);
  await auth.connect();
  expect(auth.connected).toBe(true);
  expect(auth.email).toBe('me@example.com');
  expect(gis.seen[0]!.scope).toBe('openid email https://www.googleapis.com/auth/drive.appdata');
  expect(JSON.parse(storage.data.cloud!)).toMatchObject({
    refreshToken: 'rt',
    email: 'me@example.com',
  });
  expect(await auth.token()).toBe('at1');
});

test('token reuses a token with more than 60 s left', async () => {
  const { auth, clock, net } = make();
  await auth.connect();
  clock.t += 3599_000 - 61_000;
  expect(await auth.token()).toBe('at1');
  expect(net.calls.filter((c) => c.endsWith('/refresh'))).toHaveLength(0);
});

test('token refreshes through the Worker near expiry, or when asked fresh', async () => {
  const { auth, clock, net } = make();
  await auth.connect();
  clock.t += 3599_000 - 59_000;
  expect(await auth.token()).toBe('at2');
  expect(await auth.token(true)).toBe('at2');
  expect(net.calls.filter((c) => c.endsWith('/refresh'))).toHaveLength(2);
});

test('invalid_grant disconnects and throws NeedsClick', async () => {
  const { auth } = make(fakeNet(() => Response.json({ error: 'invalid_grant' }, { status: 400 })));
  await auth.connect();
  await expect(auth.token(true)).rejects.toBeInstanceOf(NeedsClick);
  expect(auth.connected).toBe(false);
});

test('an unreachable Worker throws NeedsClick and keeps the connection', async () => {
  const { auth } = make(
    fakeNet(() => {
      throw new TypeError('Failed to fetch');
    }),
  );
  await auth.connect();
  await expect(auth.token(true)).rejects.toBeInstanceOf(NeedsClick);
  expect(auth.connected).toBe(true);
});

test('renewOnTap asks a token with the account as hint', async () => {
  const { auth, gis } = make();
  await auth.connect();
  await auth.renewOnTap();
  expect(gis.seen.at(-1)).toEqual({ hint: 'me@example.com', prompt: '' });
  expect(await auth.token()).toBe('tap');
});

test('disconnect revokes and forgets', async () => {
  const { auth, net, storage } = make();
  await auth.connect();
  await auth.disconnect();
  expect(auth.connected).toBe(false);
  expect(auth.email).toBeNull();
  expect(net.calls.some((c) => c.startsWith('https://oauth2.googleapis.com/revoke'))).toBe(true);
  expect(storage.data.cloud).toBe('');
  await expect(auth.token()).rejects.toBeInstanceOf(NeedsClick);
});

test('connected survives a new instance on the same storage', async () => {
  const first = make();
  await first.auth.connect();
  const second = make(fakeNet(), first.storage);
  expect(second.auth.connected).toBe(true);
  expect(second.auth.email).toBe('me@example.com');
});
