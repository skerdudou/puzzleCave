import { version as gameVersion } from '../../package.json';
import { getLang } from '../i18n';
import { PREVIEW } from '../preview';
import { browserStorage, type KV, type SaveData } from '../save';
import { isTouchDevice } from '../touch';
import { postForget, postTotals } from './api';
import { ensureStats, newStatsId, optIn, optOut, splitStats } from './identity';
import {
  countArcadeRun,
  countAttempt,
  countFirstWin,
  countLaunch,
  countPlay,
  hasOtherDevices,
  keepOnly,
  type ArcadeRunEnd,
  type DeviceForm,
} from './play';
import { STATS_KEYS, StatsTracker } from './tracker';

/**
 * What is counted goes at once when nothing was sent for this long, else once that time has passed,
 * everything counted meanwhile in one send. Measured from the last attempt, so that a Worker down or
 * busy is not asked more often.
 */
export const SEND_GAP_MS = 5 * 60 * 1000;
/**
 * The page hidden (or closed), what is left goes without waiting for SEND_GAP_MS: the player may
 * never come back. At most once in this time, for one who keeps going from tab to tab.
 */
export const HIDDEN_SEND_GAP_MS = 60 * 1000;

/** The part of `document` the statistics use (a fake one in the tests). */
export interface StatsDoc {
  readonly hidden: boolean;
  addEventListener(
    type: 'visibilitychange' | (typeof INPUT_EVENTS)[number],
    fn: () => void,
    options?: { capture: boolean; passive: boolean },
  ): void;
}

/** What tells that the player is there: the game time stops IDLE_MS after the last one. */
const INPUT_EVENTS = ['keydown', 'pointerdown', 'pointermove'] as const;

export interface StatsDeps {
  kv: KV | null;
  key: string;
  /** the save as it is now (the cloud sync may replace it) */
  data: () => SaveData;
  persist: () => void;
  now: () => number;
  version: string;
  doc: StatsDoc | null;
  /** where the save stands with the cloud (see CloudState). Default: 'off'. */
  cloud?: () => CloudState;
  /** the language the UI uses, sent with the settings. Default: i18n's getLang. */
  lang?: () => string;
  /** the build's platform, sent with the settings. Default: 'web'. */
  platform?: string;
  /** runs `fn` in `ms` (a timer). Default: setTimeout. */
  later?: (fn: () => void, ms: number) => void;
  /** what this device is, recorded at each launch. Default: none. */
  form?: () => DeviceForm | undefined;
}

/**
 * Where the save stands with the cloud save, for the sends: 'synced' (connected and in sync: it
 * sends), 'waiting' (connected but not in sync, or the cloud not set up yet: nothing is sent for
 * the shared id), 'off' (not connected: it sends unless the save still holds another device
 * sharing it, after a Disconnect that kept the shared id; that device's counts are sent once
 * reconnected and merged, or when it has become an orphan).
 */
export type CloudState = 'synced' | 'waiting' | 'off';

/**
 * The play statistics: counts into the save (this device's compartment, src/stats/play.ts) and
 * sends the save's totals to the records Worker. Nothing is counted or sent while the player opted
 * out (`stats.id === null`).
 */
export function makeStats(deps: StatsDeps) {
  const tracker = new StatsTracker(deps.kv, deps.key);
  const device = tracker.device;
  const cloud = deps.cloud ?? (() => 'off');
  const lang = deps.lang ?? getLang;
  const platform = deps.platform ?? 'web';
  const later = deps.later ?? ((fn, ms) => void setTimeout(fn, ms));
  /** whether the save's totals may be sent now (CloudState) */
  function maySend(): boolean {
    const state = cloud();
    if (state === 'off') return !hasOtherDevices(deps.data().play, device, deps.now());
    return state === 'synced';
  }
  /** when totals were last sent, acknowledged or not (this page), null before */
  let lastAttempt: number | null = null;
  /** a send was due while the cloud was not in sync: it goes once it is (synced) */
  let owed = false;
  /** a timer is set to send (sendSoon) */
  let planned = false;
  let sending = false;
  /** the send in flight (resolved when none): a forget waits for it */
  let inflight: Promise<void> = Promise.resolve();
  let forgetting = false;
  /** a level or an arcade run is on (GameScene, ArcadeScene): its time counts */
  let inGame = false;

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

  /** counted into the save since this module last saved it */
  let unsaved = false;

  /**
   * Counts into the save, without saving (the input path stays free of it): the next save carries
   * the count (a run's end, the hide); nothing while opted out.
   */
  function count(fn: (data: SaveData, now: number) => void): void {
    if (!enabled()) return;
    const data = deps.data();
    fn(data, deps.now());
    // a compartment made since the launch (an erase, an import, an opt-in) has no form yet
    const own = data.play?.devices[device];
    const form = own && !own.form ? deps.form?.() : undefined;
    if (own && form) own.form = form;
    unsaved = true;
  }

  /** Saves what was counted, if anything (on hide: the page may not come back). */
  function saveCounts(): void {
    if (!unsaved) return;
    unsaved = false;
    deps.persist();
  }

  /** A stretch of game time opens, when a game is on a visible page. */
  function openStretch(): void {
    if (inGame && !deps.doc?.hidden && enabled()) tracker.open(deps.now());
  }

  /** The game time of the open stretch so far, into this device's compartment. */
  function flushPlay(ms: number): void {
    if (ms > 0) count((d, now) => countPlay(d, device, ms, now));
  }

  /**
   * The save's id is no longer the one the Worker acknowledged (the cloud merge took the other
   * device's, an erase, an import or an opt-in drew a new one): the Worker forgets the old id's
   * rows, and the new id gets a full send. What this device counted is in the save: it goes on
   * under the new id.
   */
  function followId(): void {
    const id = currentId();
    const held = tracker.heldId;
    if (id === null || held === null || held === id) return;
    forgetHeld(null);
  }

  function send(opts: { keepalive?: boolean } = {}): Promise<void> {
    if (!enabled()) {
      // an opt-out this device did not make (the cloud merge brought it): the same as its own
      tracker.stopStretch();
      forgetHeld(null);
      return inflight;
    }
    followId();
    if (sending) return inflight;
    flushPlay(tracker.take(deps.now()));
    owed = !maySend();
    if (owed) return inflight;
    // a send goes only 'synced' (connected) or 'off' (not connected): the Drive connection
    const totals = tracker.next(deps.data(), deps.version, {
      lang: lang(),
      cloud: cloud() === 'synced',
      platform,
      form: deps.form?.(),
    });
    if (!totals) return inflight;
    sending = true;
    lastAttempt = deps.now();
    inflight = (async () => {
      try {
        const result = await postTotals(totals, opts);
        // acknowledged only while still the save's id (else it was forgotten meanwhile);
        // 'busy' and 'offline' send the totals again at the next send
        if (result === 'ok' && deps.data().stats?.id === totals.id) tracker.acknowledged(totals);
        else if (result === 'refused') tracker.refused(totals);
      } finally {
        sending = false;
      }
    })();
    return inflight;
  }

  /**
   * Forgets the acknowledged id and has the Worker delete the rows of `id` (the id just opted out
   * of), else of that acknowledged id, if any.
   */
  function forgetHeld(id: string | null): void {
    const held = tracker.abandon();
    const forget = id ?? held;
    if (forget === null) return;
    tracker.setForget(forget);
    void flushForget();
  }

  /**
   * Asks the Worker to delete the rows of the ids the player left, until it answers; after the
   * send in flight, which would otherwise write them again.
   */
  async function flushForget(): Promise<void> {
    if (forgetting) return;
    forgetting = true;
    try {
      await inflight;
      for (let id = tracker.forgetSlot; id !== null; id = tracker.forgetSlot) {
        if (!(await postForget(id))) return;
        // cleared only if no newer forget replaced the id meanwhile (else that one goes next)
        if (tracker.forgetSlot === id) tracker.setForget(null);
      }
    } finally {
      forgetting = false;
    }
  }

  /**
   * Something was counted: it goes once SEND_GAP_MS has passed since the last send (now, if it has;
   * by a timer even then: not on the input's path, and after the caller's other counts).
   */
  function sendSoon(): void {
    if (planned) return;
    planned = true;
    const wait = lastAttempt === null ? 0 : lastAttempt + SEND_GAP_MS - deps.now();
    later(
      () => {
        planned = false;
        // sent meanwhile (the page was hidden): what was counted since waits for its own turn
        if (lastAttempt !== null && deps.now() - lastAttempt < SEND_GAP_MS) sendSoon();
        else void send();
      },
      Math.max(0, wait),
    );
  }

  function onVisibility(): void {
    const now = deps.now();
    if (deps.doc?.hidden) {
      flushPlay(tracker.close(now));
      saveCounts();
      if (lastAttempt === null || now - lastAttempt >= HIDDEN_SEND_GAP_MS)
        void send({ keepalive: true });
      // else with the timer, should the page live on
      else sendSoon();
    } else openStretch();
  }

  return {
    /** This device's id: its compartment's key in the save's counters. */
    device,
    /** The page loaded (after the save): counts the launch, sends, follows the visibility. */
    start(): void {
      // the id the save holds now (drawn if none yet); a change since the last send is followed
      followId();
      void flushForget();
      count((d, now) => countLaunch(d, device, now, deps.form?.()));
      void send();
      deps.doc?.addEventListener('visibilitychange', onVisibility);
      for (const type of INPUT_EVENTS)
        deps.doc?.addEventListener(type, () => tracker.input(deps.now()), {
          capture: true,
          passive: true,
        });
    },
    /**
     * The cloud save is ready or in sync: a send skipped meanwhile goes now.
     * An id split off from a deleted Drive save stands for the whole save once that save is on a
     * Drive again: no longer split, it sends all the progress.
     */
    synced(): void {
      const { stats } = deps.data();
      if (stats?.split && cloud() === 'synced') {
        delete stats.split;
        deps.persist();
        void send();
      }
      if (lastAttempt === null || owed) void send();
    },
    /** A level or an arcade run begins (true) or is left (false): the time between counts. */
    game(on: boolean): void {
      const left = inGame && !on;
      inGame = on;
      if (on) return openStretch();
      flushPlay(tracker.close(deps.now()));
      if (left) sendSoon();
    },
    /** A run of `level` began (its first move). */
    attempt(level: string): void {
      count((d, now) => countAttempt(d, device, level, now));
      sendSoon();
    },
    /**
     * A run of `level` was won; `wasCompleted`: the level was completed before it. Not saved here:
     * the caller saves the run right after.
     */
    finished(level: string, wasCompleted: boolean): void {
      if (!wasCompleted) count((d) => countFirstWin(d, level));
      sendSoon();
    },
    /** An arcade run ended. Not saved here: the caller saves right after. */
    arcadeRun(run: ArcadeRunEnd): void {
      count((d, now) => countArcadeRun(d, device, run, now));
      sendSoon();
    },
    /**
     * The Options switch. Off: the id is dropped (saved), and the Worker is asked to delete its
     * rows (again at each start until it answers). On: a new id.
     */
    setEnabled(on: boolean): void {
      const data = deps.data();
      const now = deps.now();
      if (on) {
        if (enabled()) return;
        optIn(data, now);
        deps.persist();
        openStretch();
        return;
      }
      const old = optOut(data, now);
      deps.persist();
      tracker.stopStretch();
      forgetHeld(old);
    },
    /**
     * This device left the shared save (its gone mark, dated `goneAt`, is in the Drive's copy): a
     * temporary id of its own, and its own compartment only. The shared id is not forgotten on
     * the server (the other devices still send for it): only its acknowledgement is dropped. The
     * compartment is dated after the mark, so a reconnect brings it back.
     */
    split(goneAt: number): void {
      const data = deps.data();
      const now = deps.now();
      splitStats(data, now);
      data.play = keepOnly(data.play, device);
      const own = data.play?.devices[device];
      if (own) own.changed = Math.max(own.changed, now, goneAt + 1);
      unsaved = false;
      deps.persist();
      tracker.abandon();
    },
    /**
     * Every device left the shared save (the Drive save deleted; an access lost at
     * Google changes nothing here: the id is the save's again at the reconnection): a new id of this device's own, for good (`changed`: now, no Drive save to come back to), and its
     * own compartment only. The new id is split (only the levels played here) when the save was
     * shared with another device; a lone device keeps sending its whole progress. `forget`: the
     * old id's rows are deleted on the server (only on the device that deleted the Drive save:
     * the others only drop its acknowledgement). An opt-out stays one.
     */
    leaveAll(forget: boolean): void {
      const data = deps.data();
      const now = deps.now();
      const old = data.stats?.id ?? null;
      if (old !== null) {
        data.stats = { id: newStatsId(), since: now, changed: now };
        if (hasOtherDevices(data.play, device, now)) data.stats.split = true;
      }
      data.play = keepOnly(data.play, device);
      unsaved = false;
      deps.persist();
      if (old === null) return;
      if (forget) forgetHeld(old);
      else tracker.abandon();
    },
  };
}

let bound: ReturnType<typeof makeStats> | null = null;

const statsKey = (): string => (PREVIEW ? STATS_KEYS.preview : STATS_KEYS.release);

/**
 * Called once by the app, after the save is loaded (src/app.ts): counts the launch, sends the
 * totals, then follows the page's visibility. `persist` and `cloud` are injected: the unit
 * tests need no Phaser (the app's) nor cloud.
 */
export function startStats(
  data: () => SaveData,
  persist: () => void,
  cloud: () => CloudState,
): void {
  bound = makeStats({
    kv: browserStorage(),
    key: statsKey(),
    data,
    persist,
    now: () => Date.now(),
    version: gameVersion,
    doc: typeof document === 'undefined' ? null : document,
    cloud,
    // a portal build sets its own (DEVELOPMENT.md); GitHub Pages sets none
    platform: import.meta.env.VITE_PLATFORM || 'web',
    form: () => (isTouchDevice() ? 'touch' : 'desktop'),
  });
  bound.start();
}

/** This browser's device id (the key of its compartment in the save's counters). */
export function statsDevice(): string {
  return bound?.device ?? new StatsTracker(browserStorage(), statsKey()).device;
}

/** The cloud save is ready or in sync (src/app.ts): a send held back for it goes. */
export const statsSynced = (): void => bound?.synced();
/** A level (GameScene) or an arcade run (ArcadeScene) begins, or is left. */
export const statsGame = (on: boolean): void => bound?.game(on);
/** A run of `level` began: its first move (GameScene). */
export const statsAttempt = (level: string): void => bound?.attempt(level);
/** A run of `level` was won (GameScene.finish); `wasCompleted`: the level was before it. */
export const statsFinished = (level: string, wasCompleted: boolean): void =>
  bound?.finished(level, wasCompleted);
/** An arcade run ended (ArcadeScene.gameOver, once per run); the scene saves right after. */
export const statsArcadeRun = (run: ArcadeRunEnd): void => bound?.arcadeRun(run);
/** The Options switch (anonymous statistics on or off). */
export const setStatsEnabled = (on: boolean): void => bound?.setEnabled(on);
/**
 * A Drive disconnect split this device off the shared save (CloudSync.leave, after its gone mark
 * dated goneAt was written): a temporary id and only this device's compartment.
 */
export const splitStatsOff = (goneAt: number): void => bound?.split(goneAt);
/**
 * Every device left the shared save (the Drive save deleted): a new
 * id and only this device's compartment; `forget` (the device that deleted the Drive save): the old
 * id forgotten on the server.
 */
export const leaveStatsAll = (forget: boolean): void => bound?.leaveAll(forget);
