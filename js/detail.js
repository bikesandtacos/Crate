import { checkUpgrade, upgradeCandidates, market, loadMarket } from './market.js';
import { monthHistory } from './core.js';
import { lineChart, monthLabel } from './charts.js';
import { state, esc, safeUrl, fmtInt, money, getDetail, getPrices, noteValue, folderName, updateItem, removeItem, toast, logPlay, playsOf } from './core.js';

const sheet = document.getElementById('sheet');
const box = document.getElementById('sheet-content');
let openFor = null;
let lastHash = 'records';

sheet.addEventListener('click', (e) => { if (e.target.closest('[data-close]')) close(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !sheet.hidden) close(); });
function close() { location.hash = lastHash; }

export function closeDetail() {
  if (!sheet.hidden) { sheet.hidden = true; document.body.style.overflow = ''; }
  openFor = null;
  const h = location.hash.replace('#', '');
  if (h && !h.startsWith('r-')) lastHash = h;
}

const wiki = (q) => `https://en.wikipedia.org/w/index.php?search=${encodeURIComponent(q)}`;
const allmusic = (q) => `https://www.allmusic.com/search/albums/${encodeURIComponent(q)}`;

export async function openDetail(instance) {
  const item = state.items.find((i) => i.instance === instance);
  sheet.hidden = false;
  document.body.style.overflow = 'hidden';
  openFor = instance;
  if (!item) { box.innerHTML = '<p class="muted">That record is no longer in your collection.</p>'; return; }
  sheet.querySelector('.sheet-body').scrollTop = 0;
  render(item, state.details.get(item.id) || null, null);
  try {
    const d = await getDetail(item.id, true);
    if (openFor !== instance) return;
    render(item, d, null);
    loadHistory(item, d);
  } catch (e) {
    if (openFor === instance) box.querySelector('#d-loading').innerHTML = `<span class="err">Could not load full details: ${esc(e.message)}</span>`;
  }
}

function render(item, d, _h) {
  const label = item.labels[0];
  const cover = safeUrl(d && d.image) || item.cover || item.thumb;
  const ids = d ? d.identifiers : [];
  const barcode = ids.filter((x) => x.type === 'Barcode').map((x) => x.value);
  const matrix = ids.filter((x) => /matrix|runout/i.test(x.type));
  const q = `${item.artist} ${item.title}`;

  box.innerHTML = `
  <div class="d-head">
    <div>${cover ? `<img class="d-cover" src="${esc(cover)}" alt="Cover of ${esc(item.title)}">` : '<div class="d-cover"></div>'}</div>
    <div>
      <div class="d-artist">${esc(item.artist)}</div>
      <h1>${esc(item.title)}</h1>
      <dl class="kv">
        <dt>Label</dt><dd>${esc(item.labels.map((l) => `${l.name} – ${l.catno}`).join('; ')) || '—'}</dd>
        <dt>Format</dt><dd>${esc(item.formats.map((f) => [f.qty > 1 ? f.qty + '×' : '', f.name, ...(f.descriptions || []), f.text || ''].filter(Boolean).join(', ')).join(' + '))}</dd>
        <dt>Released</dt><dd>${esc((d && d.released) || item.year || '—')}${d && d.country ? ' · ' + esc(d.country) : ''}</dd>
        <dt>Genre</dt><dd>${esc([...item.genres, ...item.styles].join(', ')) || '—'}</dd>
        ${barcode.length ? `<dt>Barcode</dt><dd>${esc(barcode.join(', '))}</dd>` : ''}
        ${d && d.community ? `<dt>Community</dt><dd>${fmtInt(d.community.have)} have · ${fmtInt(d.community.want)} want${d.community.rating ? ` · rated ${d.community.rating.toFixed(2)} (${fmtInt(d.community.votes)})` : ''}</dd>` : ''}
        ${d ? `<dt>Market</dt><dd>${d.num_for_sale ? `${fmtInt(d.num_for_sale)} for sale from ${esc(money(d.lowest_price))}` : 'None for sale right now'}</dd>` : ''}
        <dt>${state.guest ? 'Added' : 'In your crate'}</dt><dd>${state.guest ? '' : esc(folderName(item.folder) || 'Uncategorized') + ' · added '}${esc((item.added || '').slice(0, 10))}</dd>
      </dl>
      <div class="links">
        ${d && safeUrl(d.uri) ? `<a class="btn" href="${esc(d.uri)}" target="_blank" rel="noopener">This pressing on Discogs</a>` : `<a class="btn" href="https://www.discogs.com/release/${item.id}" target="_blank" rel="noopener">This pressing on Discogs</a>`}
        <a class="btn" href="${wiki(q + ' album')}" target="_blank" rel="noopener">Album history · Wikipedia</a>
        <a class="btn" href="${allmusic(q)}" target="_blank" rel="noopener">AllMusic review</a>
      </div>
      <p id="d-loading" class="muted small" style="margin-top:12px">${d ? '' : '<span class="spin"></span> Loading tracklist and credits…'}</p>
    </div>
  </div>

  ${state.guest ? guestCopy(item) : `<section class="d-sec card mine" id="mine"><h2>Your copy</h2>${mineForm(item, d)}</section>`}

  ${!state.guest ? '<section class="d-sec card" id="phist" hidden></section>' : ''}
  ${!state.guest && item.master ? '<section class="d-sec card" id="upgrade"></section>' : ''}

  <section class="d-sec" id="history"><h2>Album history</h2><p class="muted small"><span class="spin"></span> Loading original release and pressings…</p></section>

  ${d && d.tracklist.length ? `<section class="d-sec"><h2>Tracklist</h2><div class="scroll"><table class="tracks"><tbody>${d.tracklist.map((t) => t.type === 'heading'
    ? `<tr><td colspan="3"><b>${esc(t.title)}</b></td></tr>`
    : `<tr><td>${esc(t.position)}</td><td>${esc(t.title)}${t.extraartists.length ? `<div class="tc">${esc(t.extraartists.map((a) => `${a.role}: ${a.name}`).join(' · '))}</div>` : ''}</td><td>${esc(t.duration)}</td></tr>`).join('')}</tbody></table></div></section>` : ''}

  ${d && d.extraartists.length ? `<section class="d-sec"><h2>Credits</h2><div class="credits">${d.extraartists.map((a) => `<div><b>${esc(a.name)}</b><small>${esc(a.role)}${a.tracks ? ` (tracks ${esc(a.tracks)})` : ''}</small></div>`).join('')}</div>
    <p style="margin-top:12px"><a class="btn" href="#map" data-focus="${esc(d.extraartists[0] ? 'a:' + d.extraartists[0].id : '')}">See these people in the mind map</a></p></section>` : ''}

  ${matrix.length || (d && d.companies.length) ? `<section class="d-sec"><h2>Pressing details</h2><dl class="kv">
    ${matrix.map((m) => `<dt>${esc(m.type)}${m.description ? ` (${esc(m.description)})` : ''}</dt><dd>${esc(m.value)}</dd>`).join('')}
    ${d ? d.companies.map((c) => `<dt>${esc(c.role)}</dt><dd>${esc(c.name)}</dd>`).join('') : ''}</dl></section>` : ''}

  ${d && d.notes ? `<section class="d-sec"><h2>Release notes</h2><p class="small" style="white-space:pre-line">${esc(d.notes)}</p></section>` : ''}`;

  if (!state.guest) { wireMine(item, d); wireUpgrade(item); priceHistory(item); }
  const mapLink = box.querySelector('[data-focus]');
  if (mapLink) mapLink.addEventListener('click', () => { try { sessionStorage.setItem('crate.mapfocus', String(item.id)); } catch { /* ignore */ } });
}

function guestCopy(item) {
  const rows = state.fields.filter((f) => noteValue(item, f)).map((f) => `<dt>${esc(f.name)}</dt><dd>${esc(noteValue(item, f))}</dd>`).join('');
  if (!item.rating && !rows) return '';
  return `<section class="d-sec card"><h2>This copy</h2><dl class="kv">${item.rating ? `<dt>Rating</dt><dd>${'★'.repeat(item.rating)}</dd>` : ''}${rows}</dl></section>`;
}

function mineForm(item, d) {
  const fields = state.fields.slice().sort((a, b) => a.position - b.position);
  const plays = playsOf(item);
  return `
    <div class="row" style="justify-content:space-between"><span class="small" id="m-plays">${plays.length ? `Played <b>${plays.length}</b> time${plays.length > 1 ? 's' : ''} · last ${esc(new Date(plays[0].at).toLocaleDateString())}` : 'No plays logged yet'}</span>
      <button id="m-play">Log a play now</button></div>
    <div><span class="small muted">Your rating</span>
      <div class="stars" id="stars">${[1, 2, 3, 4, 5].map((n) => `<button type="button" data-r="${n}" class="${n <= item.rating ? 'on' : ''}" aria-label="${n} star${n > 1 ? 's' : ''}">★</button>`).join('')}</div></div>
    <div class="grid2">
      ${fields.map((f) => {
        const v = noteValue(item, f);
        if (f.type === 'dropdown') {
          return `<label class="field">${esc(f.name)}<select data-field="${f.id}"><option value="">—</option>${(f.options || []).map((o) => `<option ${o === v ? 'selected' : ''}>${esc(o)}</option>`).join('')}</select></label>`;
        }
        return '';
      }).join('')}
      ${state.folders.length > 2 ? `<label class="field">Folder<select id="m-folder">${state.folders.filter((f) => f.id !== 0).map((f) => `<option value="${f.id}" ${f.id === item.folder ? 'selected' : ''}>${esc(f.name)}</option>`).join('')}</select></label>` : ''}
    </div>
    ${fields.filter((f) => f.type !== 'dropdown').map((f) => `<label class="field">${esc(f.name)}<textarea data-field="${f.id}" rows="${f.lines || 3}">${esc(noteValue(item, f))}</textarea></label>`).join('')}
    <div id="m-value" class="small muted"></div>
    <div class="row">
      <button class="primary" id="m-save" disabled>Save to Discogs</button>
      <button class="danger" id="m-remove">Remove from collection</button>
    </div>`;
}

function wireMine(item, d) {
  const root = box.querySelector('#mine');
  let rating = item.rating;
  const save = root.querySelector('#m-save');
  const dirty = () => { save.disabled = false; };
  root.querySelectorAll('#stars button').forEach((b) => b.addEventListener('click', () => {
    const n = Number(b.dataset.r);
    rating = rating === n ? 0 : n;
    root.querySelectorAll('#stars button').forEach((x) => x.classList.toggle('on', Number(x.dataset.r) <= rating));
    dirty();
  }));
  root.querySelectorAll('[data-field], #m-folder').forEach((x) => x.addEventListener('input', () => { dirty(); if (x.dataset.field) showValue(item, root); }));

  save.addEventListener('click', async () => {
    save.disabled = true; save.innerHTML = '<span class="spin"></span> Saving…';
    const api = state.api;
    const next = { ...item, notes: item.notes.map((n) => ({ ...n })) };
    try {
      for (const el of root.querySelectorAll('[data-field]')) {
        const fid = Number(el.dataset.field);
        const val = el.value;
        const cur = item.notes.find((n) => n.field_id === fid);
        if ((cur ? cur.value : '') === val) continue;
        await api.setField(item.folder, item.id, item.instance, fid, val);
        next.notes = next.notes.filter((n) => n.field_id !== fid).concat(val ? [{ field_id: fid, value: val }] : []);
      }
      const fsel = root.querySelector('#m-folder');
      const changes = {};
      if (rating !== item.rating) changes.rating = rating;
      if (fsel && Number(fsel.value) !== item.folder) changes.folder_id = Number(fsel.value);
      if (Object.keys(changes).length) {
        await api.setInstance(item.folder, item.id, item.instance, changes);
        if ('rating' in changes) next.rating = rating;
        if ('folder_id' in changes) next.folder = changes.folder_id;
      }
      Object.assign(item, next);
      await updateItem(item);
      toast('Saved to Discogs');
      save.innerHTML = 'Saved';
    } catch (e) {
      toast('Discogs did not accept the change: ' + e.message, true);
      save.disabled = false; save.innerHTML = 'Save to Discogs';
    }
  });

  root.querySelector('#m-play').addEventListener('click', async (ev) => {
    ev.currentTarget.disabled = true;
    await logPlay({ instance: item.instance, id: item.id, artist: item.artist, title: item.title, thumb: item.thumb });
    const n = playsOf(item).length;
    root.querySelector('#m-plays').innerHTML = `Played <b>${n}</b> time${n > 1 ? 's' : ''} · last ${esc(new Date().toLocaleDateString())}`;
    toast('Play logged');
  });

  const rm = root.querySelector('#m-remove');
  let armed = false;
  rm.addEventListener('click', async () => {
    if (!armed) { armed = true; rm.textContent = 'Tap again to remove from Discogs'; setTimeout(() => { armed = false; rm.textContent = 'Remove from collection'; }, 4000); return; }
    rm.disabled = true; rm.innerHTML = '<span class="spin"></span> Removing…';
    try {
      await state.api.removeInstance(item.folder, item.id, item.instance);
      await removeItem(item);
      toast('Removed from your Discogs collection');
      location.hash = 'records';
    } catch (e) {
      toast('Could not remove: ' + e.message, true);
      rm.disabled = false; rm.textContent = 'Remove from collection';
    }
  });
  if (d) loadPrices(item, root);
}

const priceCache = new Map();
async function loadPrices(item, root) {
  if (!priceCache.has(item.id)) {
    try { priceCache.set(item.id, await getPrices(item.id, true)); } catch { priceCache.set(item.id, null); }
  }
  if (openFor === item.instance) showValue(item, root);
}
function showValue(item, root) {
  const out = root.querySelector('#m-value');
  const ps = priceCache.get(item.id);
  if (!out || !ps || !Object.keys(ps).length) return;
  const mcSel = [...root.querySelectorAll('select[data-field]')].find((s) => (s.closest('label').textContent || '').toLowerCase().includes('media'));
  const cond = mcSel ? mcSel.value : '';
  const hit = cond && ps[cond];
  out.innerHTML = hit
    ? `Discogs suggested price at <b>${esc(cond)}</b>: <b>${esc(money(hit))}</b>`
    : `Discogs suggested prices: ${Object.entries(ps).slice(0, 4).map(([k, v]) => `${esc(k.replace(/\s*\(.*\)/, ''))} ${esc(money(v))}`).join(' · ')}`;
}

async function loadHistory(item, d) {
  const sec = box.querySelector('#history');
  const mid = d.master_id || item.master;
  if (!mid) {
    sec.innerHTML = `<h2>Album history</h2><p class="muted small">Discogs has this as a standalone release (no master), so this is the only version listed.</p>`;
    return;
  }
  try {
    const [m, v] = await Promise.all([state.api.master(mid), state.api.masterVersions(mid, 1, 100)]);
    if (openFor !== item.instance) return;
    const versions = v.versions || [];
    const total = v.pagination ? v.pagination.items : versions.length;
    const countries = new Set(versions.map((x) => x.country).filter(Boolean));
    const first = m.year;
    const mineYear = d.year || item.year;
    const isOriginal = m.main_release === item.id;
    sec.innerHTML = `<h2>Album history</h2>
      <p>${first ? `First released in <b>${first}</b>. ` : ''}Discogs lists <b>${fmtInt(total)}</b> versions${countries.size ? ` from ${countries.size}+ countries` : ''}.
      ${mineYear && first ? (mineYear === first ? 'Your copy is from the original release year.' : `Your copy is a ${mineYear > first ? 'later' : 'earlier-dated'} pressing (${mineYear}), ${Math.abs(mineYear - first)} years after the original.`) : ''}
      ${isOriginal ? 'Discogs marks your pressing as the main release.' : ''}</p>
      <div class="links" style="margin-bottom:14px">
        <a class="btn" href="${esc(safeUrl(m.uri) || `https://www.discogs.com/master/${mid}`)}" target="_blank" rel="noopener">All versions on Discogs</a>
      </div>
      <ul class="versions">${versions.map((x) => `<li class="${x.id === item.id ? 'me' : ''}"><span>${esc([x.released || '', x.country || '', x.label || '', x.catno || ''].filter(Boolean).join(' · '))}<br><small class="muted">${esc(x.format || '')}</small></span><span>${x.id === item.id ? 'Yours' : `<a href="https://www.discogs.com/release/${x.id}" target="_blank" rel="noopener">View</a>`}</span></li>`).join('')}</ul>
      ${total > versions.length ? `<p class="small muted">Showing the first ${versions.length}.</p>` : ''}`;
  } catch (e) {
    sec.innerHTML = `<h2>Album history</h2><p class="err small">Could not load: ${esc(e.message)}</p>`;
  }
}

async function wireUpgrade(item) {
  const box = box_();
  if (!box) return;
  await loadMarket();
  const cand = upgradeCandidates().find((x) => x.i.instance === item.instance);
  const paint = (c) => {
    const sale = c ? c.versions.filter((v) => v.forSale > 0).sort((a, b) => a.lowest - b.lowest) : [];
    box.innerHTML = `<h2>Upgrade</h2>
      <p class="small">${cand ? `Yours is ${cand.reissue ? 'a reissue' : ''}${cand.reissue && cand.worn ? ' in ' : cand.worn ? 'graded ' : ''}${cand.worn ? esc(cand.cond) : ''}. ` : ''}${c ? (c.masterYear ? `Original ${c.masterYear} pressings for sale: <b>${sale.length}</b> of ${c.versions.length}.` : 'No original release year on Discogs.') : 'Check Discogs for original pressings of this album for sale.'}</p>
      ${sale.length ? `<ul class="versions">${sale.map((v) => `<li><span>${esc([String(v.released || '').slice(0, 4), v.country, v.label, v.catno].filter(Boolean).join(' · '))}<br><small class="muted">${esc(v.format || '')} · ${v.forSale} for sale</small></span><span><b>${esc(money(v.lowest))}</b> <a href="https://www.discogs.com/sell/release/${v.id}" target="_blank" rel="noopener">Listings</a></span></li>`).join('')}</ul>` : ''}
      <div class="row" style="margin-top:10px"><button id="up-go">${c ? 'Check again' : 'Find original pressings'}</button>${c ? `<span class="small muted">Checked ${esc(new Date(c.at).toLocaleDateString())}</span>` : ''}</div>`;
    box.querySelector('#up-go').onclick = async (e) => {
      e.currentTarget.disabled = true; e.currentTarget.innerHTML = '<span class="spin"></span> Checking pressings…';
      try { paint(await checkUpgrade(item, true)); } catch (err) { toast('Could not check: ' + err.message, true); paint(c); }
    };
  };
  if (!cand && !market.checks.get('u:' + item.instance)) { box.remove(); return; }
  paint(market.checks.get('u:' + item.instance));
}
function box_() { return document.querySelector('#sheet-content #upgrade'); }

let phCleanup = null;
async function priceHistory(item) {
  const box = document.querySelector('#sheet-content #phist');
  if (!box) return;
  const hist = (await monthHistory()).filter((h) => h.per && h.per[item.instance]);
  if (!hist.length) return;
  const sug = hist.map((h) => h.per[item.instance][0]); const low = hist.map((h) => h.per[item.instance][1]);
  const cur = sug[sug.length - 1] ?? low[low.length - 1];
  const firstV = sug[0] ?? low[0];
  box.hidden = false;
  box.innerHTML = `<h2>Price history</h2>
    <p class="small">${hist.length > 1 ? `Now ${esc(money(cur))}, ${cur >= firstV ? 'up' : 'down'} ${esc(money(Math.abs(cur - firstV)))} since ${esc(monthLabel(hist[0].month))}.` : `Tracking since ${esc(monthLabel(hist[0].month))}: ${esc(money(cur))}. The line appears after next month’s snapshot.`}</p>
    ${hist.length > 1 ? '<div class="fig" style="min-height:170px;height:180px"><svg id="ph-svg"></svg></div><p class="legend small"><span><i style="background:var(--ink)"></i>Suggested for your condition</span><span><i style="background:var(--red)"></i>Lowest listed</span></p>' : ''}
    <p class="small" style="margin:6px 0 0"><a href="#prices">All price trends ›</a></p>`;
  const svg = box.querySelector('#ph-svg');
  if (phCleanup) phCleanup();
  if (svg) phCleanup = lineChart(svg, hist.map((h) => monthLabel(h.month)), [{ label: 'Suggested', color: 'var(--ink)', values: sug }, { label: 'Lowest', color: 'var(--red)', values: low }]);
}
