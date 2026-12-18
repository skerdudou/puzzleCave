// global state: save, language, author mode
import { KONAMI, arcadeBestEarned, grant, newlyEarned } from './achievements';
import { setDebug } from './debug';
import { detectLang, setLang, t } from './i18n';
import { showNotice, showToast } from './notice';
import { achievements, saveContext } from './levels';
import { PREVIEW, SAVE_KEYS, previewDevMode } from './preview';
import { bindRankingSave } from './records/identity';
import { refreshLiveRecords } from './records/liveRecords';
import { flushArcadePending } from './records/arcadePending';
import { flushPending } from './records/pending';
import { followRankingId } from './records/rankingSync';
import { bindSent } from './records/sent';
import { SaveStore, browserStorage, defaultSave, type SaveData } from './save';
import { cloud, cloudConfig, initCloud } from './cloud';
import { confirmCloudConflicts } from './cloudPages';
import { playSfx } from './sfx';
import { leaveStatsAll, splitStatsOff, startStats, statsDevice, statsSynced } from './stats';

export const app = {
  store: new SaveStore(browserStorage(), saveContext, SAVE_KEYS),
  data: defaultSave() as SaveData,
  author: false,
  /**
   * Master mode open on every level, gold or not: author mode, but not in the e2e tests (run as
   * the release, VITE_E2E=1: they check that it is locked before gold).
   */
  masterOpen: false,
  /**
   * The level last picked on the selection screen (or played): the screen comes back to it from
   * the menu. Not saved: a new visit starts where the progress is.
   */
  lastLevelId: undefined as string | undefined,
  init(): void {
    this.data = this.store.load();
    bindSent(
      () => this.data,
      () => void this.persist(),
    );
    bindRankingSave(() => this.data);
    // the development server; the preview of main by ?dev (remembered, ?dev=0 to leave it); the
    // release never opens author mode (no switch, PREVIEW is the constant false there)
    this.author =
      import.meta.env.DEV || (PREVIEW && previewDevMode(location.search, browserStorage()));
    this.masterOpen = this.author && import.meta.env.VITE_E2E !== '1';
    setLang(this.data.settings.lang ?? detectLang(navigator.languages ?? []));
    // a save from before the achievements (or of an older game version): what its records
    // already earn, without a toast for each
    this.checkRecords(true);
    // the live records, in the background: the game never waits for them (nor reports a failure)
    void refreshLiveRecords().then(() => {
      void flushArcadePending();
      return flushPending();
    });
    // the calls on the player's ranking identity still to make, with what the save's ranking id
    // became since the last launch (an id taken from another device: its entries adopted);
    // following the id flushes the queue (flushRankingSync)
    followRankingId(this.data);
    // the anonymous play statistics (src/stats): counted from here, sent in the background. Started
    // before the cloud, so that on hide they count the play time before the cloud's own listener
    // looks for a change; nothing is sent before the cloud is set up, a device connected to it
    // sends only once its save is in sync, and one not connected only if no other device still
    // shares its save (CloudState)
    let cloudReady = false;
    startStats(
      () => this.data,
      () => void this.persist(),
      () =>
        !cloudReady
          ? 'waiting'
          : !cloud || !cloud.connected
            ? 'off'
            : cloud.status === 'synced'
              ? 'synced'
              : 'waiting',
    );
    this.initCloud();
    cloudReady = true;
    statsSynced();
  },
  /** The cloud save (src/cloud), when the build and this device allow it; a first sync if connected. */
  initCloud(): void {
    const storage = browserStorage();
    const config = cloudConfig(
      {
        clientId: import.meta.env.VITE_GOOGLE_CLIENT_ID,
        workerUrl: import.meta.env.VITE_TOKEN_WORKER_URL,
        e2e: import.meta.env.VITE_E2E === '1',
      },
      (navigator as Navigator & { standalone?: boolean }).standalone === true,
      storage,
      location.origin,
    );
    initCloud(config, {
      getData: () => this.data,
      setData: (d) => {
        // local only: the sync that merged it writes the cloud itself
        this.data = d;
        this.store.save(d);
        this.checkRecords(true);
        // the merge may have taken another device's ranking id (or its leaving the ranking)
        followRankingId(d);
      },
      storage,
      keys: SAVE_KEYS,
      ctx: saveContext,
      confirmConflicts: confirmCloudConflicts,
      device: statsDevice,
      onSplit: splitStatsOff,
      onLeftAll: (reason, fromHere) => {
        // an access lost at Google keeps the stats id: a reconnection goes on with it (a new id at
        // each loss counted the same player again). Meanwhile a save shared with another device
        // sends nothing (CloudState 'off'). Only the device that deleted the Drive save has the
        // shared id forgotten on the server
        if (reason === 'deleted') leaveStatsAll(fromHere);
        // the player who deleted it here saw the confirm page; elsewhere, say why it disconnected
        if (!fromHere) showNotice(t('cloudLeftAll'));
      },
    });
    if (cloud) {
      const c = cloud;
      const report = () => setDebug({ cloudStatus: c.status, cloudEmail: c.email });
      c.onChange(report);
      c.onChange(() => {
        if (c.status === 'synced') statsSynced();
      });
      report();
      void c.start();
    }
  },
  /** a failed save has been shown to the player (once per session: it fails again each time) */
  saveFailShown: false,
  /** Saves now; tells the player once if it cannot be (storage full, blocked, private mode). */
  persist(): boolean {
    const ok = this.store.save(this.data);
    if (!ok && !this.saveFailShown) {
      this.saveFailShown = true;
      showNotice(t('saveFailed'), '#ff8080');
    }
    setDebug({ saveFailed: !ok });
    if (ok) cloud?.changed();
    return ok;
  },
  /** Every chapter is open: the Konami code has been entered (once is enough). */
  get allChaptersOpen(): boolean {
    return this.data.achievements[KONAMI] !== undefined;
  },
  /**
   * Earns the achievements `ids` (those already earned are left as they are) and saves. Each new
   * one gets a toast and a sound, unless `quiet`. Returns the new ones.
   */
  earn(ids: readonly string[], quiet = false): string[] {
    const fresh = grant(this.data.achievements, ids, Date.now());
    if (fresh.length === 0) return fresh;
    this.persist();
    setDebug({ achievements: Object.keys(this.data.achievements) });
    if (quiet) return fresh;
    for (const id of fresh) {
      const a = achievements.find((x) => x.id === id);
      if (a) showToast(t('achUnlocked', { name: t(a.name) }));
    }
    playSfx('achievement', this.data.settings.sfx);
    return fresh;
  },
  /**
   * Earns what the level records now earn (after a finished level, an import), and what the
   * arcade best does (Highway to Hell, for a best from before it).
   */
  checkRecords(quiet = false): string[] {
    return this.earn(
      [
        ...newlyEarned(achievements, this.data.levels, this.data.achievements),
        ...arcadeBestEarned(this.data.arcade?.best),
      ],
      quiet,
    );
  },
};
