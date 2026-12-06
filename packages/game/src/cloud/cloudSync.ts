import {
  exportCloud,
  importSave,
  NO_LEVELS,
  type KV,
  type SaveContext,
  type SaveData,
} from '../save';
import { NeedsClick } from './googleAuth';
import { mergeSaves, sameCloudContent, type ReplayConflict, type SyncMode } from './merge';
import { RemoteError, type RemoteSave } from './remote';

/**
 * Where the cloud save stands: off (not connected), syncing, synced, offline (waiting for the
 * network), needsClick (the access could not be renewed silently: a tap reconnects), updateNeeded
 * (the Drive's file comes from a newer version of the game: never written over).
 */
export type CloudStatus = 'off' | 'syncing' | 'synced' | 'offline' | 'needsClick' | 'updateNeeded';

/** The player's connection, as the sync needs it (GoogleAuth). */
export interface CloudAuth {
  readonly connected: boolean;
  readonly email: string | null;
  connect(): Promise<void>;
  disconnect(): Promise<void>;
  renewOnTap(): Promise<void>;
  /** connected, the first sync not done yet (kept across reloads) */
  readonly firstSyncPending: boolean;
  markFirstSynced(): void;
  /** not connected because Google refused the access (not by the player's choice) */
  readonly accessLost: boolean;
}

export interface CloudSyncDeps {
  auth: CloudAuth;
  remote: RemoteSave;
  getData(): SaveData;
  /** replaces the game's save with a merged one and writes it locally (not to the cloud) */
  setData(d: SaveData): void;
  storage: KV | null;
  /** where an unreadable Drive file is copied before it is replaced */
  corruptKey: string;
  /** a first connection's replay conflicts shown to the player: true to go on */
  confirmConflicts(c: ReplayConflict[]): Promise<boolean>;
  ctx?: SaveContext;
  debounceMs?: number;
  /** how the sync hears of the network coming back and of the page hidden or shown */
  listen?(online: () => void, visibility: (hidden: boolean) => void): void;
}

function browserListen(online: () => void, visibility: (hidden: boolean) => void): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  window.addEventListener('online', online);
  document.addEventListener('visibilitychange', () => visibility(document.hidden));
}

/**
 * The cloud save (docs/superpowers/specs/2026-12-05-drive-cloud-save-design.md): the local save
 * stays the reference, the remote one mirrors it. A sync reads the remote file, merges it with the
 * local save, keeps the merge locally and writes it back when the remote one differs. It runs at
 * launch, a few seconds after each change, when the network comes back and when the page is hidden
 * or shown again. Nothing it does throws into the game: failures only change the status.
 */
export class CloudSync {
  status: CloudStatus;
  lastSyncAt: number | null = null;
  private readonly listeners = new Set<() => void>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private running: Promise<void> | null = null;
  private again = false;
  private pending = false;
  private listening = false;
  /** the Drive's copy is being deleted: no sync may write it back meanwhile */
  private closing = false;

  constructor(private readonly deps: CloudSyncDeps) {
    this.status = deps.auth.connected ? 'syncing' : this.offStatus();
  }

  get email(): string | null {
    return this.deps.auth.email;
  }
  get connected(): boolean {
    return this.deps.auth.connected;
  }

  /** The status while not connected: reconnection needed when Google refused the access. */
  private offStatus(): CloudStatus {
    return this.deps.auth.accessLost ? 'needsClick' : 'off';
  }

  onChange(cb: () => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  private set(status: CloudStatus): void {
    this.status = status;
    for (const cb of this.listeners) cb();
  }

  private listen(): void {
    if (this.listening) return;
    this.listening = true;
    (this.deps.listen ?? browserListen)(
      () => void this.syncNow(),
      (hidden) => {
        if (!hidden || this.pending) void this.syncNow();
      },
    );
  }

  /** At launch: a sync when this device is connected. */
  async start(): Promise<void> {
    this.listen();
    if (this.deps.auth.connected) await this.syncNow();
  }

  /** Connects (Google's popup: from a tap) and runs a first connection's sync. */
  async connect(): Promise<void> {
    this.listen();
    try {
      await this.deps.auth.connect();
    } catch (e) {
      this.set(this.deps.auth.connected ? this.status : this.offStatus());
      throw e;
    }
    await this.locked(() => this.once('first'));
  }

  /** The save changed: a sync in a few seconds (one for many changes), or right after the one running. */
  changed(): void {
    if (!this.deps.auth.connected || this.closing) return;
    this.pending = true;
    if (this.running) {
      this.again = true;
      return;
    }
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.syncNow(), this.deps.debounceMs ?? 3000);
  }

  /** A sync now (after the one running, if any). */
  syncNow(): Promise<void> {
    clearTimeout(this.timer);
    if (this.closing) return Promise.resolve();
    if (!this.deps.auth.connected) {
      this.set(this.offStatus());
      return Promise.resolve();
    }
    return this.locked(() => this.once('sync'));
  }

  /** Runs `job` alone; a change meanwhile runs one more sync after it. */
  private locked(job: () => Promise<void>): Promise<void> {
    if (this.running) {
      this.again = true;
      return this.running;
    }
    this.running = (async () => {
      try {
        await job();
        while (this.again && this.deps.auth.connected && !this.closing) {
          this.again = false;
          await this.once('sync');
        }
      } finally {
        this.again = false;
        this.running = null;
      }
    })();
    return this.running;
  }

  private async once(asked: SyncMode): Promise<void> {
    if (!this.deps.auth.connected) return this.set(this.offStatus());
    // a first connection's sync until one succeeds (an interrupted one is not a plain sync: the
    // Drive's reset would then replace this device's progress unmerged)
    const mode: SyncMode = this.deps.auth.firstSyncPending ? 'first' : asked;
    this.pending = false;
    this.set('syncing');
    try {
      const text = await this.deps.remote.read();
      if (text === null) {
        await this.deps.remote.write(exportCloud(this.deps.getData()));
        return this.done();
      }
      let remote: SaveData;
      try {
        remote = importSave(text, this.deps.ctx ?? NO_LEVELS);
      } catch (e) {
        if ((e as Error).message === 'version') return this.set('updateNeeded');
        // unreadable: kept aside, then replaced by this device's save
        try {
          this.deps.storage?.setItem(this.deps.corruptKey, text);
        } catch {
          /* no copy */
        }
        await this.deps.remote.write(exportCloud(this.deps.getData()));
        return this.done();
      }
      let { merged, conflicts } = mergeSaves(this.deps.getData(), remote, mode);
      if (conflicts.length > 0) {
        if (!(await this.deps.confirmConflicts(conflicts))) {
          await this.deps.auth.disconnect();
          return this.set('off');
        }
        // the player may have played meanwhile
        merged = mergeSaves(this.deps.getData(), remote, mode).merged;
      }
      if (!sameCloudContent(merged, this.deps.getData())) this.deps.setData(merged);
      if (!sameCloudContent(merged, remote)) await this.deps.remote.write(exportCloud(merged));
      this.done();
    } catch (e) {
      this.fail(e);
    }
  }

  private done(): void {
    this.deps.auth.markFirstSynced();
    this.lastSyncAt = Date.now();
    this.set('synced');
  }

  private fail(e: unknown): void {
    if (e instanceof NeedsClick || (e instanceof RemoteError && e.kind === 'auth'))
      this.set(this.deps.auth.connected ? 'needsClick' : this.offStatus());
    else this.set('offline');
  }

  /**
   * From a tap: renews the access without the Worker (Google's popup), then syncs; when Google
   * refused the access (no connection left), connects again from the start.
   */
  async reconnect(): Promise<void> {
    if (!this.deps.auth.connected) {
      await this.connect().catch(() => this.set(this.offStatus()));
      return;
    }
    try {
      await this.deps.auth.renewOnTap();
    } catch (e) {
      this.fail(e);
      return;
    }
    await this.syncNow();
  }

  async disconnect(): Promise<void> {
    clearTimeout(this.timer);
    this.pending = false;
    await this.running;
    await this.deps.auth.disconnect();
    this.set('off');
  }

  /**
   * Options › Delete my Drive save: the remote file removed, then disconnected. No sync may run
   * meanwhile (a pending change would write the file back).
   */
  async deleteRemote(): Promise<void> {
    clearTimeout(this.timer);
    this.pending = false;
    this.closing = true;
    try {
      await this.running;
      await this.deps.remote.remove();
      await this.disconnect();
    } catch (e) {
      this.fail(e);
    } finally {
      this.closing = false;
    }
  }

  /**
   * After an Erase or an Import the player confirmed while connected: the save, dated as reset now,
   * replaces the remote one as it is (the other devices then take it instead of merging).
   */
  async pushReset(): Promise<void> {
    clearTimeout(this.timer);
    this.pending = false;
    const d = { ...this.deps.getData(), resetAt: Date.now() };
    this.deps.setData(d);
    await this.running;
    await this.locked(async () => {
      this.set('syncing');
      try {
        await this.deps.remote.write(exportCloud(this.deps.getData()));
        this.done();
      } catch (e) {
        this.fail(e);
      }
    });
  }
}
