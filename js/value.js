import { state, esc, fmtInt, money, on, collectionP75, valueOf, valueAll, stopValue, enrichAll, enrichCoverage, shortCond, valueHistory } from './core.js';

const ui = { metric: 'suggested', dir: 'desc', q: '' };

export function renderValue(el) {
  el.onclick = null;
  if (state.guest) ui.metric = 'lowest';
  const v = state.value;
  el.innerHTML = `
  <section class="band">
    <p class="small" style="margin:0"><a href="#overview">‹ Overview</a>${state.guest ? '' : ' · <a href="#prices">Price trends</a>'}</p>
    <h1>${state.guest ? 'Records by market price' : 'What your records are worth'}</h1>
    <p class="muted">${v ? `Estimated 75th-percentile value of the whole collection: <b>${esc(money(collectionP75(v)))}</b> (Discogs range ${esc(v.minimum)} to ${esc(v.maximum)}, median ${esc(v.median)}). ` : ''}Below is each record, priced one of two ways.</p>
    ${state.guest ? '' : '<div class="card" id="v-hist" style="margin:14px 0"></div>'}
    <div class="vtools">
      <select id="v-metric" aria-label="Price basis" ${state.guest ? 'hidden' : ''}>
        <option value="suggested">Estimated market value (75th percentile)</option>
        <option value="lowest">Lowest price listed for sale now</option>
      </select>
      <select id="v-dir" aria-label="Sort order"><option value="desc">Most valuable first</option><option value="asc">Least valuable first</option></select>
      <input type="search" id="v-q" placeholder="Filter by artist or title" value="${esc(ui.q)}" aria-label="Filter">
    </div>
    <div id="v-status" class="card" style="padding:12px 16px;margin-bottom:12px"></div>
    <p class="small muted" id="v-sum"></p>
    <ul class="vlist" id="v-list"></ul>
  </section>`;
  el.querySelector('#v-metric').value = ui.metric;
  el.querySelector('#v-dir').value = ui.dir;

  const status = el.querySelector('#v-status');
  const drawStatus = () => {
    if (ui.metric === 'suggested') {
      const s = state.valuation;
      const ids = new Set(state.items.map((i) => i.id));
      let have = 0; for (const id of ids) if (state.prices.has(id)) have++;
      if (s.error) { status.innerHTML = `<p class="small err" style="margin:0">${esc(s.error)}</p>`; return; }
      if (have >= ids.size) { status.innerHTML = '<span class="small muted">Prices loaded for every release. Each record’s value is an estimated 75th percentile: halfway between Discogs’ suggested price for its grade and the next grade up, never below the cheapest copy for sale now. Ungraded copies are treated as VG+.</span>'; return; }
      status.innerHTML = `<div class="row" style="justify-content:space-between"><span class="small"><b>Prices for ${fmtInt(have)} of ${fmtInt(ids.size)} releases.</b> ${s.running ? `Loading the rest, about ${Math.ceil((ids.size - have) / 55)} min.` : ''}</span>
        ${s.running ? '<button id="v-stop">Pause</button>' : '<button class="primary" id="v-go">Load prices</button>'}</div>
        <div class="progress"><i style="width:${((have / Math.max(1, ids.size)) * 100).toFixed(1)}%"></i></div>`;
    } else {
      const cov = enrichCoverage();
      if (cov.have >= cov.total) { status.innerHTML = '<span class="small muted">Cheapest copy currently for sale on Discogs, any condition. Records with nothing for sale are left out.</span>'; return; }
      status.innerHTML = `<div class="row" style="justify-content:space-between"><span class="small"><b>Listing prices for ${fmtInt(cov.have)} of ${fmtInt(cov.total)} releases.</b> ${state.enrich.running ? 'Loading the rest.' : ''}</span>${state.enrich.running ? '' : '<button class="primary" id="v-enrich">Load</button>'}</div>
        <div class="progress"><i style="width:${((cov.have / Math.max(1, cov.total)) * 100).toFixed(1)}%"></i></div>`;
    }
    const go = status.querySelector('#v-go'); if (go) go.onclick = () => valueAll();
    const st = status.querySelector('#v-stop'); if (st) st.onclick = () => stopValue();
    const en = status.querySelector('#v-enrich'); if (en) en.onclick = () => enrichAll();
  };

  const drawList = () => {
    const q = ui.q.toLowerCase();
    const rows = state.items
      .filter((i) => !q || `${i.artist} ${i.title}`.toLowerCase().includes(q))
      .map((i) => ({ i, v: valueOf(i, ui.metric) }))
      .filter((x) => x.v);
    rows.sort((a, b) => (ui.dir === 'desc' ? b.v.value - a.v.value : a.v.value - b.v.value));
    const total = rows.reduce((s, x) => s + x.v.value, 0);
    const missing = state.items.length - rows.length;
    el.querySelector('#v-sum').textContent = rows.length
      ? `${fmtInt(rows.length)} records priced, adding up to ${money(total)}${missing && !q ? ` · ${fmtInt(missing)} without a price yet` : ''}.`
      : '';
    el.querySelector('#v-list').innerHTML = rows.map(({ i, v }, n) => `<li><a class="vrow" href="#r-${i.instance}">
      <span class="rk">${n + 1}</span>
      ${i.thumb ? `<img src="${esc(i.thumb)}" alt="" loading="lazy">` : '<span class="noimg"></span>'}
      <span><span class="t">${esc(i.title)}</span><span class="m">${esc([i.artist, i.year || '', i.labels[0] ? i.labels[0].catno : ''].filter(Boolean).join(' · '))}</span></span>
      <span class="val">${esc(money(v.currency ? { value: v.value, currency: v.currency } : v.value))}${ui.metric === 'suggested' ? `<small>${v.floored ? 'lowest listing' : `${esc(shortCond(v.cond))}${v.assumed ? ' assumed' : ''} · p75`}</small>` : ''}</span>
    </a></li>`).join('') || '<li class="muted small">No prices yet. They load in the background; tap Load above to start.</li>';
  };

  el.querySelector('#v-metric').onchange = (e) => { ui.metric = e.target.value; drawStatus(); drawList(); };
  el.querySelector('#v-dir').onchange = (e) => { ui.dir = e.target.value; drawList(); };
  let t;
  el.querySelector('#v-q').oninput = (e) => { ui.q = e.target.value; clearTimeout(t); t = setTimeout(drawList, 120); };
  drawStatus(); drawList();
  if (!state.guest) valueHistory().then((h) => drawHistory(el.querySelector('#v-hist'), h));

  let last = 0; let rt;
  const off = on((what) => {
    if (what === 'value' || what === 'enrich' || what === 'details') {
      drawStatus();
      const n = state.valuation.done + state.enrich.done;
      if (n - last >= 25 || what === 'details' || (what === 'value' && !state.valuation.running)) { last = n; clearTimeout(rt); rt = setTimeout(drawList, 300); }
    }
  });
  return () => { off(); clearTimeout(rt); };
}

function drawHistory(box, hist) {
  if (!box) return;
  const pts = hist.filter((h) => h.median);
  let chart = '';
  if (pts.length >= 2) {
    chart = '<div class="fig" style="min-height:200px;height:220px;border:0;box-shadow:none"><svg id="vh-svg" role="img" aria-label="Collection value over time"></svg></div>';
  }
  const a = hist[hist.length - 2]; const b = hist[hist.length - 1];
  let movers = '';
  if (a && b && a.per && b.per) {
    const ch = Object.keys(b.per).filter((k) => a.per[k] != null).map((k) => ({ inst: Number(k), d: b.per[k] - a.per[k] })).filter((x) => Math.abs(x.d) >= 1);
    const item = (inst) => state.items.find((i) => i.instance === inst);
    const row = (x) => { const i = item(x.inst); return i ? `<a href="#r-${i.instance}"><img src="${esc(i.thumb)}" alt="" loading="lazy"><span>${esc(i.title)}<small>${esc(i.artist)}</small></span><span class="num" style="color:var(${x.d > 0 ? '--green' : '--red-ink'})">${x.d > 0 ? '+' : '−'}${esc(money(Math.abs(x.d)))}</span></a>` : ''; };
    const up = ch.filter((x) => x.d > 0).sort((p, q) => q.d - p.d).slice(0, 5);
    const down = ch.filter((x) => x.d < 0).sort((p, q) => p.d - q.d).slice(0, 5);
    if (up.length || down.length) movers = `<div class="panels" style="margin-top:12px"><div><h3>Biggest gainers</h3><div class="mini">${up.map(row).join('') || '<p class="small muted">None</p>'}</div></div><div><h3>Biggest drops</h3><div class="mini">${down.map(row).join('') || '<p class="small muted">None</p>'}</div></div></div>`;
  }
  const first = pts[0]; const last = pts[pts.length - 1];
  const delta = first && last && pts.length >= 2 ? last.median - first.median : 0;
  box.innerHTML = `<h3>Collection value over time</h3>
    ${pts.length >= 2 ? `<p class="small">Median value ${delta >= 0 ? 'up' : 'down'} <b>${esc(money(Math.abs(delta)))}</b> since ${esc(new Date(first.at).toLocaleDateString())}.</p>` : `<p class="small muted">History started ${pts[0] ? esc(new Date(pts[0].at).toLocaleDateString()) : 'today'}. Crate saves a snapshot each week you open it, so the trend line and biggest movers appear after the second week.</p>`}
    ${chart}${movers}`;
  const svg = box.querySelector('#vh-svg');
  if (!svg) return;
  const draw = () => {
    const W = svg.clientWidth; const H = svg.clientHeight; const P = { l: 56, r: 12, t: 12, b: 24 };
    const t0 = pts[0].at; const t1 = pts[pts.length - 1].at;
    const ymin = Math.min(...pts.map((p) => p.min || p.median)) * 0.95; const ymax = Math.max(...pts.map((p) => p.max || p.median)) * 1.02;
    const x = (t) => P.l + ((t - t0) / Math.max(1, t1 - t0)) * (W - P.l - P.r);
    const y = (v) => H - P.b - ((v - ymin) / Math.max(1, ymax - ymin)) * (H - P.t - P.b);
    const band = pts.map((p) => `${x(p.at)},${y(p.max || p.median)}`).join(' ') + ' ' + pts.slice().reverse().map((p) => `${x(p.at)},${y(p.min || p.median)}`).join(' ');
    const line = pts.map((p) => `${x(p.at)},${y(p.median)}`).join(' ');
    const ticks = [ymin, (ymin + ymax) / 2, ymax];
    svg.innerHTML = `<polygon points="${band}" fill="var(--chip)"/>
      <polyline points="${line}" fill="none" stroke="var(--red)" stroke-width="2.5"/>
      ${pts.map((p) => `<circle cx="${x(p.at)}" cy="${y(p.median)}" r="3" fill="var(--red)"/>`).join('')}
      ${ticks.map((v) => `<text x="${P.l - 8}" y="${y(v) + 4}" text-anchor="end" font-size="11" fill="var(--muted)">${esc(money(Math.round(v)).replace(/\.00$/, ''))}</text>`).join('')}
      <text x="${P.l}" y="${H - 6}" font-size="11" fill="var(--muted)">${esc(new Date(t0).toLocaleDateString())}</text>
      <text x="${W - P.r}" y="${H - 6}" text-anchor="end" font-size="11" fill="var(--muted)">${esc(new Date(t1).toLocaleDateString())}</text>`;
  };
  const ro = new ResizeObserver(draw); ro.observe(svg);
}
