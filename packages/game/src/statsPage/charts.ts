import { resolveThresholds, type LevelData } from '@puzzlecave/core';
import {
  ARCADE_BUCKET_MS,
  ARCADE_BUCKETS,
  arcadeBucket,
  binHistogram,
  minSec,
  displayCap,
  goldTimeByForm,
  goldTimeLimitDs,
  LAUNCH_BUCKETS,
  median,
  PLAY_BUCKETS,
  shareAtMost,
  type Forms,
  type Histogram,
  type StatsAggregates,
} from './compute';

// A level's distribution charts, in a dialog: one histogram per chart (one series, one colour;
// the players' days, play time and arcade best: a colour per device form), the thresholds as dashed markers at their exact place on a linear scale.

type LevelStats = StatsAggregates['levels'][string];

const NS = 'http://www.w3.org/2000/svg';

function svg<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Record<string, string | number>,
  cls?: string,
): SVGElementTagNameMap[K] {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  if (cls) e.setAttribute('class', cls);
  return e;
}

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

const fr = (x: number, digits = 1) => x.toLocaleString('fr-FR', { maximumFractionDigits: digits });
const pct = (x: number | null) => (x === null ? '–' : `${Math.round(x * 100)} %`);
/** French: the singular for 0 and 1 */
export const plural = (n: number, one: string, many: string) => `${n} ${n <= 1 ? one : many}`;
const players = (n: number) => plural(n, 'joueur', 'joueurs');
/** tenths of a second, in seconds */
const ds = (v: number) => fr(v / 10);

/** A threshold, at a position of the scale (where value v takes [v, v + 1)). */
interface Marker {
  x: number;
  label: string;
}

/** A part of every bar, in its own colour. */
interface Series {
  name: string;
  /** the colour's class (style.css), of the segments and the legend */
  cls: string;
  h: Histogram;
}

interface ChartSpec {
  title: string;
  h: Histogram;
  /** the smallest bin (5 tenths: half a second) */
  minStep: number;
  /** a bin edge falls there */
  anchor: number;
  markers: Marker[];
  /** the values lo to hi, for the tooltip and the table */
  range: (lo: number, hi: number) => string;
  /** the overflow bin's axis label (values from `from` up) */
  overLabel: (from: number) => string;
  /** discrete values (ticks at the middle of a value) or tenths (ticks at whole seconds) */
  time: boolean;
  summary: string;
  /** values the bins cover even without data (default: from the markers) */
  extent?: [number, number];
  /** a value's axis label (default: the value); every value gets one when it fits, and its own bar */
  tick?: (v: number) => string;
  /** without data: this text in place of the chart */
  empty?: string;
  /** what a bar counts, with its number (default: players) */
  unit?: (n: number) => string;
  /** the bars split, stacked from the bottom in this order (their sum is `h`) */
  series?: Series[];
  /** a second line under the summary */
  more?: string;
  /** wider than the screen, it opens on its end (the latest days) */
  fromEnd?: true;
}

/** The markers, those at the same place merged into one label. */
function markers(list: (Marker | null)[]): Marker[] {
  const out: Marker[] = [];
  for (const m of list) {
    if (!m) continue;
    const same = out.find((o) => o.x === m.x);
    if (same) same.label += ', ' + m.label;
    else out.push({ ...m });
  }
  return out.sort((a, b) => a.x - b.x);
}

/**
 * The specs of a level's charts, those without data left out but the first-win one. `master`: its
 * chapter has the master mode (no platinum limit nor master chart without it).
 */
export function chartSpecs(s: LevelStats, level: LevelData, master = true): ChartSpec[] {
  const th = resolveThresholds(level.thresholds);
  const specs: ChartSpec[] = [];
  const total = (h: Histogram) => h.reduce((n, [, c]) => n + c, 0);
  const moves = (lo: number, hi: number) =>
    lo === hi ? plural(lo, 'coup', 'coups') : `${lo}–${hi} coups`;
  // a move threshold t: the values up to t qualify, the marker ends the slot of t
  const movesMark = (t: number | undefined, label: string) =>
    t === undefined ? null : { x: t + 1, label };

  if (s.moves.length > 0) {
    const m = th.moves;
    specs.push({
      title: 'Meilleurs coups (tous modes)',
      h: s.moves,
      minStep: 1,
      anchor: m ? m.gold + 1 : 0,
      markers: markers([
        master ? movesMark(th.grandMasterMoves, 'platine') : null,
        movesMark(m?.gold, 'or'),
        movesMark(m?.silver, 'argent'),
        movesMark(m?.bronze, 'bronze'),
      ]),
      range: moves,
      overLabel: (from) => `≥ ${from}`,
      time: false,
      summary: [
        players(total(s.moves)),
        `médiane ${plural(median(s.moves)!, 'coup', 'coups')}`,
        m && `${pct(shareAtMost(s.moves, m.gold))} dans la limite or`,
      ]
        .filter(Boolean)
        .join(' · '),
    });
  }

  if (s.timeDs.length > 0) {
    const t = th.time;
    const goldForms = t ? goldTimeByForm(s.timeDsForms, t.gold) : '';
    const mark = (v: number | undefined, label: string) =>
      v === undefined ? null : { x: Math.round(v * 10), label };
    specs.push({
      title: 'Meilleur temps (s)',
      h: s.timeDs,
      minStep: 5,
      // a bin starts at the gold time: the gold marker never cuts a bar
      anchor: t ? Math.round(t.gold * 10) : 0,
      markers: markers([mark(t?.gold, 'or'), mark(t?.silver, 'argent'), mark(t?.bronze, 'bronze')]),
      range: (lo, hi) => `${ds(lo)}–${ds(hi)} s`,
      overLabel: (from) => `≥ ${ds(from)}`,
      time: true,
      summary: [
        players(total(s.timeDs)),
        `médiane ${ds(median(s.timeDs)!)} s`,
        t && `${pct(shareAtMost(s.timeDs, goldTimeLimitDs(t.gold)))} dans la limite or`,
      ]
        .filter(Boolean)
        .join(' · '),
      ...(goldForms ? { more: `Dans la limite or : ${goldForms}` } : {}),
      ...(s.timeDsForms ? { series: histogramSeries(s.timeDsForms) } : {}),
    });
  }

  if (master && s.masterMoves.length > 0) {
    specs.push({
      title: 'Coups en mode maître',
      h: s.masterMoves,
      minStep: 1,
      anchor: th.masterMoves !== undefined ? th.masterMoves + 1 : 0,
      markers: markers([
        movesMark(th.grandMasterMoves, 'grand maître'),
        movesMark(th.masterMoves, 'maître'),
      ]),
      range: moves,
      overLabel: (from) => `≥ ${from}`,
      time: false,
      summary: [
        players(total(s.masterMoves)),
        `médiane ${plural(median(s.masterMoves)!, 'coup', 'coups')}`,
        th.masterMoves !== undefined &&
          `${pct(shareAtMost(s.masterMoves, th.masterMoves))} dans la limite maître`,
      ]
        .filter(Boolean)
        .join(' · '),
    });
  }

  // shown even without data: it is only counted since version 1.1.3
  const hasFirstWin = s.firstWin.length > 0;
  specs.push({
    title: 'Essais avant la 1re victoire',
    h: s.firstWin,
    minStep: 1,
    anchor: 1,
    markers: [],
    range: (lo, hi) => (lo === hi ? plural(lo, 'essai', 'essais') : `${lo}–${hi} essais`),
    overLabel: (from) => `≥ ${from}`,
    time: false,
    summary: hasFirstWin
      ? [
          players(total(s.firstWin)),
          `médiane ${plural(median(s.firstWin)!, 'essai', 'essais')}`,
          `${pct(shareAtMost(s.firstWin, 1))} du premier coup`,
        ].join(' · ')
      : '',
    empty: hasFirstWin
      ? undefined
      : 'Pas encore de données : comptée pour les niveaux gagnés pour la première fois depuis la version 1.1.3.',
  });
  return specs;
}

/** The segments of the bar of the values lo to hi, the empty ones left out. */
export function stackParts(
  series: Series[] | undefined,
  lo: number,
  hi: number,
): { name: string; cls: string; count: number }[] {
  return (series ?? [])
    .map(({ name, cls, h }) => ({
      name,
      cls,
      count: h.reduce((s, [v, c]) => (v >= lo && v <= hi ? s + c : s), 0),
    }))
    .filter((p) => p.count > 0);
}

const FORM_SERIES = [
  { key: 'touch', name: 'tactile' },
  { key: 'desktop', name: 'desktop' },
  { key: 'unknown', name: 'inconnu' },
] as const;

/** The series of histograms by device form, the unknown one only when it has something. */
function histogramSeries(f: Forms<Histogram>): Series[] {
  return FORM_SERIES.map(({ key, name }) => ({ name, cls: `form-${key}`, h: f[key] })).filter(
    (s) => s.name !== 'inconnu' || s.h.some(([, c]) => c > 0),
  );
}

/** The same from counts per bar (`size` of them); undefined when the aggregates lack them. */
function formSeries(f: Forms<number[]> | undefined, size: number): Series[] | undefined {
  if (!f || FORM_SERIES.some(({ key }) => !Array.isArray(f[key]) || f[key].length !== size))
    return undefined;
  const h = (counts: number[]) => counts.map((c, i): [number, number] => [i, c]);
  return histogramSeries({ touch: h(f.touch), desktop: h(f.desktop), unknown: h(f.unknown) });
}

/**
 * The chart of the launches or the play time of the players active in 30 days: one bar per
 * bucket (the value is the bucket's index); null when the aggregates lack it (an older Worker).
 */
export function histogramSpec(agg: StatsAggregates, kind: 'launches' | 'play'): ChartSpec | null {
  const counts = kind === 'launches' ? agg.launchesHist : agg.playHist;
  const labels: readonly string[] = kind === 'launches' ? LAUNCH_BUCKETS : PLAY_BUCKETS;
  if (!Array.isArray(counts) || counts.length !== labels.length) return null;
  const n = counts.reduce((s, c) => s + c, 0);
  const label = (i: number) =>
    kind === 'launches'
      ? `${labels[i]} ${i === 0 ? 'lancement' : 'lancements'}`
      : (labels[i] ?? '');
  const median =
    kind === 'launches'
      ? agg.medianLaunches === null
        ? null
        : plural(agg.medianLaunches, 'lancement', 'lancements')
      : agg.medianPlayMs === null
        ? null
        : `${Math.round(agg.medianPlayMs / 60000)} min`;
  const series = kind === 'play' ? formSeries(agg.playHistForms, PLAY_BUCKETS.length) : undefined;
  return {
    title: kind === 'launches' ? 'Lancements (actifs 30 j)' : 'Temps de jeu (actifs 30 j)',
    h: counts.map((c, i): [number, number] => [i, c]),
    minStep: 1,
    anchor: 0,
    markers: [],
    range: label,
    overLabel: () => '',
    time: false,
    summary: [players(n), median && `médiane ${median}`].filter(Boolean).join(' · '),
    extent: [0, labels.length - 1],
    tick: (i) => labels[i] ?? '',
    ...(series ? { series } : {}),
  };
}

const MONTHS = [
  'janv.',
  'févr.',
  'mars',
  'avr.',
  'mai',
  'juin',
  'juil.',
  'août',
  'sept.',
  'oct.',
  'nov.',
  'déc.',
] as const;

/** A UTC day (YYYY-MM-DD) as its short French date: "9 déc.". */
function shortDay(day: string): [day: number, month: string] {
  const [, m, d] = day.split('-').map(Number);
  return [d ?? 0, MONTHS[(m ?? 1) - 1] ?? ''];
}

/**
 * The chart of the players active each day of the last 30 (the value is the day's index, oldest
 * first); null when the aggregates lack it (an older Worker).
 */
export function activeDaysSpec(agg: StatsAggregates): ChartSpec | null {
  const days = agg.activeDays;
  if (!Array.isArray(days) || days.length === 0) return null;
  const label = (i: number) => {
    const day = days[i]?.[0];
    if (day === undefined) return '';
    const [d, m] = shortDay(day);
    return `${d} ${m}`;
  };
  const series = formSeries(agg.activeDaysForms, days.length);
  const counts = days.map(([, c]) => c);
  const today = counts.at(-1) ?? 0;
  return {
    title: 'Joueurs actifs par jour',
    h: counts.map((c, i): [number, number] => [i, c]),
    minStep: 1,
    anchor: 0,
    markers: [],
    range: label,
    overLabel: () => '',
    time: false,
    summary: [`max ${players(Math.max(...counts))} par jour`, `aujourd’hui ${players(today)}`].join(
      ' · ',
    ),
    extent: [0, days.length - 1],
    tick: label,
    fromEnd: true,
    ...(series ? { series } : {}),
  };
}

/**
 * The chart of the arcade players by their best run: one bar per 15 s bucket (the value is the
 * bucket's index), up to the last bucket someone reached.
 */
export function arcadeBestSpec(a: NonNullable<StatsAggregates['arcade']>): ChartSpec {
  const series = formSeries(a.bestForms, a.best.length);
  return {
    ...bucketSpec('Meilleure partie des joueurs (actifs 30 j)', a.best, players(a.players)),
    ...(series ? { series } : {}),
  };
}

/** The chart of the arcade runs by their duration; null when the aggregates lack it. */
export function arcadeDurationsSpec(a: NonNullable<StatsAggregates['arcade']>): ChartSpec | null {
  if (!a.durations) return null;
  const unit = (n: number) => plural(n, 'partie', 'parties');
  const n = a.durations.reduce((s, c) => s + c, 0);
  const median = a.medianMs === null ? '' : arcadeBucket(a.medianMs / ARCADE_BUCKET_MS).range;
  const summary = [unit(n), median && `médiane ${median}`].filter(Boolean).join(' · ');
  const series = formSeries(a.durationsForms, a.durations.length);
  return {
    ...bucketSpec('Durée des parties (actifs 30 j)', a.durations, summary),
    unit,
    ...(series ? { series } : {}),
  };
}

/** A chart of counts per 15 s bucket. */
function bucketSpec(title: string, counts: number[], summary: string): ChartSpec {
  const h = counts.map((c, i): [number, number] => [i, c]).filter(([, c]) => c > 0);
  const last = h.at(-1)?.[0] ?? 0;
  return {
    title,
    h,
    minStep: 1,
    anchor: 0,
    markers: [],
    range: (i) => arcadeBucket(i).range,
    overLabel: () => '',
    time: false,
    summary,
    extent: [0, last],
    tick: (i) => arcadeBucket(i).tick,
    empty: h.length === 0 ? 'Pas encore de partie.' : undefined,
  };
}

/** The chart of the arcade runs each day of the last 30 (the value is the day's index). */
export function arcadeRunsSpec(a: NonNullable<StatsAggregates['arcade']>): ChartSpec {
  const days = a.runsByDay;
  const label = (i: number) => {
    const day = days[i]?.day;
    if (day === undefined) return '';
    const [d, m] = shortDay(day);
    return `${d} ${m}`;
  };
  const runs = (n: number) => plural(n, 'partie', 'parties');
  return {
    title: 'Parties par jour',
    h: days.map((d, i): [number, number] => [i, d.runs]),
    minStep: 1,
    anchor: 0,
    markers: [],
    range: label,
    overLabel: () => '',
    time: false,
    summary: runs(days.reduce((s, d) => s + d.runs, 0)),
    extent: [0, Math.max(0, days.length - 1)],
    tick: label,
    fromEnd: true,
    unit: runs,
  };
}

/** The smallest 1-2-5 step from `min` up that cuts `span` into at most `count` parts. */
function niceStep(span: number, count: number, min = 1): number {
  for (let p = 1; ; p *= 10) {
    for (const m of [1, 2, 5])
      if (m * p >= min && span / (m * p) <= Math.max(1, count)) return m * p;
  }
}

const PLOT_H = 140;
const ROW_H = 14;
const LEFT = 34;
const RIGHT = 10;
const BOTTOM = 22;
/** the room of the overflow bin, apart from the scale */
const OVER_W = 40;
/** the least room of a bar, and the width of the dialog on a wide screen */
const BAR_W = 12;
const WIDE = 700;
/** the average width of a character of the 11px labels */
const CHAR_W = 6.2;

/** One chart: title, SVG histogram, summary line and a table of its values. */
function chart(spec: ChartSpec, width: number, tip: HTMLElement): HTMLElement {
  const fig = el('figure', 'chart');
  fig.append(el('figcaption', undefined, spec.title));
  if (spec.empty !== undefined) {
    fig.append(el('p', 'chart-sum', spec.empty));
    return fig;
  }

  if (spec.series) {
    const legend = el('p', 'legend');
    for (const s of spec.series) {
      const key = el('span', 'key');
      key.append(el('i', `swatch ${s.cls}`), document.createTextNode(s.name));
      legend.append(key);
    }
    fig.append(legend);
  }

  const extent: [number, number] | undefined =
    spec.extent ??
    (spec.markers.length > 0 ? [spec.markers[0]!.x - 1, spec.markers.at(-1)!.x] : undefined);
  const cap = displayCap(spec.h, extent?.[1] ?? -Infinity);
  const sides = LEFT + RIGHT + (cap === undefined ? 0 : OVER_W);
  const b = binHistogram(spec.h, {
    // the same bars on every screen: as many as a wide one takes (named values: one each)
    maxBins: spec.tick ? Infinity : Math.floor((Math.max(WIDE, width) - sides) / BAR_W),
    minStep: spec.minStep,
    anchor: spec.anchor,
    extent,
    cap,
  });
  // wider than a narrow screen: the chart scrolls sideways
  const W = Math.max(260, width, sides + b.bins.length * BAR_W);
  const plotW = W - sides;
  const u0 = b.bins[0]!.lo;
  const u1 = b.bins.at(-1)!.hi + 1;
  const px = plotW / (u1 - u0);
  const x = (u: number) => LEFT + (u - u0) * px;

  // the marker labels, in rows so that none overlaps another
  const rows: number[] = [];
  const labels = spec.markers.map((m) => {
    const w = m.label.length * CHAR_W + 8;
    const cx = Math.min(Math.max(x(m.x), LEFT + w / 2), LEFT + plotW - w / 2);
    let row = rows.findIndex((end) => end <= cx - w / 2);
    if (row < 0) row = rows.length;
    rows[row] = cx + w / 2;
    return { ...m, cx, row };
  });
  const top = 6 + rows.length * ROW_H;
  const base = top + PLOT_H;
  const H = base + BOTTOM;

  const peak = Math.max(1, ...b.bins.map((x) => x.count), b.over?.count ?? 0);
  const yStep = niceStep(peak, 4);
  const yMax = Math.ceil(peak / yStep) * yStep;
  const y = (c: number) => base - (c / yMax) * PLOT_H;

  const root = svg('svg', { width: W, height: H, viewBox: `0 0 ${W} ${H}`, role: 'img' });
  root.setAttribute('aria-label', `${spec.title} : ${spec.summary}`);

  // gridlines and the count axis, which stays in sight when the chart scrolls
  const scale = svg('g', {});
  scale.append(svg('rect', { x: 0, y: 0, width: LEFT - 2, height: base + 4 }, 'scale-back'));
  for (let c = yStep; c <= yMax; c += yStep) {
    root.append(svg('line', { x1: LEFT, x2: W - RIGHT, y1: y(c), y2: y(c) }, 'grid'));
    const t = svg('text', { x: LEFT - 6, y: y(c) + 4, 'text-anchor': 'end' }, 'tick');
    t.textContent = String(c);
    scale.append(t);
  }

  // the value axis: whole values (at their middle) or whole seconds
  const span = (u1 - u0) / (spec.time ? 10 : 1);
  let tStep = niceStep(span, Math.floor(plotW / 44)) * (spec.time ? 10 : 1);
  if (spec.tick) {
    // named values: every one, or every other… so that the widest label fits its room
    const widest = Math.max(...b.bins.map((bin) => spec.tick!(bin.lo).length)) * CHAR_W + 6;
    tStep = Math.max(1, Math.ceil(widest / px));
  }
  const offset = spec.time ? 0 : 0.5;
  // (not under the overflow bin's label)
  const lastX = LEFT + plotW - (b.over ? 14 : 0);
  for (let v = Math.ceil(u0 / tStep) * tStep; x(v + offset) <= lastX; v += tStep) {
    const t = svg('text', { x: x(v + offset), y: base + 15, 'text-anchor': 'middle' }, 'tick');
    t.textContent = spec.tick ? spec.tick(v) : spec.time ? fr(v / 10) : String(v);
    root.append(t);
  }

  // the bars: a discrete value is a thin column, a range of values fills its range
  const bars: { lo: number; hi: number; count: number; x0: number; x1: number; label: string }[] =
    b.bins.map((bin) => ({
      ...bin,
      x0: x(bin.lo),
      x1: x(bin.hi + 1),
      label: spec.range(bin.lo, bin.hi),
    }));
  if (b.over) {
    const x0 = LEFT + plotW + 8;
    bars.push({
      lo: b.over.from,
      hi: Infinity,
      count: b.over.count,
      x0,
      x1: x0 + OVER_W - 8,
      label: `${spec.overLabel(b.over.from)}${spec.time ? ' s' : ''}`,
    });
    const t = svg(
      'text',
      { x: x0 + (OVER_W - 8) / 2, y: base + 15, 'text-anchor': 'middle' },
      'tick',
    );
    t.textContent = spec.overLabel(b.over.from);
    root.append(t);
  }
  const marks = svg('g', {});
  const hits = svg('g', {});
  for (const bar of bars) {
    const slot = bar.x1 - bar.x0;
    const w = Math.max(1, b.step === 1 || bar.hi === Infinity ? Math.min(24, slot - 2) : slot - 2);
    const left = bar.x0 + (slot - w) / 2;
    /** A mark from the count `from` up to `to`: rounded at the bar's end, square elsewhere. */
    const draw = (from: number, to: number, cls: string): SVGPathElement => {
      const [b, t] = [y(from), y(to)];
      const r = to === bar.count ? Math.min(4, w / 2, b - t) : 0;
      const mark = svg(
        'path',
        {
          d: `M${left},${b}V${t + r}Q${left},${t} ${left + r},${t}H${left + w - r}Q${left + w},${t} ${left + w},${t + r}V${b}Z`,
        },
        cls,
      );
      marks.append(mark);
      return mark;
    };
    // what a pointer can hit, the last on top: the whole column of the bin, then its segments
    const targets: { name?: string; count: number; y0: number; y1: number; on: Element[] }[] = [];
    const parts = stackParts(spec.series, bar.lo, bar.hi);
    let from = 0;
    for (const p of parts) {
      const to = from + p.count;
      const on = [draw(from, to, `bar ${p.cls}`)];
      targets.push({ name: p.name, count: p.count, y0: y(to), y1: y(from), on });
      from = to;
    }
    const whole = parts.length > 0 ? targets.flatMap((t) => t.on) : [];
    if (parts.length === 0 && bar.count > 0) whole.push(draw(0, bar.count, 'bar'));
    targets.unshift({ count: bar.count, y0: top, y1: base, on: whole });
    for (const target of targets) {
      const hit = svg(
        'rect',
        { x: bar.x0, y: target.y0, width: slot, height: target.y1 - target.y0 },
        'hit',
      );
      const text = `${bar.label}${target.name ? `, ${target.name}` : ''} : `;
      const show = () => {
        hideTip(tip);
        for (const mark of target.on) mark.classList.add('hot');
        const strong = el('b', undefined, (spec.unit ?? players)(target.count));
        tip.replaceChildren(document.createTextNode(text), strong);
        // the one tooltip moves into the hovered chart, placed above the bar
        fig.append(tip);
        tip.hidden = false;
        const box = fig.getBoundingClientRect();
        const plot = root.getBoundingClientRect();
        const cx = plot.left - box.left + (bar.x0 + bar.x1) / 2;
        const left = Math.max(0, Math.min(cx - tip.offsetWidth / 2, box.width - tip.offsetWidth));
        tip.style.left = `${left}px`;
        tip.style.top = `${plot.top - box.top + y(bar.count) - tip.offsetHeight - 6}px`;
      };
      // a mouse shows the bar while over it; a touch shows it from the tap until a tap elsewhere
      // (a touch leaves the bar as soon as the finger lifts)
      hit.addEventListener('pointerenter', (e) => {
        if (e.pointerType !== 'touch') show();
      });
      hit.addEventListener('pointerdown', show);
      hit.addEventListener('pointerleave', (e) => {
        if (e.pointerType !== 'touch') hideTip(tip);
      });
      // a long press neither opens the context menu nor selects
      hit.addEventListener('contextmenu', (e) => e.preventDefault());
      hits.append(hit);
    }
  }
  root.append(svg('line', { x1: LEFT, x2: W - RIGHT, y1: base + 0.5, y2: base + 0.5 }, 'axis'));
  root.append(marks);

  // the thresholds
  // the lines below every label; the labels in rows, the first row nearest the plot
  for (const m of labels) {
    const at = Math.round(x(m.x)) + 0.5;
    root.append(svg('line', { x1: at, x2: at, y1: top, y2: base }, 'marker'));
    const t = svg(
      'text',
      { x: m.cx, y: top - 4 - m.row * ROW_H, 'text-anchor': 'middle' },
      'marker-label',
    );
    t.textContent = m.label;
    root.append(t);
  }
  root.append(hits, scale);
  const scroll = el('div', `chart-scroll${spec.fromEnd ? ' from-end' : ''}`);
  scroll.append(root);
  scroll.addEventListener('scroll', () => {
    hideTip(tip);
    scale.setAttribute('transform', `translate(${scroll.scrollLeft})`);
  });
  fig.append(scroll, el('p', 'chart-sum', spec.summary));
  if (spec.more) fig.append(el('p', 'chart-sum', spec.more));

  // the values, without hovering
  const details = el('details');
  details.append(el('summary', undefined, 'Valeurs'));
  const table = el('table', 'values');
  for (const bar of bars) {
    if (bar.count === 0) continue;
    const tr = el('tr');
    const parts = stackParts(spec.series, bar.lo, bar.hi)
      .map((p) => `${p.name} ${p.count}`)
      .join(' · ');
    const total = (spec.unit ?? players)(bar.count);
    tr.append(
      el('td', undefined, bar.label),
      el('td', undefined, parts ? `${total} (${parts})` : total),
    );
    table.append(tr);
  }
  details.append(table);
  fig.append(details);
  return fig;
}

/** Hides the tooltip and unhighlights its bar. */
function hideTip(tip: HTMLElement): void {
  tip.hidden = true;
  tip
    .closest('dialog')
    ?.querySelectorAll('.chart .bar.hot')
    .forEach((m) => m.classList.remove('hot'));
}

/** What the dialog shows, drawn for the body's width (the charts share the one tooltip). */
type Content = (width: number, tip: HTMLElement) => Node[];

let dialog: HTMLDialogElement | null = null;
let current: Content | null = null;
/** the body's width at the last render */
let renderedWidth = -1;

function render(): void {
  if (!dialog || !current) return;
  const body = dialog.querySelector<HTMLElement>('.charts-body')!;
  const tip = dialog.querySelector<HTMLElement>('.tip')!;
  hideTip(tip);
  body.replaceChildren();
  dialog.append(tip);
  const width = body.clientWidth;
  renderedWidth = width;
  body.append(...current(width, tip));
  for (const s of body.querySelectorAll('.chart-scroll.from-end')) s.scrollLeft = s.scrollWidth;
}

function ensureDialog(): HTMLDialogElement {
  if (dialog) return dialog;
  const d = el('dialog', 'charts');
  d.setAttribute('aria-labelledby', 'charts-title');
  const header = el('header');
  const h = el('h2');
  h.id = 'charts-title';
  const close = el('button', 'close', '×');
  close.type = 'button';
  close.setAttribute('aria-label', 'Fermer');
  close.addEventListener('click', () => d.close());
  header.append(h, close);
  const tip = el('div', 'tip');
  tip.hidden = true;
  tip.setAttribute('role', 'tooltip');
  d.append(header, el('div', 'charts-body'), tip);
  // a click on the backdrop (the dialog itself, outside its content) closes it
  d.addEventListener('click', (e) => {
    if (e.target === d) d.close();
  });
  // a tap outside the bars hides the tooltip a tap showed
  d.addEventListener('pointerdown', (e) => {
    if (!(e.target instanceof Element && e.target.closest('.hit'))) hideTip(tip);
  });
  d.addEventListener('close', () => {
    current = null;
  });
  // only a change of width redraws (a phone's toolbar showing or hiding changes the height)
  window.addEventListener('resize', () => {
    if (d.open && d.querySelector<HTMLElement>('.charts-body')!.clientWidth !== renderedWidth) {
      render();
    }
  });
  document.body.append(d);
  dialog = d;
  return d;
}

/** Opens the dialog on some content (in place of the one shown, if any). */
export function openDialog(title: string, content: Content): void {
  const d = ensureDialog();
  current = content;
  d.querySelector('h2')!.textContent = title;
  if (!d.open) d.showModal();
  render();
}

/** Opens the dialog on a level's charts. */
export function openCharts(
  stats: LevelStats,
  level: LevelData,
  title: string,
  master: boolean,
): void {
  // (never empty: the first-win section is always there)
  openDialog(title, (width, tip) =>
    chartSpecs(stats, level, master).map((spec) => chart(spec, width, tip)),
  );
}

/** Opens the dialog on one chart (a histogram of the players), with a note under it. */
export function openChart(title: string, spec: ChartSpec, note?: string): void {
  openDialog(title, (width, tip) => [
    chart(spec, width, tip),
    ...(note === undefined ? [] : [el('p', 'note', note)]),
  ]);
}

/** The small chart icon of a level row's button (three columns, in the text colour). */
export function chartIcon(): SVGSVGElement {
  const icon = svg('svg', { width: 14, height: 14, viewBox: '0 0 14 14', 'aria-hidden': 'true' });
  for (const [x, h] of [
    [1, 6],
    [5.5, 11],
    [10, 8],
  ] as const) {
    icon.append(svg('rect', { x, y: 13 - h, width: 3, height: h, rx: 1, fill: 'currentColor' }));
  }
  return icon;
}
