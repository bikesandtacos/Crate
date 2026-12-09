// Small SVG line chart sized to its box. series: [{label, color, values:[number|null]}], band: {lo:[], hi:[]}
import { esc, money } from './core.js';

export function lineChart(svg, labels, series, { band = null, fmt = (v) => money(Math.round(v)).replace(/\.00$/, '') } = {}) {
  const draw = () => {
    const W = svg.clientWidth; const H = svg.clientHeight;
    if (!W || !H) return;
    const P = { l: 58, r: 12, t: 12, b: 26 };
    const all = series.flatMap((s) => s.values).concat(band ? [...band.lo, ...band.hi] : []).filter((v) => v != null);
    if (!all.length) { svg.innerHTML = ''; return; }
    let lo = Math.min(...all); let hi = Math.max(...all);
    if (lo === hi) { lo *= 0.9; hi = hi * 1.1 || 1; }
    const pad = (hi - lo) * 0.08; lo = Math.max(0, lo - pad); hi += pad;
    const n = labels.length;
    const x = (i) => (n === 1 ? (P.l + W - P.r) / 2 : P.l + (i / (n - 1)) * (W - P.l - P.r));
    const y = (v) => H - P.b - ((v - lo) / (hi - lo)) * (H - P.t - P.b);
    const path = (vals) => vals.map((v, i) => (v == null ? null : `${x(i)},${y(v)}`)).filter(Boolean).join(' ');
    let out = '';
    for (const t of [lo, (lo + hi) / 2, hi]) out += `<line x1="${P.l}" x2="${W - P.r}" y1="${y(t)}" y2="${y(t)}" stroke="var(--line)"/><text x="${P.l - 8}" y="${y(t) + 4}" text-anchor="end" font-size="11" fill="var(--muted)">${esc(fmt(t))}</text>`;
    if (band) out += `<polygon points="${band.hi.map((v, i) => `${x(i)},${y(v ?? lo)}`).join(' ')} ${band.lo.map((v, i) => `${x(i)},${y(v ?? lo)}`).reverse().join(' ')}" fill="var(--chip)"/>`;
    for (const s of series) {
      out += `<polyline points="${path(s.values)}" fill="none" stroke="${s.color}" stroke-width="2.5" stroke-linejoin="round"/>`;
      s.values.forEach((v, i) => { if (v != null) out += `<circle cx="${x(i)}" cy="${y(v)}" r="3.2" fill="${s.color}"><title>${esc(labels[i])}: ${esc(fmt(v))}</title></circle>`; });
    }
    const step = Math.ceil(n / Math.max(2, Math.floor((W - P.l) / 70)));
    labels.forEach((l, i) => { if (i % step === 0 || i === n - 1) out += `<text x="${x(i)}" y="${H - 7}" text-anchor="middle" font-size="11" fill="var(--muted)">${esc(l)}</text>`; });
    svg.innerHTML = out;
  };
  const ro = new ResizeObserver(draw); ro.observe(svg);
  return () => ro.disconnect();
}

export function spark(values, w = 90, h = 26, color = 'var(--ink)') {
  const v = values.filter((x) => x != null);
  if (v.length < 2) return '';
  const lo = Math.min(...v); const hi = Math.max(...v) || 1;
  const pts = values.map((x, i) => (x == null ? null : `${(i / (values.length - 1)) * (w - 4) + 2},${h - 3 - ((x - lo) / (hi - lo || 1)) * (h - 6)}`)).filter(Boolean).join(' ');
  return `<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" aria-hidden="true"><polyline points="${pts}" fill="none" stroke="${color}" stroke-width="1.8"/></svg>`;
}

export const monthLabel = (m) => { const [y, mo] = m.split('-').map(Number); return `${new Date(y, mo - 1, 1).toLocaleDateString(undefined, { month: 'short' })} ’${String(y).slice(2)}`; };
