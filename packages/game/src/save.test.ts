import { expect, test } from 'vitest';
import {
  CORRUPT_KEY,
  EXPORT_HEADER,
  SAVE_KEY,
  SAVE_VERSION,
  SaveStore,
  defaultSave,
  encodeSave,
  exportCloud,
  exportSave,
  importSave,
  MIGRATIONS,
  migrate,
  parseSave,
  PREVIEW_KEYS,
  RELEASE_KEYS,
  type KV,
  type SaveContext,
  type SaveData,
} from './save';
import { isMasterUnlocked, resolveThresholds } from '@puzzlecave/core';

const mem = (init: Record<string, string> = {}): KV & { data: Record<string, string> } => {
  const data = { ...init };
  return { data, getItem: (k) => data[k] ?? null, setItem: (k, v) => void (data[k] = v) };
};
/** a save (maybe of an older version, or partial) as the storage holds it */
const stored = (save: unknown) => encodeSave(JSON.stringify(save));

test('no storage: default save, save returns false', () => {
  const s = new SaveStore(null);
  expect(s.load()).toEqual(defaultSave());
  expect(s.save(defaultSave())).toBe(false);
});

test('round trip', () => {
  const kv = mem();
  const d = defaultSave();
  d.levels['pc-01'] = { completed: true, bestMoves: 12, medals: { moves: 'gold' } };
  d.settings.sound = false;
  expect(new SaveStore(kv).save(d)).toBe(true);
  expect(new SaveStore(kv).load()).toEqual(d);
});

test('the storage holds the save in the export format, not as readable JSON', () => {
  const kv = mem();
  const d = defaultSave();
  d.levels['pc-01'] = { completed: true, bestMoves: 12, medals: { moves: 'gold' } };
  new SaveStore(kv).save(d);
  const raw = kv.data[SAVE_KEY]!;
  expect(raw.startsWith(`${EXPORT_HEADER}\n`)).toBe(true);
  expect(raw).not.toContain('pc-01');
  expect(importSave(raw)).toEqual(d);
});

test('a save stored as JSON (older versions, or written by hand): set aside, start from scratch', () => {
  const json = JSON.stringify(defaultSave());
  const kv = mem({ [SAVE_KEY]: json });
  expect(new SaveStore(kv).load()).toEqual(defaultSave());
  expect(kv.data[CORRUPT_KEY]).toBe(json);
});

test('a stored save changed by hand: set aside, start from scratch', () => {
  const kv = mem();
  new SaveStore(kv).save(defaultSave());
  const raw = kv.data[SAVE_KEY]!;
  const [head, body] = raw.split('\n');
  const altered = `${head}\n${body!.slice(0, 10)}${body![10] === 'A' ? 'B' : 'A'}${body!.slice(11)}\n`;
  kv.data[SAVE_KEY] = altered;
  expect(new SaveStore(kv).load()).toEqual(defaultSave());
  expect(kv.data[CORRUPT_KEY]).toBe(altered);
});

test('corrupted content: set aside, start from scratch', () => {
  const kv = mem({ [SAVE_KEY]: '{oups' });
  expect(new SaveStore(kv).load()).toEqual(defaultSave());
  expect(kv.data[CORRUPT_KEY]).toBe('{oups');
});

test('the preview never reads nor writes the release save', () => {
  const release = defaultSave();
  release.levels['pc-01'] = { completed: true, bestMoves: 12, medals: { moves: 'gold' } };
  const kv = mem({ [SAVE_KEY]: stored(release) });
  const preview = new SaveStore(kv, undefined, PREVIEW_KEYS);
  expect(preview.load()).toEqual(defaultSave());
  const d = defaultSave();
  d.settings.sound = false;
  expect(preview.save(d)).toBe(true);
  expect(importSave(kv.data[SAVE_KEY]!)).toEqual(release);
  expect(new SaveStore(kv).load()).toEqual(release);
  expect(new SaveStore(kv, undefined, PREVIEW_KEYS).load()).toEqual(d);
  // an unreadable preview save is set aside under the preview's key
  kv.data['puzzlecave.preview.save.v1'] = '{oups';
  expect(preview.load()).toEqual(defaultSave());
  expect(kv.data['puzzlecave.preview.save.corrupt']).toBe('{oups');
  expect(kv.data[CORRUPT_KEY]).toBeUndefined();
});

test('wrong version: set aside', () => {
  const kv = mem({ [SAVE_KEY]: stored({ version: 99 }) });
  expect(new SaveStore(kv).load()).toEqual(defaultSave());
  expect(kv.data[CORRUPT_KEY]).toBeDefined();
});

test('missing settings filled with defaults', () => {
  const kv = mem({
    [SAVE_KEY]: stored({ version: 1, settings: { sound: false }, levels: {} }),
  });
  expect(new SaveStore(kv).load().settings).toEqual({ ...defaultSave().settings, sound: false });
});

test('storage that throws: no error propagated', () => {
  const boom: KV = {
    getItem: () => {
      throw new Error('SecurityError');
    },
    setItem: () => {
      throw new Error('QuotaExceeded');
    },
  };
  const s = new SaveStore(boom);
  expect(s.load()).toEqual(defaultSave());
  expect(s.save(defaultSave())).toBe(false);
});

test.each([
  [0, 4],
  ['abc', 10],
  [999, 20],
])('repeatRate %j → %i (clamped, default if non-numeric)', (raw, expected) => {
  const kv = mem({
    [SAVE_KEY]: stored({ version: 1, settings: { repeatRate: raw }, levels: {} }),
  });
  expect(new SaveStore(kv).load().settings.repeatRate).toBe(expected);
});

test('invalid settings replaced by defaults', () => {
  const kv = mem({
    [SAVE_KEY]: stored({
      version: 1,
      settings: {
        sound: 'yes',
        lang: 'xx',
        dragStep: 'far',
        vibration: 0,
        touchControl: 'x',
        musicVolume: 'loud',
      },
      levels: {},
    }),
  });
  expect(new SaveStore(kv).load().settings).toEqual({
    sound: true,
    musicVolume: 100,
    sfxVolume: 100,
    sfx: true,
    lang: null,
    dragMode: 'dynamic',
    dragStep: 40,
    dragStepDefault: 40,
    repeatRate: 10,
    vibration: true,
    touchControl: 'drag',
    torchlight: true,
    dust: true,
    vignette: true,
    smoothing: true,
  });
});

test('a save from before the drag, vibration and touch control options: defaults (40 px, on, drag)', () => {
  const kv = mem({
    [SAVE_KEY]: stored({
      version: 1,
      settings: { sound: false, lang: 'fr', swipeThreshold: 45, repeatRate: 12 },
      levels: {},
    }),
  });
  expect(new SaveStore(kv).load().settings).toEqual({
    sound: false,
    musicVolume: 100,
    sfxVolume: 100,
    sfx: true,
    lang: 'fr',
    dragMode: 'dynamic',
    dragStep: 40,
    dragStepDefault: 40,
    repeatRate: 12,
    vibration: true,
    touchControl: 'drag',
    torchlight: true,
    dust: true,
    vignette: true,
    smoothing: true,
  });
});

test.each([
  [16, 16],
  [33, 32],
  [1000, 80],
  [-5, 16],
])('dragStep %j → %i (snapped to an offered distance)', (raw, expected) => {
  const kv = mem({
    [SAVE_KEY]: stored({ version: 1, settings: { dragStep: raw }, levels: {} }),
  });
  expect(new SaveStore(kv).load().settings.dragStep).toBe(expected);
});

test('a drag distance left at the old default (24 px) follows the new one; a chosen one stays', () => {
  const load = (settings: object) =>
    new SaveStore(mem({ [SAVE_KEY]: stored({ version: 1, settings, levels: {} }) })).load().settings
      .dragStep;
  // saves from before the field: their default was 24 px
  expect(load({ dragStep: 24 })).toBe(40);
  expect(load({ dragStep: 20 })).toBe(20);
  expect(load({ dragStep: 32 })).toBe(32);
  // written since: 24 px is a choice now, kept
  expect(load({ dragStep: 24, dragStepDefault: 40 })).toBe(24);
  expect(load({ dragStep: 40, dragStepDefault: 40 })).toBe(40);
  // a later default change moves the players still at 40 px
  expect(load({ dragStep: 40, dragStepDefault: 48 })).toBe(40);
  expect(load({ dragStep: 48, dragStepDefault: 48 })).toBe(40);
  // round trip: the migrated save keeps its value
  const kv = mem({
    [SAVE_KEY]: stored({ version: 1, settings: { dragStep: 24 }, levels: {} }),
  });
  const d = new SaveStore(kv).load();
  d.settings.dragStep = 24; // chosen again by the player
  new SaveStore(kv).save(d);
  expect(new SaveStore(kv).load().settings.dragStep).toBe(24);
});

test('master records are kept', () => {
  const rec = { completed: true, medals: {}, masterBestMoves: 31, masterBestTimeMs: 9000 };
  const kv = mem({
    [SAVE_KEY]: stored({
      version: 1,
      settings: {},
      levels: { a: rec, b: { ...rec, masterBestMoves: 'x' } },
    }),
  });
  const { levels } = new SaveStore(kv).load();
  expect(levels.a).toEqual(rec);
  expect(levels.b).toEqual({ completed: true, medals: {}, masterBestTimeMs: 9000 });
});

test.each(['drag', 'tap'])('touch control %s is kept', (touchControl) => {
  const kv = mem({
    [SAVE_KEY]: stored({ version: 1, settings: { touchControl }, levels: {} }),
  });
  expect(new SaveStore(kv).load().settings.touchControl).toBe(touchControl);
});

test.each([
  ['screen', 'tap'],
  ['player', 'tap'],
  ['off', 'drag'],
  ['centre', 'drag'],
  [undefined, 'drag'],
  [3, 'drag'],
])('old tap zones %j → touch control %s', (tapZones, expected) => {
  const kv = mem({
    [SAVE_KEY]: stored({ version: 1, settings: { tapZones }, levels: {} }),
  });
  const { settings } = new SaveStore(kv).load();
  expect(settings.touchControl).toBe(expected);
  expect(settings).not.toHaveProperty('tapZones');
});

test('a touch control already saved wins over old tap zones', () => {
  const kv = mem({
    [SAVE_KEY]: stored({
      version: 1,
      settings: { tapZones: 'screen', touchControl: 'drag' },
      levels: {},
    }),
  });
  expect(new SaveStore(kv).load().settings.touchControl).toBe('drag');
});

test('vibration off is kept', () => {
  const kv = mem({
    [SAVE_KEY]: stored({ version: 1, settings: { vibration: false }, levels: {} }),
  });
  expect(new SaveStore(kv).load().settings.vibration).toBe(false);
});

test.each(['en', 'fr', 'de', 'es', 'it'])('language %s is kept', (lang) => {
  const kv = mem({ [SAVE_KEY]: stored({ version: 1, settings: { lang }, levels: {} }) });
  expect(new SaveStore(kv).load().settings.lang).toBe(lang);
});

test('levels that is not an object: set aside', () => {
  const kv = mem({ [SAVE_KEY]: stored({ version: 1, settings: {}, levels: [] }) });
  expect(new SaveStore(kv).load()).toEqual(defaultSave());
  expect(kv.data[CORRUPT_KEY]).toBeDefined();
});

const loadLevels = (levels: unknown) =>
  new SaveStore(mem({ [SAVE_KEY]: stored({ version: 1, settings: {}, levels }) })).load().levels;

test('level record without medals: medals {} by default', () => {
  expect(loadLevels({ 'pc-01': { completed: true } })).toEqual({
    'pc-01': { completed: true, medals: {} },
  });
});

test('record that is not an object: ignored', () => {
  expect(loadLevels({ x: 5, y: null, z: [], ok: { completed: false, medals: {} } })).toEqual({
    ok: { completed: false, medals: {} },
  });
});

test('invalid fields of a record: removed', () => {
  const levels = loadLevels({
    a: {
      completed: 'oui',
      bestMoves: -3,
      bestTimeMs: 'x',
      medals: { moves: 'diamond', time: 'silver', platinum: 'yes' },
    },
    b: {
      completed: true,
      bestMoves: 12,
      bestTimeMs: 3400,
      medals: { moves: 'gold', platinum: true },
    },
    c: { completed: true, bestMoves: null, medals: 7 },
  });
  expect(levels.a).toEqual({ completed: false, medals: { time: 'silver' } });
  expect(levels.b).toEqual({
    completed: true,
    bestMoves: 12,
    bestTimeMs: 3400,
    medals: { moves: 'gold', master: 'grandMaster' },
  });
  expect(levels.c).toEqual({ completed: true, medals: {} });
});

test('save from before master mode: medals kept, master mode open where gold or a master medal', () => {
  const levels = loadLevels({
    // gold earned under an older, higher threshold stays gold
    'pc-04': { completed: true, bestMoves: 300, medals: { moves: 'gold' } },
    // platinum of the former drowning challenge (no gold): a grand master, it opens master mode
    'pc-06': { completed: true, bestMoves: 250, medals: { moves: 'bronze', platinum: true } },
    'pc-09': { completed: true, bestMoves: 600, medals: { moves: 'silver' } },
  });
  expect(levels['pc-04']!.medals).toEqual({ moves: 'gold' });
  expect(levels['pc-06']!.medals).toEqual({ moves: 'bronze', master: 'grandMaster' });
  expect(isMasterUnlocked(levels['pc-04'])).toBe(true);
  expect(isMasterUnlocked(levels['pc-06'])).toBe(true);
  expect(isMasterUnlocked(levels['pc-09'])).toBe(false);
});

test('migrate: each step in turn up to the current version', () => {
  const steps = {
    1: (s: Record<string, unknown>) => ({ ...s, a: 1 }),
    2: (s: Record<string, unknown>) => ({ ...s, b: (s.a as number) + 1 }),
  };
  expect(migrate({ version: 1 }, steps, 3)).toEqual({ version: 3, a: 1, b: 2 });
  expect(migrate({ version: 3, z: 0 }, steps, 3)).toEqual({ version: 3, z: 0 });
});

test.each([[{ version: 4 }], [{ version: 0 }], [{ version: '1' }], [{}]])(
  'migrate: %j is refused (unknown or newer version)',
  (save) => {
    expect(() => migrate(save, {}, 3)).toThrow();
  },
);

test('migrate: a missing step is refused rather than skipped', () => {
  expect(() => migrate({ version: 1 }, {}, 2)).toThrow();
});

const exported = (): SaveData => {
  const d = defaultSave();
  d.levels['pc-01'] = { completed: true, bestMoves: 12, medals: { moves: 'gold' } };
  d.settings.sfx = false;
  return d;
};

test('export then import gives the same save', () => {
  const d = exported();
  expect(importSave(exportSave(d))).toEqual(d);
});

test('an exported file cannot be read as it is', () => {
  const file = exportSave(exported());
  expect(file.startsWith(`${EXPORT_HEADER}\n`)).toBe(true);
  for (const word of ['pc-01', 'bestMoves', 'gold', 'levels']) expect(file).not.toContain(word);
});

test('an exported file changed by hand is refused', () => {
  const file = exportSave(exported());
  const [head, body] = file.split('\n') as [string, string];
  // each character of the body changed in turn: none passes the hash. The change flips the top
  // bit of its base64 value: before padding, a last character's low bits are not read at all
  const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  for (let i = 0; i < body.length; i++) {
    const v = B64.indexOf(body[i]!);
    const c = v < 0 ? 'A' : B64[v ^ 32]!;
    const altered = `${head}\n${body.slice(0, i)}${c}${body.slice(i + 1)}\n`;
    expect(() => importSave(altered), `character ${i}`).toThrow();
  }
});

test.each([
  EXPORT_HEADER,
  `${EXPORT_HEADER}\n`,
  `${EXPORT_HEADER}\nnot base64!`,
  `${EXPORT_HEADER}\nAAAA`,
])('a broken exported file is refused: %j', (raw) => {
  expect(() => importSave(raw)).toThrow();
});

test('a plain JSON save is refused: only an exported file imports', () => {
  expect(() => importSave(JSON.stringify(exported(), null, 2))).toThrow();
});

test.each(['', 'null', '[]', '{"version":1}', '{"version":6,"levels":{}}'])(
  'an unusable file is refused: %s',
  (raw) => {
    expect(() => parseSave(raw)).toThrow();
  },
);

// version 1 → 2: platinum became master / grand master
const ctx: SaveContext = {
  masterThresholds: (id) =>
    id === 'pc-14'
      ? resolveThresholds({ goldMoves: 610, platinumMoves: 538 })
      : id === 'timed'
        ? resolveThresholds({ goldMoves: 610, platinumMoves: 538, goldTime: 85 })
        : undefined,
};
const v1 = (levels: unknown) => JSON.stringify({ version: 1, settings: {}, levels });

test('version 1: a platinum becomes a grand master, the platinum field goes', () => {
  const d = parseSave(
    v1({ x: { completed: true, masterBestMoves: 9, medals: { moves: 'gold', platinum: true } } }),
  );
  expect(d.version).toBe(SAVE_VERSION);
  expect(d.levels.x!.medals).toEqual({ moves: 'gold', master: 'grandMaster' });
  expect(isMasterUnlocked(d.levels.x)).toBe(true);
});

test.each([
  [500, 'grandMaster'],
  [538, 'grandMaster'],
  [539, 'master'],
  [610, 'master'],
  [611, undefined],
])('version 1: best master run of %i moves (gold 610, platinum 538) → %s', (moves, medal) => {
  const d = parseSave(
    v1({ 'pc-14': { completed: true, masterBestMoves: moves, medals: { moves: 'gold' } } }),
    ctx,
  );
  expect(d.levels['pc-14']!.medals.master).toBe(medal);
});

test('version 1: with time medals, the best master run (time unknown) earns master at most', () => {
  // masterBestTimeMs is a separate minimum, maybe of another run: no grand master derived from it
  const d = parseSave(
    v1({
      timed: { completed: true, masterBestMoves: 500, masterBestTimeMs: 1_000, medals: {} },
      gm: { completed: true, masterBestMoves: 500, medals: { platinum: true } },
    }),
    { masterThresholds: (id) => ctx.masterThresholds(id === 'gm' ? 'timed' : id) },
  );
  expect(d.levels.timed!.medals.master).toBe('master');
  // a platinum earned before stays grand master
  expect(d.levels.gm!.medals.master).toBe('grandMaster');
});

test('version 1: a platinum is kept whatever the best master run says', () => {
  const d = parseSave(
    v1({ 'pc-14': { completed: true, masterBestMoves: 700, medals: { platinum: true } } }),
    ctx,
  );
  expect(d.levels['pc-14']!.medals.master).toBe('grandMaster');
});

test('version 1: nothing derived for a level without master mode, unknown, or without a master run', () => {
  const d = parseSave(
    v1({
      'pc-01': { completed: true, masterBestMoves: 5, medals: { moves: 'gold' } },
      'pc-14': { completed: true, bestMoves: 500, medals: { moves: 'gold' } },
    }),
    ctx,
  );
  expect(d.levels['pc-01']!.medals).toEqual({ moves: 'gold' });
  expect(d.levels['pc-14']!.medals).toEqual({ moves: 'gold' });
});

test('version 1 through the store: migrated on load, written back as the current version', () => {
  const kv = mem({
    [SAVE_KEY]: encodeSave(v1({ 'pc-14': { completed: true, masterBestMoves: 600, medals: {} } })),
  });
  const store = new SaveStore(kv, ctx);
  const d = store.load();
  expect(d.levels['pc-14']!.medals).toEqual({ master: 'master' });
  store.save(d);
  expect(importSave(kv.data[SAVE_KEY]!)).toMatchObject({
    version: SAVE_VERSION,
    levels: { 'pc-14': { medals: { master: 'master' } } },
  });
});

test('version 2: a grand master earned before the silver time rule is kept', () => {
  // best master time above the silver time (116.88 s): the medal is not taken back
  const raw = JSON.stringify({
    version: 2,
    settings: {},
    levels: {
      timed: {
        completed: true,
        masterBestMoves: 538,
        masterBestTimeMs: 120_000,
        medals: { moves: 'gold', master: 'grandMaster' },
      },
    },
  });
  expect(parseSave(raw, ctx).levels.timed!.medals.master).toBe('grandMaster');
});

test('version 2: an invalid master medal is dropped', () => {
  const raw = JSON.stringify({
    version: 2,
    settings: {},
    levels: { a: { completed: true, medals: { master: 'platinum', platinum: true } } },
  });
  expect(parseSave(raw).levels.a!.medals).toEqual({});
});

test('graphics switches: on by default, a saved value is kept, an invalid one falls back', () => {
  expect(defaultSave().settings.torchlight).toBe(true);
  expect(defaultSave().settings.dust).toBe(true);
  expect(defaultSave().settings.vignette).toBe(true);
  const load = (settings: object) =>
    parseSave(JSON.stringify({ version: 2, settings, levels: {} })).settings;
  const missing = load({});
  expect([missing.torchlight, missing.dust, missing.vignette]).toEqual([true, true, true]);
  const off = load({ torchlight: false, dust: false, vignette: false });
  expect([off.torchlight, off.dust, off.vignette]).toEqual([false, false, false]);
  const bad = load({ torchlight: 'x', dust: 0, vignette: 'no' });
  expect([bad.torchlight, bad.dust, bad.vignette]).toEqual([true, true, true]);
});

test('achievements: kept with their date; a save from before them has none', () => {
  const kv = mem();
  const d = defaultSave();
  d.achievements = { 'gold:easy': 1_700_000_000_000, konami: 5 };
  new SaveStore(kv).save(d);
  expect(new SaveStore(kv).load().achievements).toEqual(d.achievements);
  const old = mem({ [SAVE_KEY]: stored({ version: 2, settings: {}, levels: {} }) });
  expect(new SaveStore(old).load().achievements).toEqual({});
});

test('achievements: invalid entries removed', () => {
  const kv = mem({
    [SAVE_KEY]: stored({
      version: 2,
      settings: {},
      levels: {},
      achievements: { gold1: 3, bad: 'x', neg: -1, inf: null },
    }),
  });
  expect(new SaveStore(kv).load().achievements).toEqual({ gold1: 3 });
  const notObject = mem({
    [SAVE_KEY]: stored({ version: 2, settings: {}, levels: {}, achievements: [1] }),
  });
  expect(new SaveStore(notObject).load().achievements).toEqual({});
});

test('smoothing: on by default; a saved value kept, anything else back to on', () => {
  const load = (settings: object) =>
    parseSave(JSON.stringify({ version: 2, settings, levels: {} })).settings;
  expect(defaultSave().settings.smoothing).toBe(true);
  expect(load({ smoothing: false }).smoothing).toBe(false);
  expect(load({ smoothing: 'yes' }).smoothing).toBe(true);
  expect(load({}).smoothing).toBe(true);
});

test('loaded, a best time earns the time medal it is worth under the current thresholds, never less', () => {
  const save = JSON.stringify({
    version: 2,
    settings: {},
    levels: {
      // 5.5 s was silver under a 4 s gold; gold is now 6 s
      loosened: { completed: true, bestTimeMs: 5_500, medals: { time: 'silver' } },
      // a gold kept though the thresholds say bronze now
      tightened: { completed: true, bestTimeMs: 9_000, medals: { time: 'gold' } },
      // no time medal before, a best time within bronze now
      none: { completed: true, bestTimeMs: 9_000, medals: { moves: 'gold' } },
      // no time medals on this level
      untimed: { completed: true, bestTimeMs: 1_000, medals: {} },
    },
  });
  const d = parseSave(save, {
    masterThresholds: () => undefined,
    timeTier: (id) => (id === 'untimed' ? undefined : { gold: 6, silver: 8, bronze: 10 }),
  });
  expect(d.levels.loosened!.medals.time).toBe('gold');
  expect(d.levels.tightened!.medals.time).toBe('gold');
  expect(d.levels.none!.medals).toEqual({ moves: 'gold', time: 'bronze' });
  expect(d.levels.untimed!.medals).toEqual({});
});

test('drag mode: dynamic by default; an older save whose distance was chosen stays fixed', () => {
  const load = (settings: object) =>
    new SaveStore(mem({ [SAVE_KEY]: stored({ version: 2, settings, levels: {} }) })).load()
      .settings;
  expect(load({}).dragMode).toBe('dynamic');
  // left at the default of its time: dynamic
  expect(load({ dragStep: 40, dragStepDefault: 40 }).dragMode).toBe('dynamic');
  // chosen: fixed, with its distance
  expect(load({ dragStep: 56, dragStepDefault: 40 })).toMatchObject({
    dragMode: 'fixed',
    dragStep: 56,
  });
  // a mode saved is kept
  expect(load({ dragStep: 56, dragStepDefault: 40, dragMode: 'dynamic' }).dragMode).toBe('dynamic');
  expect(load({ dragMode: 'fixed' }).dragMode).toBe('fixed');
  expect(load({ dragMode: 'wobbly' }).dragMode).toBe('dynamic');
});

test('a save without replays loads with none', () => {
  const { replays: _r, ...old } = defaultSave();
  expect(parseSave(JSON.stringify(old)).replays).toEqual({});
  expect(defaultSave().replays).toEqual({});
});
test('malformed replays are dropped, readable ones kept', () => {
  const raw = {
    ...defaultSave(),
    replays: {
      a: { mode: 'master', moves: 'UD' },
      b: { mode: 'x', moves: 'UD' },
      c: { moves: 'UZ' },
      d: 5,
    },
  };
  expect(parseSave(JSON.stringify(raw)).replays).toEqual({
    a: { mode: 'master', moves: 'UD', savedAt: 0 },
  });
});
test('a valid trigram is kept; a malformed or blocked one is dropped', () => {
  const load = (trigram: unknown) => parseSave(JSON.stringify({ ...defaultSave(), trigram }));
  expect(load('ABC').trigram).toBe('ABC');
  expect(load('A1C').trigram).toBeUndefined();
  expect(load('abc').trigram).toBeUndefined();
  expect(load('WTF').trigram).toBeUndefined();
  expect(load(5).trigram).toBeUndefined();
  expect('trigram' in parseSave(JSON.stringify(defaultSave()))).toBe(false);
  const d = defaultSave();
  d.trigram = 'XYZ';
  expect(importSave(exportSave(d)).trigram).toBe('XYZ');
});
test('export then import keeps the replays', () => {
  const d = defaultSave();
  d.replays = { a: { mode: 'normal', moves: 'URDL', savedAt: 12 } };
  expect(importSave(exportSave(d)).replays).toEqual(d.replays);
});

test('migrates a version 2 save: replays dated, no deletions, resetAt 0', () => {
  const start = Date.now();
  const d = parseSave(
    JSON.stringify({
      version: 2,
      settings: {},
      levels: {},
      replays: { x: { mode: 'normal', moves: 'UD' } },
    }),
  );
  expect(d.version).toBe(SAVE_VERSION);
  expect(d.replays.x!.savedAt).toBeGreaterThanOrEqual(start);
  expect(d.replayDeletions).toEqual({});
  expect(d.resetAt).toBe(0);
});
test('sanitises replayDeletions and resetAt', () => {
  const raw = {
    version: 3,
    settings: {},
    levels: {},
    replays: { a: { mode: 'normal', moves: 'U' } },
    replayDeletions: { b: 12, c: 'x', d: null },
    resetAt: 'soon',
  };
  const d = parseSave(JSON.stringify(raw));
  expect(d.replayDeletions).toEqual({ b: 12 });
  expect(d.resetAt).toBe(0);
  expect(d.replays.a!.savedAt).toBe(0);
  const bare = parseSave(JSON.stringify({ version: 3, settings: {}, levels: {} }));
  expect(bare.replayDeletions).toEqual({});
  expect(bare.resetAt).toBe(0);
});
test('exportCloud leaves the settings out', () => {
  const d = defaultSave();
  d.settings.sound = false;
  d.replays = { a: { mode: 'normal', moves: 'UD', savedAt: 5 } };
  d.resetAt = 7;
  const text = exportCloud(d);
  // read back through importSave: the settings come back as the defaults
  expect(importSave(text)).toEqual({ ...d, settings: defaultSave().settings });
  // the settings change nothing in the text
  expect(exportCloud({ ...d, settings: { ...d.settings, sound: true } })).toBe(text);
});
test('the initials and the sent entries survive the export and the cloud file', () => {
  const d = defaultSave();
  d.trigram = 'J.P';
  d.sent = [
    { level: 'a', at: 10 },
    { level: 'b', at: 20 },
  ];
  for (const back of [importSave(exportSave(d)), importSave(exportCloud(d))]) {
    expect(back.trigram).toBe('J.P');
    expect(back.sent).toEqual(d.sent);
  }
});
test("preview keys are apart from the release's", () => {
  for (const k of ['save', 'corrupt', 'cloud', 'driveFile'] as const) {
    expect(PREVIEW_KEYS[k]).toBeTruthy();
    expect(PREVIEW_KEYS[k]).not.toBe(RELEASE_KEYS[k]);
  }
  expect(RELEASE_KEYS.driveFile).toBe('puzzlecave.save.json');
  expect(PREVIEW_KEYS.driveFile).toBe('puzzlecave.preview.save.json');
  expect(RELEASE_KEYS.cloud).toBe('puzzlecave.cloud.v1');
  expect(PREVIEW_KEYS.cloud).toBe('puzzlecave.preview.cloud.v1');
});

test('parseSave keeps a well-formed stats field and drops a malformed one', () => {
  const stats = { id: 'A'.repeat(22), since: 5, changed: 6 };
  expect(parseSave(JSON.stringify({ ...defaultSave(), stats })).stats).toEqual(stats);
  const optedOut = { id: null, since: 5, changed: 9 };
  expect(parseSave(JSON.stringify({ ...defaultSave(), stats: optedOut })).stats).toEqual(optedOut);
  const bads = [
    { id: 'short', since: 1, changed: 1 },
    { id: null, since: 'x', changed: 1 },
    { id: null },
    'x',
    7,
    null,
  ];
  for (const bad of bads) {
    expect('stats' in parseSave(JSON.stringify({ ...defaultSave(), stats: bad }))).toBe(false);
  }
  expect(importSave(exportCloud({ ...defaultSave(), stats })).stats).toEqual(stats);
});

test('parseSave keeps well-formed ranking and welcomed fields and drops malformed ones', () => {
  const ranking = { choice: 'initials', id: 'A'.repeat(22), changed: 6 } as const;
  const parsed = parseSave(JSON.stringify({ ...defaultSave(), ranking, welcomed: 123 }));
  expect(parsed.ranking).toEqual(ranking);
  expect(parsed.welcomed).toBe(123);
  const off = { choice: 'off', id: null, changed: 9 } as const;
  expect(parseSave(JSON.stringify({ ...defaultSave(), ranking: off })).ranking).toEqual(off);
  for (const bad of [{ choice: 'off', id: 'A'.repeat(22), changed: 1 }, { choice: 'x' }, 'x', 7]) {
    expect('ranking' in parseSave(JSON.stringify({ ...defaultSave(), ranking: bad }))).toBe(false);
  }
  for (const bad of ['x', null, Number.NaN, -1]) {
    expect('welcomed' in parseSave(JSON.stringify({ ...defaultSave(), welcomed: bad }))).toBe(
      false,
    );
  }
  const both = { ...defaultSave(), ranking, welcomed: 5 };
  const back = importSave(exportCloud(both));
  expect([back.ranking, back.welcomed]).toEqual([ranking, 5]);
});

test('migrates a version 3 save to 4 unchanged (version 4: the ranking and welcome fields, which a v1.1.1 game would drop)', () => {
  const v3 = { ...defaultSave(), version: 3, trigram: 'ABC' };
  v3.levels = { a: { completed: true, bestMoves: 9, medals: {} } };
  expect(migrate(structuredClone(v3) as unknown as Record<string, unknown>, MIGRATIONS, 4)).toEqual(
    { ...v3, version: 4 },
  );
  const d = parseSave(JSON.stringify(v3));
  expect(d.version).toBe(SAVE_VERSION);
  expect(d.levels).toEqual(v3.levels);
  expect(d.trigram).toBe('ABC');
});

test('version 4 migrates to 5 unchanged (version 5: the play counters, which a v1.1.2 game would drop)', () => {
  expect(SAVE_VERSION).toBe(5);
  const v4 = { ...defaultSave(), version: 4, trigram: 'ABC' };
  v4.levels = { a: { completed: true, bestMoves: 9, medals: {} } };
  expect(migrate(structuredClone(v4) as unknown as Record<string, unknown>)).toEqual({
    ...v4,
    version: 5,
  });
  const d = parseSave(JSON.stringify(v4));
  expect(d.version).toBe(5);
  expect(d.levels).toEqual(v4.levels);
  expect('play' in d).toBe(false);
});

test('version 6 refused', () => {
  // a newer save than this game's is refused, never read as this version
  expect(() => parseSave(JSON.stringify({ ...defaultSave(), version: 6 }))).toThrow('version');
});

test('the play counters are kept; a malformed entry dropped', () => {
  const A = 'A'.repeat(22);
  const play = {
    devices: { [A]: { launches: 2, playMs: 9, attempts: { a: 1 }, changed: 5 } },
    gone: {},
    firstWin: { a: 1 },
  };
  expect(parseSave(JSON.stringify({ ...defaultSave(), play })).play).toEqual(play);
  expect(importSave(exportCloud({ ...defaultSave(), play })).play).toEqual(play);
  expect('play' in parseSave(JSON.stringify({ ...defaultSave(), play: 'x' }))).toBe(false);
  const bad = { ...play, firstWin: { a: -1 } };
  expect(parseSave(JSON.stringify({ ...defaultSave(), play: bad })).play).toEqual({
    ...play,
    firstWin: {},
  });
});

test('parseSave keeps a well-formed arcade best and drops a malformed one', () => {
  const arcade = { best: 91500, at: 1765324800000 };
  expect(parseSave(JSON.stringify({ ...defaultSave(), arcade })).arcade).toEqual(arcade);
  const zero = { best: 0, at: 0 };
  expect(parseSave(JSON.stringify({ ...defaultSave(), arcade: zero })).arcade).toEqual(zero);
  expect(importSave(exportCloud({ ...defaultSave(), arcade })).arcade).toEqual(arcade);
  const bads = [
    { best: -1, at: 5 },
    { best: 1.5, at: 5 },
    { best: 'x', at: 5 },
    { best: 5, at: -1 },
    { best: 5, at: 2.5 },
    { best: 5 },
    { at: 5 },
    'x',
    7,
    null,
  ];
  for (const bad of bads) {
    expect('arcade' in parseSave(JSON.stringify({ ...defaultSave(), arcade: bad }))).toBe(false);
  }
});
