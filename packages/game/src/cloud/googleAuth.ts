import type { KV } from '../save';
import type { TokenSource } from './remote';

/** What the game asks the player's Google account (the email: the account shown, the hint). */
export const SCOPES = 'openid email https://www.googleapis.com/auth/drive.appdata';
const USERINFO = 'https://www.googleapis.com/oauth2/v3/userinfo';
const REVOKE = 'https://oauth2.googleapis.com/revoke';
const GIS_SRC = 'https://accounts.google.com/gsi/client';
/** an access token with less than this left is renewed first */
const MARGIN_MS = 60_000;

/** Nothing silent works: the player must tap (reconnect) before the sync goes on. */
export class NeedsClick extends Error {
  constructor(message = 'needs a click') {
    super(message);
    this.name = 'NeedsClick';
  }
}

/** The part of Google Identity Services (`google.accounts.oauth2`) the game uses. */
export interface Gis {
  initCodeClient(cfg: {
    client_id: string;
    scope: string;
    ux_mode: 'popup';
    callback(r: { code?: string; error?: string }): void;
    error_callback?(e: { type: string }): void;
  }): { requestCode(): void };
  initTokenClient(cfg: {
    client_id: string;
    scope: string;
    callback(r: { access_token?: string; expires_in?: number; error?: string }): void;
    error_callback?(e: { type: string }): void;
  }): { requestAccessToken(o?: { prompt?: string; hint?: string }): void };
}

/** Loads the GIS script once (on the first connection or renewal), resolves with its oauth2. */
let gisPromise: Promise<Gis> | undefined;
export function loadGisScript(): Promise<Gis> {
  type WithGoogle = { google?: { accounts: { oauth2: Gis } } };
  gisPromise ??= new Promise<Gis>((resolve, reject) => {
    const s = document.createElement('script');
    s.src = GIS_SRC;
    s.async = true;
    s.onload = () => {
      const g = (globalThis as WithGoogle).google;
      if (g) resolve(g.accounts.oauth2);
      else reject(new Error('gis'));
    };
    s.onerror = () => {
      gisPromise = undefined;
      reject(new Error('gis'));
    };
    document.head.appendChild(s);
  });
  return gisPromise;
}

interface Stored {
  refreshToken: string;
  accessToken?: string;
  /** when the access token expires (ms since 1970) */
  expiresAt?: number;
  email: string | null;
}

export interface GoogleAuthConfig {
  clientId: string;
  /** the token Worker's URL (packages/token-worker), no trailing slash */
  workerUrl: string;
  storage: KV | null;
  /** where this device keeps the connection (SaveKeys.cloud) */
  key: string;
  loadGis?: () => Promise<Gis>;
  fetchFn?: typeof fetch;
  now?: () => number;
}

/**
 * The player's Google connection (docs/superpowers/specs/2026-12-05-drive-cloud-save-design.md ›
 * Token renewal): connects once through GIS's code model and the token Worker, which hands back a
 * refresh token kept on this device; renews the access token through the Worker, without a popup;
 * falls back to GIS's token model on a tap when the Worker cannot.
 */
export class GoogleAuth {
  private stored: Stored | null;
  private readonly loadGis: () => Promise<Gis>;
  private readonly fetchFn: typeof fetch;
  private readonly now: () => number;

  constructor(private readonly cfg: GoogleAuthConfig) {
    this.loadGis = cfg.loadGis ?? loadGisScript;
    this.fetchFn = cfg.fetchFn ?? ((...a) => fetch(...a));
    this.now = cfg.now ?? Date.now;
    this.stored = this.read();
  }

  get connected(): boolean {
    return this.stored !== null;
  }
  get email(): string | null {
    return this.stored?.email ?? null;
  }

  private read(): Stored | null {
    try {
      const raw = this.cfg.storage?.getItem(this.cfg.key);
      if (!raw) return null;
      const s = JSON.parse(raw) as Partial<Stored>;
      return typeof s.refreshToken === 'string'
        ? {
            refreshToken: s.refreshToken,
            accessToken: typeof s.accessToken === 'string' ? s.accessToken : undefined,
            expiresAt: typeof s.expiresAt === 'number' ? s.expiresAt : undefined,
            email: typeof s.email === 'string' ? s.email : null,
          }
        : null;
    } catch {
      return null;
    }
  }

  private write(s: Stored | null): void {
    this.stored = s;
    try {
      this.cfg.storage?.setItem(this.cfg.key, s ? JSON.stringify(s) : '');
    } catch {
      // storage refused: the connection lasts for this visit
    }
  }

  private async worker(path: string, body: unknown): Promise<Record<string, unknown>> {
    const res = await this.fetchFn(`${this.cfg.workerUrl}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const j = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) throw Object.assign(new Error(String(j.error ?? res.status)), { code: j.error });
    return j;
  }

  /** The Google consent popup, then the Worker's exchange; must be called from a tap. */
  async connect(): Promise<void> {
    const gis = await this.loadGis();
    const code = await new Promise<string>((resolve, reject) => {
      gis
        .initCodeClient({
          client_id: this.cfg.clientId,
          scope: SCOPES,
          ux_mode: 'popup',
          callback: (r) => (r.code ? resolve(r.code) : reject(new Error(r.error ?? 'no code'))),
          error_callback: (e) => reject(new Error(e.type)),
        })
        .requestCode();
    });
    const t = await this.worker('/exchange', { code });
    if (typeof t.refresh_token !== 'string' || typeof t.access_token !== 'string')
      throw new Error('no refresh token');
    const accessToken = t.access_token;
    const email = await this.userEmail(accessToken);
    this.write({
      refreshToken: t.refresh_token,
      accessToken,
      expiresAt: this.now() + Number(t.expires_in ?? 0) * 1000,
      email,
    });
  }

  private async userEmail(accessToken: string): Promise<string | null> {
    try {
      const res = await this.fetchFn(USERINFO, {
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      const j = (await res.json()) as { email?: unknown };
      return typeof j.email === 'string' ? j.email : null;
    } catch {
      return null;
    }
  }

  /** An access token: the kept one while it has time left, else a new one from the Worker. */
  token: TokenSource = async (fresh = false) => {
    const s = this.stored;
    if (!s) throw new NeedsClick('not connected');
    if (!fresh && s.accessToken && (s.expiresAt ?? 0) - this.now() > MARGIN_MS)
      return s.accessToken;
    let t: Record<string, unknown>;
    try {
      t = await this.worker('/refresh', { refresh_token: s.refreshToken });
    } catch (e) {
      // revoked or expired at Google: this device is disconnected
      if ((e as { code?: unknown }).code === 'invalid_grant') this.write(null);
      throw new NeedsClick(String((e as Error).message));
    }
    if (typeof t.access_token !== 'string') throw new NeedsClick('no token');
    this.write({
      ...s,
      accessToken: t.access_token,
      expiresAt: this.now() + Number(t.expires_in ?? 0) * 1000,
    });
    return t.access_token;
  };

  /**
   * The fallback when the Worker cannot renew: GIS's token model, the account as the hint (the
   * popup closes by itself); must be called from a tap.
   */
  async renewOnTap(): Promise<void> {
    const s = this.stored;
    if (!s) throw new NeedsClick('not connected');
    const gis = await this.loadGis();
    const t = await new Promise<{ access_token: string; expires_in: number }>((resolve, reject) => {
      gis
        .initTokenClient({
          client_id: this.cfg.clientId,
          scope: SCOPES,
          callback: (r) =>
            r.access_token
              ? resolve({ access_token: r.access_token, expires_in: r.expires_in ?? 0 })
              : reject(new NeedsClick(r.error ?? 'no token')),
          error_callback: (e) => reject(new NeedsClick(e.type)),
        })
        .requestAccessToken({ prompt: '', hint: s.email ?? undefined });
    });
    this.write({ ...s, accessToken: t.access_token, expiresAt: this.now() + t.expires_in * 1000 });
  }

  /** Revokes the refresh token at Google (best effort) and forgets the connection. */
  async disconnect(): Promise<void> {
    const s = this.stored;
    this.write(null);
    if (!s) return;
    try {
      await this.fetchFn(`${REVOKE}?token=${encodeURIComponent(s.refreshToken)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      });
    } catch {
      // offline: the token stays valid at Google until the player revokes it there
    }
  }
}
