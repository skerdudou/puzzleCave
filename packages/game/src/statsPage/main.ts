import { chapters, levelById } from '../levels';
import { fetchStatsResult } from '../stats/api';
import { chartIcon, histogramSpec, openChart, openCharts, openDialog } from './charts';
import {
  DETAIL_SETTINGS,
  levelRows,
  settingRows,
  settingsBase,
  SUMMARY_SETTINGS,
  type LevelRow,
  type SettingRow,
  type StatsAggregates,
} from './compute';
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
    chart?: [string, ReturnType<typeof histogramSpec>],
  ) => {
    const li = el('li');
    const b = el('b', undefined, value);
    // the histogram, when the Worker gave it (a result cached by an older one has none)
    const [title, spec] = chart ?? [];
    if (title && spec)
      b.append(chartButton(`Répartition – ${title}`, () => openChart(title, spec)));
    li.append(b, el('span', undefined, label));
    ul.append(li);
  };
  add(String(agg.players.active7), 'actifs sur 7 jours');
  add(String(agg.players.active30), 'actifs sur 30 jours');
  add(String(agg.players.total), 'joueurs au total');
  add(num(agg.medianLaunches), 'lancements (médiane, actifs 30 j)', [
    'Lancements',
    histogramSpec(agg, 'launches'),
  ]);
  add(minutes(agg.medianPlayMs), 'temps de jeu (médiane, actifs 30 j)', [
    'Temps de jeu',
    histogramSpec(agg, 'play'),
  ]);
  return ul;
}

/** The settings' rows: each value's share, the largest first; "(sur N)" when the base is not `base`. */
function settingList(rows: SettingRow[], base: number): HTMLElement {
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
    if (r.base !== base) dd.append(el('span', 'base', `(sur ${r.base})`));
    dl.append(el('dt', undefined, r.name), dd);
  }
  return dl;
}

/** The compact settings block, or null when the aggregates have no settings (older Worker). */
function settingsBlock(agg: StatsAggregates): HTMLElement | null {
  const rows = settingRows(agg.settings, SUMMARY_SETTINGS);
  const details = settingRows(agg.settings, DETAIL_SETTINGS);
  if (!rows || !details) return null;
  const base = settingsBase(agg.settings);
  const note = () =>
    el(
      'p',
      'note',
      `${base} des ${agg.players.active30} joueurs actifs sur 30 jours envoient leurs réglages (le dernier envoi de chacun).`,
    );
  const box = el('div');
  box.append(settingList(rows, base));
  if (details.length > 0) {
    const more = el('button', 'details-btn', 'Détails');
    more.type = 'button';
    more.addEventListener('click', () =>
      openDialog('Réglages : détails', () => [settingList(details, base), note()]),
    );
    box.append(more);
  }
  box.append(note());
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

interface Column {
  label: string;
  value: (r: LevelRow) => number | string | null;
  cell: (r: LevelRow) => string;
  warn?: (r: LevelRow) => boolean;
  title: string;
}

const columns: Column[] = [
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
  },
  {
    label: 'GM',
    value: (r) => r.grandMasterShare,
    cell: (r) => pct(r.grandMasterShare),
    title: 'Part des finisseurs avec la médaille grand maître',
  },
];

function chapterTable(rows: LevelRow[], onChart: (r: LevelRow) => void): HTMLElement {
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
  for (const chapter of chapters) {
    const onChart = (r: LevelRow) => openCharts(agg.levels[r.id]!, levelById(r.id), r.title);
    root.append(
      el('h2', undefined, chapter.name.fr),
      chapterTable(levelRows(agg, chapter, levelById), onChart),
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
