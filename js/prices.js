import { state, esc, fmtInt, money, on, monthHistory, monthKey, valueAll, enrichCoverage } from './core.js';
import { lineChart, spark, monthLabel } from './charts.js';

const ui = { sort: 'value', q: '', open: null };
const val = (pair) => (pair ? (pair[0] != null ? pair[0] : pair[1]) : null);
const pct = (a, b) => (a ? ((b - a) / a) * 100 : null);
const signed = (n) => (n > 0 ? '+' : n < 0 ? '−' : '') + money(Math.abs(n));
const signedPct = (p) => (p == null ? '' : `${p > 0 ? '+' : p < 0 ? '−' : ''}${Math.abs(p).toFixed(Math.abs(p) < 10 ? 1 : 0)}%`);
const cls = (n) => (n > 0 ? 'up' : n < 0 ? 'down' : '');

function analyse(hist) {
  const byInst = new Map(state.items.map((i) => [String(i.instance), i]));
  const months = hist.map((h) => h.month);
  const totals = hist.map((h) => Object.values(h.per || {}).reduce((s, p) => s + (val(p) || 0), 0));
  const sumBy = (h, keyFn) => {
    const m = new Map();
    for (const [inst, p] of Object.entries(h.per || {})) {
      const it = byInst.get(inst); const v = val(p);
      if (!it || v == null) continue;
      for (const k of keyFn(it)) m.set(k, (m.get(k) || 0) + v);
    }
    return m;
  };
  const countBy = (h, keyFn) => {
    const m = new Map();
    for (const inst of h.owned || Object.keys(h.per || {})) {
      const it = byInst.get(String(inst)); if (!it) continue;
      for (const k of keyFn(it)) m.set(k, (m.get(k) || 0) + 1);
    }
    return m;
  };
  const artistsOf = (i) => i.artists.filter((a) => a.id !== 194).map((a) => a.name);
  const genre = hist.map((h) => sumBy(h, (i) => i.genres));
  const artVal = hist.map((h) => sumBy(h, artistsOf));
  const artCnt = hist.map((h) => countBy(h, artistsOf));
  return { months, totals, genre, artVal, artCnt, byInst };
}

function rankTable(curMap, prevMap, fmt, deltaFmt) {
  const cur = [...curMap.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10);
  const prevRank = prevMap ? new Map([...prevMap.entries()].sort((a, b) => b[1] - a[1]).map(([k], i) => [k, i + 1])) : null;
  return `<table class="rk"><tbody>${cur.map(([k, v], i) => {
    const pr = prevRank ? prevRank.get(k) : null;
    const move = !prevRank ? '' : !pr || pr > 10 ? '<span class="mv new">new</span>' : pr > i + 1 ? `<span class="mv up">▲${pr - (i + 1)}</span>` : pr < i + 1 ? `<span class="mv down">▼${i + 1 - pr}</span>` : '<span class="mv">–</span>';
    const d = prevMap ? v - (prevMap.get(k) || 0) : 0;
    return `<tr><td class="n">${i + 1}</td><td>${esc(k)}</td><td>${move}</td><td class="num">${fmt(v)}</td><td class="num ${cls(d)}">${prevMap && d ? deltaFmt(d) : ''}</td></tr>`;
  }).join('')}</tbody></table>`;
}

function events(a) {
  const n = a.months.length;
  if (n < 2) return [];
  const out = [];
  const top = (m) => new Set([...m.entries()].sort((x, y) => y[1] - x[1]).slice(0, 10).map(([k]) => k));
  const [vNow, vPrev] = [a.artVal[n - 1], a.artVal[n - 2]];
  const tNow = top(vNow); const tPrev = top(vPrev);
  for (const k of tNow) if (!tPrev.has(k)) out.push({ w: 3, t: `${k} entered your top 10 artists by value (${money(vNow.get(k))}).` });
  for (const k of tPrev) if (!tNow.has(k)) out.push({ w: 2, t: `${k} dropped out of your top 10 artists by value.` });
  for (const k of tNow) { const p = pct(vPrev.get(k), vNow.get(k)); if (p != null && Math.abs(p) >= 15) out.push({ w: 2, t: `${k}: records ${p > 0 ? 'up' : 'down'} ${signedPct(p)} in value this month.` }); }
  for (const [g, v] of a.genre[n - 1]) { const p = pct(a.genre[n - 2].get(g), v); if (p != null && Math.abs(p) >= 10 && v >= 50) out.push({ w: 2, t: `${g} value ${p > 0 ? 'grew' : 'fell'} ${signedPct(p)} to ${money(v)}.` }); }
  const cNow = top(a.artCnt[n - 1]); const cPrev = top(a.artCnt[n - 2]);
  for (const k of cNow) if (!cPrev.has(k)) out.push({ w: 1, t: `${k} entered your top 10 artists by number of records.` });
  return out.sort((x, y) => y.w - x.w).slice(0, 8);
}

export function renderPrices(el) {
  el.onclick = null;
  let cleanups = [];
  el.innerHTML = '<section class="band"><p class="muted"><span class="spin"></span> Loading price history…</p></section>';
  const draw = async () => {
    cleanups.forEach((f) => f()); cleanups = [];
    const hist = await monthHistory();
    const a = analyse(hist);
    const n = hist.length;
    const last = hist[n - 1]; const prev = hist[n - 2]; const first = hist[0];
    const labels = a.months.map(monthLabel);
    const v = state.valuation;
    const thisMonth = monthKey();
    const ids = new Set(state.items.map((i) => i.id));
    let freshCount = 0; for (const id of ids) { const c = state.prices.get(id); if (c && monthKey(c.at) === thisMonth) freshCount++; }

    // record rows
    const rows = state.items.map((i) => {
      const series = hist.map((h) => val((h.per || {})[i.instance]));
      const now = series[n - 1]; const before = n > 1 ? series[n - 2] : null;
      return { i, series, now, d: now != null && before != null ? now - before : null, p: now != null && before != null ? pct(before, now) : null };
    }).filter((r) => r.now != null);
    const movers = rows.filter((r) => r.d && Math.abs(r.d) >= 1);
    const gain = movers.filter((r) => r.d > 0).sort((x, y) => y.d - x.d).slice(0, 6);
    const lose = movers.filter((r) => r.d < 0).sort((x, y) => x.d - y.d).slice(0, 6);
    const ev = events(a);
    const tot = a.totals[n - 1] || 0;
    const dTot = n > 1 ? tot - a.totals[n - 2] : 0;
    const dFirst = n > 1 ? tot - a.totals[0] : 0;

    const genreRows = last ? [...a.genre[n - 1].entries()].sort((x, y) => y[1] - x[1]).map(([g, gv]) => {
      const series = a.genre.map((m) => m.get(g) ?? null);
      const pv = n > 1 ? a.genre[n - 2].get(g) : null; const fv = a.genre[0].get(g);
      return `<tr><td>${esc(g)}</td><td>${spark(series, 80, 24, 'var(--red)')}</td><td class="num">${money(gv)}</td><td class="num ${cls(gv - (pv || gv))}">${pv != null ? `${signed(gv - pv)} <small>${signedPct(pct(pv, gv))}</small>` : ''}</td><td class="num ${cls(gv - (fv || gv))}">${n > 2 && fv != null ? signedPct(pct(fv, gv)) : ''}</td></tr>`;
    }).join('') : '';

    el.innerHTML = `
    <section class="band">
      <p class="small" style="margin:0"><a href="#overview">‹ Overview</a> · <a href="#value">Value list</a></p>
      <h1>${n > 1 ? `Your records are worth ${money(tot)}, ${dTot >= 0 ? 'up' : 'down'} ${money(Math.abs(dTot))} since ${monthLabel(prev.month)}` : `Price tracking started ${last ? monthLabel(last.month) : 'this month'}: ${money(tot)} at the 75th percentile`}</h1>
      <p class="muted">Crate re-prices every record once a month, the first time you open it that month, and keeps a snapshot. Each record is valued at an estimated 75th percentile: halfway between Discogs’ suggested price for its grade and the next grade up (VG+ if ungraded), never below the cheapest copy for sale. When Discogs gives no suggestion, the lowest current listing is used.</p>
      <div class="card" style="padding:12px 16px;margin:12px 0">
        <span class="small">${monthLabel(thisMonth)} pricing: <b>${fmtInt(freshCount)} of ${fmtInt(ids.size)}</b> releases refreshed${v.running ? ` · <span class="spin"></span> updating (${v.done}/${v.total})` : ''}.</span>
        ${!v.running && freshCount < ids.size ? ' <button id="pr-go" style="min-height:34px;margin-left:8px">Refresh now</button>' : ''}
        ${v.error ? `<p class="small err" style="margin:6px 0 0">${esc(v.error)}</p>` : ''}
      </div>
      <div class="stats">
        <div class="stat value"><b>${money(tot)}</b><span>Priced records, ${fmtInt(rows.length)} of ${fmtInt(state.items.length)}</span></div>
        <div class="stat"><b class="${cls(dTot)}">${n > 1 ? signed(dTot) : '—'}</b><span>vs last month${n > 1 ? ` (${signedPct(pct(a.totals[n - 2], tot))})` : ''}</span></div>
        <div class="stat"><b class="${cls(dFirst)}">${n > 2 ? signed(dFirst) : '—'}</b><span>since ${first ? monthLabel(first.month) : 'start'}</span></div>
        <div class="stat"><b>${last && last.median ? money(last.median + (last.max - last.median) / 2) : '—'}</b><span>Discogs range, 75% point (median ${last && last.median ? money(last.median) : '—'})</span></div>
      </div>

      <h2 class="sec-h">Trend</h2>
      ${n >= 2 ? `<div class="fig" style="min-height:240px;height:280px"><svg id="pr-trend" role="img" aria-label="Collection value by month"></svg></div>
        <p class="legend small" style="margin-top:8px"><span><i style="background:var(--ink)"></i>Your records, priced</span><span><i style="background:var(--red)"></i>Discogs range, 75% point</span><span><i style="background:var(--chip)"></i>Discogs low–high range</span></p>`
        : '<p class="card muted small">The trend line starts with next month’s snapshot. Open Crate in January and it will draw the first change.</p>'}

      ${ev.length ? `<h2 class="sec-h">Notable changes this month</h2><ul class="events">${ev.map((e) => `<li>${esc(e.t)}</li>`).join('')}</ul>` : ''}

      <h2 class="sec-h">Value by genre</h2>
      <div class="card scroll"><table class="gt"><thead><tr><th>Genre</th><th>Trend</th><th class="num">Value</th><th class="num">vs last month</th><th class="num">since start</th></tr></thead><tbody>${genreRows || '<tr><td colspan="5" class="muted small">No prices yet.</td></tr>'}</tbody></table>
        <p class="small muted" style="margin:8px 0 0">A record in two genres counts toward both.</p></div>

      <div class="panels">
        <div class="card"><h3>Top 10 artists by value</h3>${last ? rankTable(a.artVal[n - 1], n > 1 ? a.artVal[n - 2] : null, (x) => money(x), signed) : ''}</div>
        <div class="card"><h3>Top 10 artists by records</h3>${last ? rankTable(a.artCnt[n - 1], n > 1 ? a.artCnt[n - 2] : null, (x) => fmtInt(x), (d) => (d > 0 ? '+' : '') + d) : ''}</div>
      </div>

      ${n > 1 ? `<div class="panels"><div class="card"><h3>Biggest gainers this month</h3><div class="mini">${gain.map(moverRow).join('') || '<p class="small muted">None</p>'}</div></div>
        <div class="card"><h3>Biggest drops this month</h3><div class="mini">${lose.map(moverRow).join('') || '<p class="small muted">None</p>'}</div></div></div>` : ''}

      <h2 class="sec-h">Every record</h2>
      <div class="vtools">
        <input type="search" id="pr-q" placeholder="Filter by artist or title" value="${esc(ui.q)}" aria-label="Filter records">
        <select id="pr-sort" aria-label="Sort"><option value="value">Highest value</option><option value="gain">Biggest gain</option><option value="loss">Biggest drop</option><option value="pct">Biggest % change</option><option value="artist">Artist A–Z</option></select>
      </div>
      <ul class="vlist" id="pr-list"></ul>
    </section>`;

    function moverRow(r) { return `<a href="#r-${r.i.instance}"><img src="${esc(r.i.thumb)}" alt="" loading="lazy"><span>${esc(r.i.title)}<small>${esc(r.i.artist)}</small></span><span class="num ${cls(r.d)}">${signed(r.d)} <small>${signedPct(r.p)}</small></span></a>`; }

    const tr = el.querySelector('#pr-trend');
    if (tr) cleanups.push(lineChart(tr, labels, [
      { label: 'Priced', color: 'var(--ink)', values: a.totals },
      { label: 'Discogs 75%', color: 'var(--red)', values: hist.map((h) => (h.median ? h.median + ((h.max || h.median) - h.median) / 2 : null)) },
    ], { band: { lo: hist.map((h) => h.min || null), hi: hist.map((h) => h.max || null) } }));

    el.querySelector('#pr-sort').value = ui.sort;
    const list = el.querySelector('#pr-list');
    const drawList = () => {
      const q = ui.q.toLowerCase();
      const r = rows.filter((x) => !q || `${x.i.artist} ${x.i.title}`.toLowerCase().includes(q));
      const by = { value: (x, y) => y.now - x.now, gain: (x, y) => (y.d ?? -1e9) - (x.d ?? -1e9), loss: (x, y) => (x.d ?? 1e9) - (y.d ?? 1e9), pct: (x, y) => Math.abs(y.p ?? 0) - Math.abs(x.p ?? 0), artist: (x, y) => x.i.artist.localeCompare(y.i.artist) }[ui.sort];
      list.innerHTML = r.sort(by).slice(0, 300).map((x) => `<li>
        <button class="vrow prow" data-open="${x.i.instance}" aria-expanded="${ui.open === x.i.instance}">
          ${x.i.thumb ? `<img src="${esc(x.i.thumb)}" alt="" loading="lazy">` : '<span class="noimg"></span>'}
          <span><span class="t">${esc(x.i.title)}</span><span class="m">${esc(x.i.artist)}</span></span>
          <span>${spark(x.series, 64, 22, 'var(--red)')}</span>
          <span class="val">${money(x.now)}<small class="${cls(x.d)}">${x.d != null ? `${signed(x.d)} ${signedPct(x.p)}` : 'first month'}</small></span>
        </button>
        ${ui.open === x.i.instance ? `<div class="drill"><div class="fig" style="min-height:180px;height:200px"><svg data-chart="${x.i.instance}"></svg></div>
          <table class="gt"><thead><tr><th>Month</th><th class="num">Suggested</th><th class="num">Lowest listed</th></tr></thead><tbody>${hist.slice().reverse().map((h) => { const p = (h.per || {})[x.i.instance]; return p ? `<tr><td>${monthLabel(h.month)}</td><td class="num">${p[0] != null ? money(p[0]) : '—'}</td><td class="num">${p[1] != null ? money(p[1]) : '—'}</td></tr>` : ''; }).join('')}</tbody></table>
          <p style="margin:10px 0 0"><a class="btn" href="#r-${x.i.instance}">Open record</a> <a class="btn" href="https://www.discogs.com/sell/release/${x.i.id}" target="_blank" rel="noopener">Listings on Discogs</a></p></div>` : ''}
      </li>`).join('') + (r.length > 300 ? `<li class="small muted">Showing 300 of ${r.length}. Filter to narrow.</li>` : '');
      const svg = list.querySelector('[data-chart]');
      if (svg) {
        const inst = svg.dataset.chart;
        cleanups.push(lineChart(svg, labels, [
          { label: 'Suggested', color: 'var(--ink)', values: hist.map((h) => ((h.per || {})[inst] || [null])[0]) },
          { label: 'Lowest', color: 'var(--red)', values: hist.map((h) => ((h.per || {})[inst] || [null, null])[1]) },
        ]));
      }
    };
    el.querySelector('#pr-q').oninput = (e) => { ui.q = e.target.value; drawList(); };
    el.querySelector('#pr-sort').onchange = (e) => { ui.sort = e.target.value; drawList(); };
    list.onclick = (e) => { const b = e.target.closest('[data-open]'); if (!b) return; const id = Number(b.dataset.open); ui.open = ui.open === id ? null : id; drawList(); };
    drawList();
    const go = el.querySelector('#pr-go'); if (go) go.onclick = () => valueAll();
  };
  draw();
  let t;
  const off = on((w) => { if (w === 'history' || (w === 'value' && !state.valuation.running)) { clearTimeout(t); t = setTimeout(() => { const y = window.scrollY; draw().then(() => window.scrollTo(0, y)); }, 400); } });
  return () => { off(); clearTimeout(t); cleanups.forEach((f) => f()); };
}
