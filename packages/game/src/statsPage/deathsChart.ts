import { ARCADE_BUCKET_MS, arcadeBucket, RATE_MIN_RUNS, type DeathTimes } from './compute';

// The arcade's deaths by the time into the run: a line per cause over the 15 s buckets, the deaths
// or their rate among the runs still going, the fire's entry into each phase as dashed marks.
// Drawn on the page itself (not in the charts' dialog), redrawn at a toggle or a new width.

export type DeathsMode = 'count' | 'rate';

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

const pct = (x: number) => `${Math.round(x * 100)} %`;
const runs = (n: number) => `${n} ${n <= 1 ? 'partie' : 'parties'}`;

/** The y scale's step: the smallest 1-2-5 one that cuts `max` into at most 4 parts. */
function step(max: number, min: number): number {
  for (let p = min; ; p *= 10) for (const m of [1, 2, 5]) if (max / (m * p) <= 4) return m * p;
}

const PLOT_H = 160;
const LEFT = 38;
const RIGHT = 12;
const BOTTOM = 22;
/** the row of a phase's label above the plot */
const ROW_H = 14;
const CHAR_W = 6.2;

/** The chart of `v` in `mode`, `width` wide; its own tooltip inside. */
export function deathsChart(v: DeathTimes, mode: DeathsMode, width: number): HTMLElement {
  const fig = el('figure', 'chart deaths-chart');
  const legend = el('p', 'legend');
  for (const s of v.series) {
    const key = el('span', 'key');
    key.append(el('i', `swatch cause-${s.cause}`), document.createTextNode(s.label));
    legend.append(key);
  }
  fig.append(legend);

  const W = Math.max(280, width);
  const plotW = W - LEFT - RIGHT;
  const spanS = (v.buckets * ARCADE_BUCKET_MS) / 1000;
  const x = (seconds: number) => LEFT + (seconds / spanS) * plotW;
  const mid = (b: number) => x(((b + 0.5) * ARCADE_BUCKET_MS) / 1000);

  // the phases' labels, in rows so that none overlaps another
  const rows: number[] = [];
  const marks = v.phases.map((p) => {
    const label = `≈ ${p.name}`;
    const at = x((p.at * ARCADE_BUCKET_MS) / 1000);
    const w = label.length * CHAR_W + 8;
    const cx = Math.min(Math.max(at, LEFT + w / 2), LEFT + plotW - w / 2);
    let row = rows.findIndex((end) => end <= cx - w / 2);
    if (row < 0) row = rows.length;
    rows[row] = cx + w / 2;
    return { label, at, cx, row };
  });
  const top = 6 + rows.length * ROW_H;
  const base = top + PLOT_H;
  const H = base + BOTTOM;

  // the drawn values: a rate only over enough runs going
  const values: (number | null)[][] = v.series.map((s) =>
    mode === 'count' ? s.counts : s.rates.map((r, b) => (v.alive[b]! >= RATE_MIN_RUNS ? r : null)),
  );
  const peak = Math.max(0, ...values.flat().map((n) => n ?? 0));
  const yStep = mode === 'count' ? step(Math.max(1, peak), 1) : step(Math.max(0.01, peak), 0.01);
  const yMax = Math.max(yStep, Math.ceil(peak / yStep - 1e-9) * yStep);
  const y = (n: number) => base - (n / yMax) * PLOT_H;

  const root = svg('svg', { width: W, height: H, viewBox: `0 0 ${W} ${H}`, role: 'img' });
  root.setAttribute(
    'aria-label',
    `Morts par cause selon le temps de partie (${mode === 'count' ? 'nombre' : 'taux'}), ${runs(v.runs)}`,
  );

  // gridlines and the y scale
  for (let n = yStep; n <= yMax + 1e-9; n += yStep) {
    root.append(svg('line', { x1: LEFT, x2: W - RIGHT, y1: y(n), y2: y(n) }, 'grid'));
    const t = svg('text', { x: LEFT - 6, y: y(n) + 4, 'text-anchor': 'end' }, 'tick');
    t.textContent = mode === 'count' ? String(Math.round(n)) : pct(n);
    root.append(t);
  }
  // the time axis: the buckets' edges, every one or every other… so that the labels fit
  const edgeW = (plotW / v.buckets) | 0;
  const every = Math.max(1, Math.ceil((5 * CHAR_W + 8) / Math.max(1, edgeW)));
  for (let b = 0; b <= v.buckets; b += every) {
    const t = svg('text', { x: x((b * ARCADE_BUCKET_MS) / 1000), y: base + 15 }, 'tick');
    t.setAttribute('text-anchor', b === 0 ? 'start' : 'middle');
    t.textContent = arcadeBucket(b).tick.replace('+', '');
    root.append(t);
  }
  root.append(svg('line', { x1: LEFT, x2: W - RIGHT, y1: base + 0.5, y2: base + 0.5 }, 'axis'));

  // the phases: a dashed line where the fire enters it, its label above
  for (const m of marks) {
    const at = Math.round(m.at) + 0.5;
    root.append(svg('line', { x1: at, x2: at, y1: top, y2: base }, 'marker'));
    const t = svg(
      'text',
      { x: m.cx, y: top - 4 - m.row * ROW_H, 'text-anchor': 'middle' },
      'marker-label',
    );
    t.textContent = m.label;
    root.append(t);
  }

  // the lines: a bucket without runs going (a rate of none) breaks its line
  v.series.forEach((s, i) => {
    let d = '';
    let pen = false;
    values[i]!.forEach((n, b) => {
      if (n === null) {
        pen = false;
        return;
      }
      d += `${pen ? 'L' : 'M'}${mid(b).toFixed(1)},${y(n).toFixed(1)}`;
      pen = true;
    });
    if (d) root.append(svg('path', { d }, `line cause-${s.cause}`));
  });

  // the hover: a crosshair on the bucket, its points ringed, a tooltip with every cause
  const hover = svg('g', { visibility: 'hidden' });
  const cross = svg('line', { y1: top, y2: base }, 'crosshair');
  hover.append(cross);
  const dots = v.series.map((s) => {
    const dot = svg('circle', { r: 4 }, `dot cause-${s.cause}`);
    hover.append(dot);
    return dot;
  });
  root.append(hover);
  const tip = el('div', 'tip');
  tip.hidden = true;
  tip.setAttribute('role', 'tooltip');
  const hide = () => {
    tip.hidden = true;
    hover.setAttribute('visibility', 'hidden');
  };
  const scroll = el('div', 'chart-scroll');
  const show = (b: number) => {
    const cx = mid(b);
    cross.setAttribute('x1', String(cx));
    cross.setAttribute('x2', String(cx));
    v.series.forEach((_, i) => {
      const n = values[i]![b];
      dots[i]!.setAttribute('visibility', n === null || n === undefined ? 'hidden' : 'visible');
      dots[i]!.setAttribute('cx', String(cx));
      dots[i]!.setAttribute('cy', String(y(n ?? 0)));
    });
    hover.setAttribute('visibility', 'visible');
    const head = el('b', undefined, arcadeBucket(b).range);
    const lines = v.series.map((s) => {
      const line = el('span', 'tip-row');
      line.append(
        el('i', `swatch cause-${s.cause}`),
        document.createTextNode(
          `${s.label} : ${s.counts[b]}${s.rates[b] === null ? '' : ` (${pct(s.rates[b]!)})`}`,
        ),
      );
      return line;
    });
    tip.replaceChildren(
      head,
      el('span', 'tip-row', `${runs(v.alive[b]!)} en cours au début`),
      ...lines,
    );
    tip.hidden = false;
    const box = fig.getBoundingClientRect();
    const plot = root.getBoundingClientRect();
    const px = plot.left - box.left + cx;
    // beside the crosshair, on the side with room
    const left = px + 12 + tip.offsetWidth <= box.width ? px + 12 : px - 12 - tip.offsetWidth;
    tip.style.left = `${Math.max(0, left)}px`;
    tip.style.top = `${plot.top - box.top + top}px`;
  };
  const hits = svg('g', {});
  for (let b = 0; b < v.buckets; b++) {
    const x0 = x((b * ARCADE_BUCKET_MS) / 1000);
    const hit = svg(
      'rect',
      { x: x0, y: top, width: x(((b + 1) * ARCADE_BUCKET_MS) / 1000) - x0, height: PLOT_H },
      'hit',
    );
    // a mouse shows the bucket while over it; a touch from the tap until a tap elsewhere
    hit.addEventListener('pointerenter', (e) => {
      if (e.pointerType !== 'touch') show(b);
    });
    hit.addEventListener('pointerdown', () => show(b));
    hit.addEventListener('contextmenu', (e) => e.preventDefault());
    hits.append(hit);
  }
  hits.addEventListener('pointerleave', (e) => {
    if (e.pointerType !== 'touch') hide();
  });
  root.append(hits);
  fig.addEventListener('pointerdown', (e) => {
    if (!(e.target instanceof Element && e.target.closest('.hit'))) hide();
  });
  scroll.addEventListener('scroll', hide);
  scroll.append(root);
  fig.append(scroll, tip);

  // the values, without hovering
  const details = el('details');
  details.append(el('summary', undefined, 'Valeurs'));
  const table = el('table', 'values');
  const head = el('tr');
  for (const h of ['Temps', 'En cours', ...v.series.map((s) => s.label)])
    head.append(el('th', undefined, h));
  table.append(head);
  for (let b = 0; b < v.buckets; b++) {
    if (v.alive[b] === 0) break;
    const tr = el('tr');
    tr.append(el('td', undefined, arcadeBucket(b).range), el('td', undefined, String(v.alive[b])));
    for (const s of v.series)
      tr.append(
        el('td', undefined, `${s.counts[b]}${s.rates[b] === null ? '' : ` (${pct(s.rates[b]!)})`}`),
      );
    table.append(tr);
  }
  details.append(table);
  fig.append(details);
  return fig;
}
