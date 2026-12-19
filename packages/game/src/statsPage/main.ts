import { chapters, levelById } from '../levels';
import { fetchStatsResult } from '../stats/api';
import {
  activeDaysSpec,
  arcadeBestSpec,
  arcadeDurationsSpec,
  arcadeRunsSpec,
  chartIcon,
  histogramSpec,
  openChart,
  openCharts,
  openDialog,
} from './charts';
import {
  arcadeView,
  DETAIL_SETTINGS,
  formCounts,
  formTotals,
  formShares,
  levelRows,
  RATE_MIN_RUNS,
  settingRows,
  SUMMARY_SETTINGS,
  type DeathTimes,
  type LevelRow,
  type SettingRow,
  type StatsAggregates,
} from './compute';
import { deathsChart, type DeathsMode } from './deathsChart';
import { drawPiece, pieceTiles, type PieceTiles } from './pieceArt';
import './style.css';

// The preview's Stats page: aggregates of the anonymous statistics, never a player's row.

const root = document.getElementById('stats')!;

/** A DOM element with a class and text, in one call. */
function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  cls?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

const pct = (x: number | null): string => (x === null ? '–' : `${Math.round(x * 100)} %`);
const num = (x: number | null): string => (x === null ? '–' : String(x));
const seconds = (x: number | null): string => (x === null ? '–' : `${x} s`);
const minutes = (ms: number | null): string =>
  ms === null ? '–' : `${Math.round(ms / 60000)} min`;

function say(message: string): void {
  root.replaceChildren(el('h1', undefined, 'Statistiques'), el('p', undefined, message));
}

/** A button with the chart icon that opens a chart. */
function chartButton(label: string, onClick: () => void): HTMLButtonElement {
  const b = el('button', 'chart-btn');
  b.type = 'button';
  b.setAttribute('aria-label', label);
  b.title = 'Répartition';
  b.append(chartIcon());
  b.addEventListener('click', onClick);
  return b;
}

function counts(agg: StatsAggregates): HTMLElement {
  const ul = el('ul', 'counts');
  const add = (
    value: string,
    label: string,
    chart?: [string, ReturnType<typeof histogramSpec>, string?],
  ) => {
    const li = el('li');
    const b = el('b', undefined, value);
    // the chart, when the Worker gave it (a result cached by an older one has none)
    const [title, spec, note] = chart ?? [];
    if (title && spec)
      b.append(chartButton(`Répartition – ${title}`, () => openChart(title, spec, note)));
    li.append(b, el('span', undefined, label));
    ul.append(li);
  };
  add(String(agg.players.active7), 'actifs sur 7 jours');
  add(String(agg.players.active30), 'actifs sur 30 jours', [
    'Joueurs actifs par jour (30 derniers jours)',
    activeDaysSpec(agg),
    [
      agg.activeForms && `Sur 30 jours : ${formCounts(agg.activeForms)}.`,
      agg.activeDaysForms &&
        'La couleur est celle de l’appareil du jour, connue depuis le 17 décembre.',
    ]
      .filter(Boolean)
      .join(' '),
  ]);
  add(String(agg.players.total), 'joueurs au total');
  add(num(agg.medianLaunches), 'lancements (médiane, actifs 30 j)', [
    'Lancements',
    histogramSpec(agg, 'launches'),
  ]);
  const play = histogramSpec(agg, 'play');
  add(minutes(agg.medianPlayMs), 'temps en jeu, hors menus (médiane, actifs 30 j)', [
    'Temps de jeu',
    play,
    play?.series && 'La couleur est celle de l’appareil où le joueur a le plus joué.',
  ]);
  const shares = formShares(agg.formsMs);
  if (shares) add(shares, 'du temps de jeu (actifs 30 j)');
  return ul;
}

/** The settings' rows: each value's share, the largest first. */
function settingList(rows: SettingRow[]): HTMLElement {
  if (rows.length === 0) return el('p', undefined, 'Pas encore de données.');
  const dl = el('dl', 'settings');
  for (const r of rows) {
    const dd = el('dd');
    for (const s of r.shares) {
      const item = el('span', 'share');
      item.title = `${s.count} ${s.count <= 1 ? 'joueur' : 'joueurs'}`;
      item.append(el('b', undefined, pct(s.share)), document.createTextNode(` ${s.label}`));
      dd.append(item);
    }
    dl.append(el('dt', undefined, r.name), dd);
  }
  return dl;
}

/** The compact settings block, or null when the aggregates have no settings (older Worker). */
function settingsBlock(agg: StatsAggregates): HTMLElement | null {
  const rows = settingRows(agg.settings, SUMMARY_SETTINGS);
  const details = settingRows(agg.settings, DETAIL_SETTINGS);
  if (!rows || !details) return null;
  const box = el('div');
  box.append(settingList(rows));
  if (details.length > 0) {
    const more = el('button', 'details-btn', 'Détails');
    more.type = 'button';
    more.addEventListener('click', () =>
      openDialog('Réglages : détails', () => [settingList(details)]),
    );
    box.append(more);
  }
  return box;
}

/** One bar per chapter: players with at least one level (dim), and with all of them (bright). */
function chapterBars(agg: StatsAggregates): HTMLElement {
  const box = el('div');
  // the share is of the players active in 30 days, or of all when none is
  const base = agg.players.active30 > 0 ? agg.players.active30 : agg.players.total;
  for (const chapter of chapters) {
    const c = agg.chapters.find((x) => x.first === chapter.levels[0]);
    const any = c?.any ?? 0;
    const all = c?.all ?? 0;
    const share = (n: number) => (base > 0 ? Math.min(100, (n / base) * 100) : 0);
    const row = el('div', 'bar');
    const track = el('div', 'track');
    const anyBar = el('div', 'any');
    anyBar.style.width = `${share(any)}%`;
    const allBar = el('div', 'all');
    allBar.style.width = `${share(all)}%`;
    track.append(anyBar, allBar);
    row.append(
      el('span', 'name', chapter.name.fr),
      track,
      el('span', 'nums', `${any} un / ${all} tous`),
    );
    box.append(row);
  }
  box.append(
    el(
      'p',
      'note',
      `Part des ${agg.players.active30 > 0 ? 'joueurs actifs sur 30 jours' : 'joueurs'} ayant fini au moins un niveau du chapitre (clair), ou tous (vif).`,
    ),
  );
  return box;
}

/**
 * The Arcade section (the players active in 30 days): players, runs and the median run, with the
 * charts of the players' best and of the runs per day; the deaths by cause over the run's time;
 * the deadliest pieces. Null when the aggregates have none (an older Worker).
 */
function arcadeSection(agg: StatsAggregates): HTMLElement[] | null {
  const a = agg.arcade;
  const v = arcadeView(a);
  if (!a || !v) return null;
  const ul = el('ul', 'counts');
  const add = (value: string, label: string, chart?: () => void, chartTitle?: string) => {
    const li = el('li');
    const b = el('b', undefined, value);
    if (chart && chartTitle) b.append(chartButton(`Répartition – ${chartTitle}`, chart));
    li.append(b, el('span', undefined, label));
    ul.append(li);
  };
  const best = arcadeBestSpec(a);
  const runs = arcadeRunsSpec(a);
  // two windows: the runs of the 30 days, and every run (ever) of the players active in 30 days
  const lifetime = v.scope.lifetime;
  const scopeNote = (text: string) => el('p', 'note', text);
  const bestForms = formCounts(formTotals(a.bestForms));
  const bestNote = `Meilleur temps de chaque joueur, sur ${lifetime}.${bestForms && ` Joueurs : ${bestForms}.`}`;
  const runsNote = `Parties jouées ${v.scope.days}, tous joueurs confondus.`;
  add(
    String(v.players),
    'joueurs (actifs 30 j) · histogramme de leur meilleure partie',
    () => openChart(best.title, best, bestNote),
    best.title,
  );
  add(
    String(v.runs),
    `parties ${v.scope.days}`,
    () => openChart(runs.title, runs, runsNote),
    runs.title,
  );
  const durations = arcadeDurationsSpec(a);
  add(
    v.median ?? '–',
    `partie médiane (tranche de 15 s) · ${lifetime}`,
    durations
      ? () => openChart(durations.title, durations, `Durée de chaque partie, sur ${lifetime}.`)
      : undefined,
    durations?.title,
  );

  const deaths = deathsBlock(v.deathTimes, lifetime);

  // the deadliest pieces: the piece under the player at death
  const pieces =
    v.pieces.length === 0
      ? el('p', undefined, 'Pas encore de données.')
      : (() => {
          const ol = el('ol', 'pieces');
          for (const p of v.pieces) {
            const li = el('li');
            const tiles = pieceTiles(p.id);
            li.append(
              tiles
                ? pieceButton(p.label, tiles)
                : el(p.label === p.id ? 'code' : 'span', undefined, p.label),
              el('span', undefined, ` ${p.deaths} ${p.deaths <= 1 ? 'mort' : 'morts'}`),
            );
            ol.append(li);
          }
          return ol;
        })();

  return [
    el('h2', undefined, 'Arcade'),
    scopeNote(
      `Les parties par jour comptent les 30 derniers jours. Le meilleur temps, la partie médiane, les morts et les morceaux comptent ${lifetime} (depuis leur première partie).`,
    ),
    ul,
    el('h3', undefined, 'Morts et abandons selon le temps de partie'),
    deaths,
    el('h3', undefined, 'Morceaux les plus meurtriers'),
    pieces,
    scopeNote(`Morts par morceau sous le joueur, sur ${lifetime}. Un clic montre le morceau.`),
  ];
}

/** A piece's name, which opens its picture. */
/**
 * The arcade's deaths by the time into the run: the deaths or their rate (a toggle), drawn for the
 * block's width and again when it changes.
 */
function deathsBlock(v: DeathTimes | null, lifetime: string): HTMLElement {
  const block = el('div', 'arcade-deaths');
  if (!v || v.runs === 0) {
    block.append(
      el(
        'p',
        undefined,
        'Pas encore de données : le jeu note le moment de chaque mort depuis le 18 décembre 2026.',
      ),
    );
    return block;
  }
  let mode: DeathsMode = 'count';
  const toggle = el('div', 'toggle');
  toggle.setAttribute('role', 'group');
  toggle.setAttribute('aria-label', 'Afficher');
  const buttons = (
    [
      ['count', 'Nombre de morts'],
      ['rate', 'Taux de mort'],
    ] as const
  ).map(([m, label]) => {
    const b = el('button', undefined, label);
    b.type = 'button';
    b.addEventListener('click', () => {
      mode = m;
      draw();
    });
    return [m, b] as const;
  });
  toggle.append(...buttons.map(([, b]) => b));
  const holder = el('div');
  const note = el('p', 'note');
  let drawnWidth = -1;
  const draw = () => {
    for (const [m, b] of buttons) b.setAttribute('aria-pressed', String(m === mode));
    drawnWidth = holder.clientWidth;
    holder.replaceChildren(deathsChart(v, mode, drawnWidth));
    note.textContent =
      mode === 'count'
        ? `Morts de chaque cause et abandons (Échap, ✕) par tranche de 15 s de partie, sur ${v.runs} parties (${lifetime}, celles jouées depuis que le jeu note le moment de la mort). Moins de joueurs vont loin : les courbes baissent aussi pour cela, le taux le corrige.`
        : `Parmi les parties encore en cours au début de chaque tranche de 15 s, la part qui y meurt de chaque cause (${v.runs} parties). Le taux n’est tracé que sur au moins ${RATE_MIN_RUNS} parties en cours (sur moins, une mort le fait bondir) : le survol et les valeurs le donnent partout.`;
  };
  // drawn once in the page (a width), then at each change of width only
  new ResizeObserver(() => {
    if (holder.clientWidth > 0 && holder.clientWidth !== drawnWidth) draw();
  }).observe(holder);
  block.append(
    toggle,
    holder,
    note,
    el(
      'p',
      'note',
      'Les traits « ≈ » marquent le moment où le feu entre dans chaque phase sans horloge : le joueur y entre un peu avant, plus tard s’il prend des horloges.',
    ),
  );
  return block;
}

function pieceButton(name: string, tiles: PieceTiles): HTMLButtonElement {
  const b = el('button', 'piece-btn', name);
  b.type = 'button';
  b.addEventListener('click', () =>
    openDialog(name, (width) => {
      const box = el('div', 'piece');
      box.style.width = `${Math.min(width, tiles.width * 40)}px`;
      box.style.aspectRatio = `${tiles.width} / ${tiles.height}`;
      drawPiece(tiles).then(
        (c) => box.append(c),
        () => box.append(el('p', undefined, 'Image indisponible.')),
      );
      return [box, el('p', 'note', 'Le jeu peut aussi poser ce morceau la tête en bas.')];
    }),
  );
  return b;
}

interface Column {
  label: string;
  value: (r: LevelRow) => number | string | null;
  cell: (r: LevelRow) => string;
  warn?: (r: LevelRow) => boolean;
  title: string;
  /** of the master mode: left out of a chapter without it */
  master?: true;
}

const COLUMNS: Column[] = [
  { label: 'Niveau', value: () => null, cell: (r) => r.title, title: 'Niveau' },
  {
    label: 'Finis',
    value: (r) => r.finished,
    cell: (r) => String(r.finished),
    title: 'Joueurs ayant fini le niveau',
  },
  {
    label: 'Essais→1re vict.',
    value: (r) => r.firstWinMedian,
    cell: (r) => num(r.firstWinMedian),
    title: 'Médiane des essais jusqu’à la première victoire',
  },
  {
    label: 'Coups méd.',
    value: (r) => r.movesMedian,
    cell: (r) => num(r.movesMedian),
    title: 'Médiane des meilleurs coups',
  },
  {
    label: 'Or coups',
    value: (r) => r.goldMovesShare,
    cell: (r) => pct(r.goldMovesShare),
    warn: (r) => r.warnMoves,
    title: 'Part des finisseurs dans la limite or (coups)',
  },
  {
    label: 'Temps méd.',
    value: (r) => r.timeMedianS,
    cell: (r) => seconds(r.timeMedianS),
    title: 'Médiane des meilleurs temps',
  },
  {
    label: 'Or temps',
    value: (r) => r.goldTimeShare,
    cell: (r) => pct(r.goldTimeShare),
    warn: (r) => r.warnTime,
    title: 'Part des finisseurs dans la limite or (temps)',
  },
  {
    label: 'Plat.',
    value: (r) => r.platinumShare,
    cell: (r) => pct(r.platinumShare),
    title: 'Part des finisseurs dans la limite platine (coups, tous modes)',
    master: true,
  },
  {
    label: 'GM',
    value: (r) => r.grandMasterShare,
    cell: (r) => pct(r.grandMasterShare),
    title: 'Part des finisseurs avec la médaille grand maître',
    master: true,
  },
];

function chapterTable(
  rows: LevelRow[],
  master: boolean,
  onChart: (r: LevelRow) => void,
): HTMLElement {
  const columns = COLUMNS.filter((c) => master || !c.master);
  const wrap = el('div', 'table-wrap');
  const table = el('table');
  const head = el('tr');
  const body = el('tbody');
  let sorted: { col: number; dir: 1 | -1 } | null = null;

  const paint = () => {
    let list = rows;
    if (sorted) {
      const { col, dir } = sorted;
      const value = columns[col]!.value;
      list = [...rows].sort((a, b) => {
        const x = value(a);
        const y = value(b);
        // the levels without a value stay last, whatever the direction
        if (x === null || y === null) return x === y ? 0 : x === null ? 1 : -1;
        return (x < y ? -1 : x > y ? 1 : 0) * dir;
      });
    }
    body.replaceChildren(
      ...list.map((r) => {
        const tr = el('tr');
        columns.forEach((c, i) => {
          const text = c.cell(r);
          const td = el('td', undefined, c.warn?.(r) ? `⚠ ${text}` : text);
          if (c.warn?.(r)) td.classList.add('warn');
          else if (i > 0 && c.value(r) === null) td.classList.add('none');
          if (i === 0 && r.finished > 0)
            td.append(chartButton(`Répartition – ${r.title}`, () => onChart(r)));
          if (i === 0 && r.fewData) td.append(el('span', 'few', 'peu de données'));
          tr.append(td);
        });
        return tr;
      }),
    );
    [...head.children].forEach((th, i) => {
      if (sorted?.col === i)
        th.setAttribute('aria-sort', sorted.dir === 1 ? 'ascending' : 'descending');
      else th.removeAttribute('aria-sort');
    });
  };

  columns.forEach((c, i) => {
    const th = el('th', undefined, c.label);
    th.title = c.title;
    th.addEventListener('click', () => {
      sorted = sorted?.col === i ? { col: i, dir: sorted.dir === 1 ? -1 : 1 } : { col: i, dir: 1 };
      paint();
    });
    head.append(th);
  });
  const thead = el('thead');
  thead.append(head);
  table.append(thead, body);
  wrap.append(table);
  paint();
  return wrap;
}

function show(agg: StatsAggregates): void {
  root.replaceChildren(el('h1', undefined, 'Statistiques'));
  root.append(el('h2', undefined, 'Joueurs'), counts(agg));
  root.append(el('h2', undefined, 'Avancement'), chapterBars(agg));
  const settings = settingsBlock(agg);
  if (settings) root.append(el('h2', undefined, 'Réglages'), settings);
  const arcade = arcadeSection(agg);
  if (arcade) root.append(...arcade);
  for (const chapter of chapters) {
    const master = chapter.masterMode !== false;
    const onChart = (r: LevelRow) =>
      openCharts(agg.levels[r.id]!, levelById(r.id), r.title, master);
    root.append(
      el('h2', undefined, chapter.name.fr),
      chapterTable(levelRows(agg, chapter, levelById), master, onChart),
    );
  }
  root.append(
    el(
      'p',
      'note',
      '⚠ : moins de 15 % des finisseurs ont l’or. Les parts sont calculées contre les seuils actuels. Les temps sont arrondis au dixième, comptés sans indulgence (jamais d’or en trop).',
    ),
  );
}

/** The body is usable as aggregates: the fields the page reads exist. */
function isAggregates(x: unknown): x is StatsAggregates {
  const a = x as Partial<StatsAggregates> | null;
  return (
    typeof a === 'object' &&
    a !== null &&
    typeof a.players === 'object' &&
    a.players !== null &&
    typeof a.levels === 'object' &&
    a.levels !== null &&
    Array.isArray(a.chapters)
  );
}

async function main(): Promise<void> {
  const key = import.meta.env.VITE_STATS_KEY;
  if (!key) return say('Aucune clé : cette version n’a pas de VITE_STATS_KEY.');
  const r = await fetchStatsResult(key);
  if (r.status === 'unauthorized') return say('La clé est refusée (401) : elle est fausse.');
  if (r.status === 'offline') return say('Hors ligne : les statistiques sont injoignables.');
  if (!isAggregates(r.data)) return say('Réponse inattendue du serveur.');
  show(r.data);
}

void main();
