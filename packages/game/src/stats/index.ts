import { version as gameVersion } from '../../package.json';
import { PREVIEW } from '../preview';
import { browserStorage, type KV, type SaveData } from '../save';
import { postBatch, postForget } from './api';
import { ensureStats, optIn, optOut } from './identity';
import { STATS_KEYS, StatsTracker } from './tracker';

/**
 * When hidden, the page sends only if no batch was sent for this long (measured from the last
 * attempt, so that a Worker down or busy is not asked again at every hide).
 */
export const HIDDEN_SEND_GAP_MS = 15 * 60 * 1000;

/** The part of `document` the statistics use (a fake one in the tests). */
export interface StatsDoc {
  readonly hidden: boolean;
  addEventListener(type: 'visibilitychange', fn: () => void): void;
}

export interface StatsDeps {
  kv: KV | null;
  key: string;
  /** the save as it is now (the cloud sync may replace it) */
  data: () => SaveData;
  persist: () => void;
  now: () => number;
  version: string;
  doc: StatsDoc | null;
}

/**
 * The play statistics: counts into a StatsTracker and sends its batches to the records Worker.
 * Nothing is counted or sent while the player opted out (`stats.id === null`).
 */
export function makeStats(deps: StatsDeps) {
  const tracker = new StatsTracker(deps.kv, deps.key);
  /** when a batch was last sent, acknowledged or not (this page), null before */
  let lastAttempt: number | null = null;
  let sending = false;
  /** the send in flight (resolved when none): a forget waits for it */
  let inflight: Promise<void> = Promise.resolve();
  let forgetting = false;

  /**
   * The save's id, null when the player opted out. A save without the field (an imported file
   * or a cloud reset from before the statistics) has not drawn one yet: it is drawn now, never
   * taken for an opt-out.
   */
  function currentId(): string | null {
    const data = deps.data();
    if (data.stats === undefined) {
      ensureStats(data, deps.now());
      deps.persist();
    }
    return data.stats!.id;
  }
  const enabled = (): boolean => currentId() !== null;

  /**
   * The save's id is no longer the one this device sent for (the cloud merge took the other
   * device's, an erase, an import or an opt-in drew a new one): the Worker forgets the old id's
   * rows, as on an opt-out, and the new id gets a full send. What was counted under the old one is
   * dropped with it.
   */
  function followId(): void {
    const id = currentId();
    const held = tracker.heldId;
    if (id === null || held === null || held === id) return;
    forgetHeld(null);
    if (!deps.doc?.hidden) tracker.visible(deps.now());
  }

  function send(opts: { keepalive?: boolean } = {}): Promise<void> {
    if (!enabled()) {
      // an opt-out this device did not make (the cloud merge brought it): the same as its own
      forgetHeld(null);
      return inflight;
    }
    followId();
    if (sending) return inflight;
    const batch = tracker.next(deps.data(), deps.version, deps.now());
    if (!batch) return inflight;
    sending = true;
    lastAttempt = deps.now();
    inflight = (async () => {
      try {
        const result = await postBatch(batch, opts);
        // 'busy' and 'offline' keep the batch: it goes again at the next send
        if (result === 'ok') tracker.acknowledged(batch.seq, batch.id);
        else if (result === 'refused') tracker.refused(batch.seq);
      } finally {
        sending = false;
      }
    })();
    return inflight;
  }

  /**
   * Drops what was counted and has the Worker delete the rows of `id` (the id just opted out of),
   * else of the id this device last sent for, if any.
   */
  function forgetHeld(id: string | null): void {
    const held = tracker.abandon();
    const forget = id ?? held;
    if (forget === null) return;
    tracker.setForget(forget);
    void flushForget();
  }

  /**
   * Asks the Worker to delete the rows of the ids the player opted out of, until it answers;
   * after the send in flight, which would otherwise write them again.
   */
  async function flushForget(): Promise<void> {
    if (forgetting) return;
    forgetting = true;
    try {
      await inflight;
      for (let id = tracker.forgetSlot; id !== null; id = tracker.forgetSlot) {
        if (!(await postForget(id))) return;
        // cleared only if no newer opt-out replaced the id meanwhile (else that one goes next)
        if (tracker.forgetSlot === id) tracker.setForget(null);
      }
    } finally {
      forgetting = false;
    }
  }

  function onVisibility(): void {
    const now = deps.now();
    if (deps.doc?.hidden) {
      tracker.hidden(now);
      if (lastAttempt === null || now - lastAttempt >= HIDDEN_SEND_GAP_MS)
        void send({ keepalive: true });
    } else if (enabled()) tracker.visible(now);
  }

  return {
    /** The page loaded (after the save): counts the launch, sends, follows the visibility. */
    start(): void {
      // the id the save holds now (drawn if none yet); a change since the last send is followed
      // before this launch is counted under the new id
      followId();
      void flushForget();
      if (enabled()) {
        tracker.launch();
        if (!deps.doc?.hidden) tracker.visible(deps.now());
      }
      void send();
      deps.doc?.addEventListener('visibilitychange', onVisibility);
    },
    attempt(level: string): void {
      if (enabled()) tracker.attempt(level);
    },
    finished(level: string, wasCompleted: boolean, changed: boolean): void {
      if (enabled()) tracker.finished(level, wasCompleted, changed);
    },
    /**
     * The Options switch. Off: the id is dropped (saved), what was counted with it too, and the
     * Worker is asked to delete its rows (again at each start until it answers). On: a new id.
     */
    setEnabled(on: boolean): void {
      const data = deps.data();
      const now = deps.now();
      if (on) {
        if (enabled()) return;
        optIn(data, now);
        deps.persist();
        if (!deps.doc?.hidden) tracker.visible(now);
        return;
      }
      const old = optOut(data, now);
      deps.persist();
      forgetHeld(old);
    },
    /** The player left the level: its run is over. */
    left(): void {
      tracker.endRun();
    },
  };
}

let bound: ReturnType<typeof makeStats> | null = null;

/**
 * Called once by the app, after the save is loaded (src/app.ts): counts the launch, sends what
 * is kept, then follows the page's visibility. `persist` is injected: the unit tests need no
 * Phaser (the app's).
 */
export function startStats(data: () => SaveData, persist: () => void): void {
  bound = makeStats({
    kv: browserStorage(),
    key: PREVIEW ? STATS_KEYS.preview : STATS_KEYS.release,
    data,
    persist,
    now: () => Date.now(),
    version: gameVersion,
    doc: typeof document === 'undefined' ? null : document,
  });
  bound.start();
}

/** A run of `level` began: its first move (GameScene). */
export const statsAttempt = (level: string): void => bound?.attempt(level);
/** A run of `level` was won (GameScene.finish). */
export const statsFinished = (level: string, wasCompleted: boolean, changed: boolean): void =>
  bound?.finished(level, wasCompleted, changed);
/** The player left a level (GameScene's shutdown): its run is over. */
export const statsLeft = (): void => bound?.left();
/** The Options switch (anonymous statistics on or off). */
export const setStatsEnabled = (on: boolean): void => bound?.setEnabled(on);
