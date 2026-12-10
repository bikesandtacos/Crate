import { state, esc, fmtInt, countBy, money, fieldByName, noteValue, enrichCoverage, on, valueOf, collectionP75 } from './core.js';

function bars(rows, total, { link } = {}) {
  if (!rows.length) return '<p class="muted small">Nothing yet.</p>';
  const max = rows[0][1] || 1;
  return `<ul class="bars">${rows.map(([k, n]) => `
    <li>${link ? `<button class="lab" data-filter="${esc(link)}" data-value="${esc(k)}" title="${esc(k)}">${esc(k)}</button>` : `<span class="lab" title="${esc(k)}">${esc(k)}</span>`}
      <span class="track"><span class="fill" style="width:${((n / max) * 100).toFixed(1)}%"></span></span>
      <span class="n">${total ? Math.round((n / total) * 100) + '%' : fmtInt(n)}</span></li>`).join('')}</ul>`;
}

function panel(title, body, note = '') {
  return `<div class="card"><h3>${esc(title)}</h3>${note ? `<p class="muted small">${note}</p>` : ''}${body}</div>`;
}

function draw(el) {
  const items = state.items;
  const n = items.length;
  if (!n) {
    el.onclick = null;
    el.innerHTML = '<section class="band"><h1>Your crate is empty</h1><p class="muted">Add your first record from the Add tab, or sync again from Settings.</p></section>';
    return;
  }
  const artists = countBy(items, (i) => i.artists.filter((a) => a.id !== 194).map((a) => a.name));
  const labels = countBy(items, (i) => i.labels.filter((l) => !/^not on label/i.test(l.name)).map((l) => l.name).slice(0, 1));
  const genres = countBy(items, (i) => i.genres);
  const styles = countBy(items, (i) => i.styles);
  const media = countBy(items, (i) => (i.formats[0] ? i.formats[0].name : 'Unknown'));
  const descs = countBy(items, (i) => [...new Set(i.formats.flatMap((f) => f.descriptions || []))]
    .filter((d) => ['LP', '12"', '7"', '10"', 'Reissue', 'Remastered', 'Compilation', 'Limited Edition', 'Mono', 'Stereo', 'Club Edition', 'Promo', 'Repress', 'Deluxe Edition', 'EP', 'Single'].includes(d)));
  const years = items.map((i) => i.year).filter(Boolean);
  const decadeMap = countBy(items.filter((i) => i.year), (i) => Math.floor(i.year / 10) * 10).sort((a, b) => a[0] - b[0]);
  const undated = n - years.length;
  const median = years.length ? years.sort((a, b) => a - b)[Math.floor(years.length / 2)] : null;
  const addedByYear = countBy(items.filter((i) => i.added), (i) => i.added.slice(0, 4)).sort((a, b) => a[0] - b[0]);

  const mc = fieldByName('Media Condition');
  const conds = mc ? countBy(items, (i) => noteValue(i, mc) || 'Not graded') : [];

  // Release-level facts that need full release data
  const cov = enrichCoverage();
  const det = items.map((i) => ({ i, d: state.details.get(i.id) })).filter((x) => x.d);
  const countries = countBy(det, (x) => x.d.country || 'Unknown');
  const sought = det.filter((x) => x.d.community && x.d.community.have > 0)
    .map((x) => ({ ...x, ratio: x.d.community.want / x.d.community.have }))
    .sort((a, b) => b.ratio - a.ratio).slice(0, 6);
  const useSuggested = items.some((i) => valueOf(i, 'suggested'));
  const metric = useSuggested ? 'suggested' : 'lowest';
  const valued = items.map((i) => ({ i, v: valueOf(i, metric) })).filter((x) => x.v).sort((a, b) => b.v.value - a.v.value);
  const pricey = valued.slice(0, 8);
  const covNote = cov.have < cov.total ? `Based on ${fmtInt(cov.have)} of ${fmtInt(cov.total)} releases so far; full data is loading in the background.` : '';

  const v = state.value;
  const wall = items.filter((i) => i.thumb).slice(0, 36);
  const maxDec = Math.max(1, ...decadeMap.map((d) => d[1]));

  el.innerHTML = `
  <section class="band">
    <div class="hero">
      <div>
        <p class="muted small" style="margin:0">${esc(state.username)} on Discogs</p>
        <h1>${fmtInt(n)} records, ${fmtInt(artists.length)} artists, centred on ${esc(decadeMap.length ? decadeMap.slice().sort((a, b) => b[1] - a[1])[0][0] + 's' : 'every era')} ${esc((genres[0] || ['music'])[0])}</h1>
      </div>
      ${wall.length ? `<div class="coverwall">${wall.map((i) => `<a href="#r-${i.instance}" title="${esc(i.artist)} – ${esc(i.title)}"><img src="${esc(i.thumb)}" alt="" loading="lazy"></a>`).join('')}</div>` : ''}
    </div>
    <div class="stats">
      ${state.guest ? '' : `<div class="stat value"><b>${v ? esc(money(collectionP75(v))) : '—'}</b><span>Collection value, est. 75th percentile${v ? `<br>Discogs median ${esc(v.median)} · range ${esc(v.minimum)} to ${esc(v.maximum)}` : ''}<br><a href="#prices" style="color:inherit;font-weight:600">Price trends ›</a></span></div>`}
      <div class="stat"><b>${fmtInt(n)}</b><span>Records</span></div>
      <div class="stat"><b>${fmtInt(artists.length)}</b><span>Artists</span></div>
      <div class="stat"><b>${fmtInt(labels.length)}</b><span>Labels</span></div>
      <div class="stat"><b>${median || '—'}</b><span>Median release year</span></div>
      <div class="stat"><b>${fmtInt(styles.length)}</b><span>Styles</span></div>
    </div>

    <div class="panels">
      ${panel('Decades', `<div class="decades">${decadeMap.map(([d, c]) => `<div><b><i style="height:${((c / maxDec) * 100).toFixed(1)}%"><em>${c}</em></i></b><span>${d < 2000 ? String(d).slice(2) : d}s</span></div>`).join('')}</div>`, undated ? `${fmtInt(undated)} records have no year on Discogs.` : '')}
      ${panel('Genres', bars(genres.slice(0, 10), n, { link: 'genre' }), 'Share of records; a record can sit in more than one genre.')}
      ${panel('Top styles', bars(styles.slice(0, 12), n, { link: 'style' }))}
      ${panel('Most collected artists', bars(artists.slice(0, 12), 0, { link: 'q' }))}
      ${panel('Top labels', bars(labels.slice(0, 10), 0, { link: 'q' }))}
      ${panel('Formats', bars(media.slice(0, 6), n) + '<div style="height:14px"></div>' + bars(descs.slice(0, 8), n))}
      ${conds.length ? panel('Media condition', bars(conds.slice(0, 9), n)) : ''}
      ${panel('Pressing country', cov.have ? bars(countries.slice(0, 10), det.length) : '<p class="muted small">Loading release data…</p>', covNote)}
      ${panel('Most sought-after', cov.have ? `<div class="mini">${sought.map((x) => `<a href="#r-${x.i.instance}"><img src="${esc(x.i.thumb)}" alt="" loading="lazy"><span>${esc(x.i.title)}<small>${esc(x.i.artist)}</small></span><span class="num">${fmtInt(x.d.community.want)} want · ${fmtInt(x.d.community.have)} have</span></a>`).join('')}</div>` : '<p class="muted small">Loading release data…</p>', 'Ranked by Discogs users wanting it vs. owning it.')}
      ${panel('Most valuable', valued.length ? `<div class="mini">${pricey.map((x) => `<a href="#r-${x.i.instance}"><img src="${esc(x.i.thumb)}" alt="" loading="lazy"><span>${esc(x.i.title)}<small>${esc(x.i.artist)}</small></span><span class="num">${esc(money(x.v.currency ? { value: x.v.value, currency: x.v.currency } : x.v.value))}</span></a>`).join('')}</div><p style="margin:14px 0 0"><a class="btn" href="#value">See all ${fmtInt(valued.length)} by value</a></p>` : '<p class="muted small">Prices load in the background.</p><p style="margin:0"><a class="btn" href="#value">Open value list</a></p>', useSuggested ? 'Estimated 75th-percentile value for your copy’s condition (VG+ if ungraded).' : 'Cheapest copy for sale on Discogs now; suggested prices by condition are loading.')}
      ${panel('Added to Discogs by year', bars(addedByYear.slice().reverse().slice(0, 10), 0))}
    </div>
  </section>`;

  el.onclick = (ev) => {
    const b = ev.target.closest('[data-filter]');
    if (!b) return;
    try { sessionStorage.setItem('crate.filter', JSON.stringify({ [b.dataset.filter]: b.dataset.value })); } catch { /* ignore */ }
    location.hash = 'records';
  };
}

export function renderOverview(el) {
  draw(el);
  let t = null;
  let last = 0;
  const off = on((what) => {
    if (what === 'details' || (what === 'value' && !state.valuation.running) || (what === 'enrich' && state.enrich.done - last >= 50)) {
      last = state.enrich.done;
      clearTimeout(t); t = setTimeout(() => draw(el), 400);
    }
  });
  return () => { off(); clearTimeout(t); };
}
