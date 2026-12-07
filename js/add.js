import { state, esc, safeUrl, toast, fieldByName, getDetail, syncRecent } from './core.js';
import * as store from './store.js';
import { askClaude, parseJSON, photoToBase64, IDENTIFY_SYSTEM } from './ai.js';
import { scanBarcode } from './barcode.js';

// Flow state survives tab switches.
const flow = { photos: [], info: null, cands: null, chosen: null, busy: '', advice: '', added: null };
export function prefillAdd(info, photos) {
  Object.assign(flow, { photos: photos || [], info: { ...blankInfo(), ...info, catalog_numbers: info.catalog_numbers || [], matrix_runout: info.matrix_runout || [] }, cands: null, chosen: null, advice: info.advice || '', autoSearch: true });
}
const blankInfo = () => ({ artist: '', title: '', label: '', catalog_numbers: [], barcode: '', country: '', year: '', format: 'Vinyl', format_details: [], matrix_runout: [] });

const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
const digits = (s) => String(s || '').replace(/\D/g, '');
const COUNTRY = { usa: 'us', unitedstates: 'us', us: 'us', uk: 'uk', unitedkingdom: 'uk', england: 'uk', greatbritain: 'uk', germany: 'germany', westgermany: 'germany', japan: 'japan', canada: 'canada', france: 'france', netherlands: 'netherlands', holland: 'netherlands', europe: 'europe', eu: 'europe', italy: 'italy', australia: 'australia' };
const ctry = (s) => COUNTRY[norm(String(s).replace(/^made in/i, ''))] || norm(s);

function score(c, info) {
  let s = 0; const why = [];
  const bc = digits(info.barcode);
  if (bc.length >= 8 && (c.barcode || []).some((b) => digits(b).includes(bc) || (digits(b).length >= 8 && bc.includes(digits(b))))) { s += 60; why.push('barcode'); }
  const cats = (info.catalog_numbers || []).map(norm).filter((x) => x.length >= 3);
  const ccat = norm(c.catno);
  if (cats.some((x) => ccat === x || String(c.catno || '').split(/[,;]/).map(norm).includes(x))) { s += 35; why.push('catalog number'); }
  else if (cats.some((x) => ccat.includes(x) || (ccat.length >= 4 && x.includes(ccat)))) { s += 18; why.push('similar cat no.'); }
  if (info.label && (c.label || []).some((l) => norm(l).includes(norm(info.label)) || norm(info.label).includes(norm(l)))) { s += 8; why.push('label'); }
  if (info.country && c.country && ctry(info.country) === ctry(c.country)) { s += 10; why.push('country'); }
  if (info.year && String(c.year) === String(info.year).slice(0, 4)) { s += 8; why.push('year'); }
  const fmts = (c.format || []).map(norm);
  if (info.format && fmts.includes(norm(info.format))) s += 4;
  for (const d of info.format_details || []) if (fmts.some((f) => f && (f.includes(norm(d)) || norm(d).includes(f)))) { s += 3; why.push(d); }
  if (info.title && norm(c.title).includes(norm(info.title))) s += 6;
  if (info.artist && norm(c.title).includes(norm(info.artist).slice(0, 12))) s += 4;
  return { s, why };
}

async function findCandidates(info, onStep) {
  const api = state.api;
  const seen = new Map();
  const addAll = (r) => { for (const x of (r && r.results) || []) if (x.type === 'release' && !seen.has(x.id)) seen.set(x.id, x); };
  const bc = digits(info.barcode);
  if (bc.length >= 8) { onStep('Searching by barcode…'); addAll(await api.search({ barcode: bc, type: 'release' })); }
  for (const cat of (info.catalog_numbers || []).filter(Boolean).slice(0, 2)) {
    onStep(`Searching catalog number ${cat}…`);
    const r = await api.search({ catno: cat, artist: info.artist, type: 'release' });
    addAll(r);
    if (!r.results || !r.results.length) addAll(await api.search({ catno: cat, type: 'release' }));
  }
  if (info.artist || info.title) {
    onStep('Searching artist and title…');
    addAll(await api.search({ artist: info.artist, release_title: info.title, type: 'release', format: info.format && info.format !== 'Other' ? info.format : '' }));
    if (seen.size < 3) addAll(await api.search({ q: `${info.artist} ${info.title}`.trim(), type: 'release' }));
  }
  let list = [...seen.values()].map((c) => ({ c, ...score(c, info) })).sort((a, b) => b.s - a.s).slice(0, 12);
  // Check the leaders against runout/matrix and barcode in the full release data.
  const mx = (info.matrix_runout || []).map(norm).filter((x) => x.length >= 4);
  if (mx.length || bc.length >= 8) {
    for (const x of list.slice(0, 5)) {
      onStep(`Checking pressing details of ${x.c.title}…`);
      try {
        const d = await getDetail(x.c.id, true);
        const idv = d.identifiers.map((i) => norm(i.value));
        if (mx.length && mx.some((m) => idv.some((v) => v.includes(m) || (v.length >= 6 && m.includes(v))))) { x.s += 40; x.why.push('runout etching'); }
      } catch { /* ignore */ }
    }
    list.sort((a, b) => b.s - a.s);
  }
  return list;
}

export function renderAdd(el) {
  const key = store.setting('anthropic');
  el.onclick = null;
  const info = flow.info || blankInfo();
  const mc = fieldByName('Media Condition');
  const sc = fieldByName('Sleeve Condition');
  const nf = fieldByName('Notes');
  const opts = (f) => (f && f.options ? f.options.map((o) => `<option>${esc(o)}</option>`).join('') : '');

  el.innerHTML = `
  <section class="band steps">
    <div class="seg" role="tablist"><a href="#snap">Log what’s playing</a><a class="on" href="#add">Add a record</a></div>
    <div><h1>Add a record</h1>
    <p class="muted">Photograph it, confirm the exact pressing, and it goes straight into your Discogs collection.</p></div>

    <div class="card">
      <div class="step-n">1 · PHOTOS</div>
      <p class="small">Front cover for the album, plus the <b>back cover</b> (barcode, catalog number) or the <b>label</b> to pin the exact pressing. The runout etching helps for older records.</p>
      ${key ? '' : '<p class="small err">No Anthropic key saved, so photo reading is off. Add one in <a href="#settings">Settings</a>, or type the details in step 2.</p>'}
      <div class="shots" id="shots">${flow.photos.map((p, i) => `<figure><img src="${p.preview}" alt="Photo ${i + 1}"><button data-rm="${i}" aria-label="Remove photo">×</button></figure>`).join('')}</div>
      <label class="drop" style="margin-top:12px">
        <input type="file" id="file" accept="image/*" multiple>
        <span class="btn">${flow.photos.length ? 'Add another photo' : 'Take or choose photos'}</span>
        <span class="small muted">Up to 4 photos. They are sent only to Anthropic to read the text.</span>
      </label>
      <div class="row" style="margin-top:12px"><button class="primary" id="identify" ${flow.photos.length && key ? '' : 'disabled'}>Identify this record</button>
        <button id="scan">Scan barcode (free)</button></div>
      <p class="small muted" style="margin:8px 0 0">Barcodes exist on most records from the early 1980s on. Older pressings need photos.</p>
    </div>

    <div class="card">
      <div class="step-n">2 · DETAILS</div>
      ${flow.advice ? `<p class="small" style="color:var(--amber)">${esc(flow.advice)}</p>` : ''}
      <form id="info" class="grid2" autocomplete="off">
        <label class="field">Artist<input name="artist" value="${esc(info.artist)}"></label>
        <label class="field">Title<input name="title" value="${esc(info.title)}"></label>
        <label class="field">Catalog number(s)<input name="catalog_numbers" value="${esc((info.catalog_numbers || []).join(', '))}"></label>
        <label class="field">Barcode<input name="barcode" inputmode="numeric" value="${esc(info.barcode)}"></label>
        <label class="field">Label<input name="label" value="${esc(info.label)}"></label>
        <label class="field">Country<input name="country" value="${esc(info.country)}"></label>
        <label class="field">Year<input name="year" inputmode="numeric" value="${esc(info.year)}"></label>
        <label class="field">Format<select name="format">${['Vinyl', 'CD', 'Cassette', 'Other'].map((f) => `<option ${f === info.format ? 'selected' : ''}>${f}</option>`).join('')}</select></label>
        <label class="field" style="grid-column:1/-1">Runout / matrix<input name="matrix_runout" value="${esc((info.matrix_runout || []).join(' | '))}"></label>
      </form>
      <div class="row" style="margin-top:12px"><button class="primary" id="search">Find matching pressings</button></div>
    </div>

    <div class="card" id="c3">
      <div class="step-n">3 · PRESSING</div>
      <div id="cands">${flow.cands ? '' : '<p class="small muted">Matches appear here.</p>'}</div>
    </div>

    <div class="card" id="c4" ${flow.chosen ? '' : 'hidden'}>
      <div class="step-n">4 · YOUR COPY</div>
      <div class="grid2" style="margin-top:8px">
        ${mc ? `<label class="field">Media condition<select id="a-mc"><option value="">—</option>${opts(mc)}</select></label>` : ''}
        ${sc ? `<label class="field">Sleeve condition<select id="a-sc"><option value="">—</option>${opts(sc)}</select></label>` : ''}
        ${state.folders.length > 2 ? `<label class="field">Folder<select id="a-folder">${state.folders.filter((f) => f.id !== 0).map((f) => `<option value="${f.id}" ${f.id === 1 ? 'selected' : ''}>${esc(f.name)}</option>`).join('')}</select></label>` : ''}
      </div>
      ${nf ? '<label class="field" style="margin-top:12px">Notes<textarea id="a-notes" rows="2"></textarea></label>' : ''}
      <p class="small muted" id="dupe"></p>
      <div class="row" style="margin-top:12px"><button class="primary" id="addbtn">Add to my Discogs collection</button><button id="reset">Start over</button></div>
    </div>
    <p id="status" class="small muted" aria-live="polite">${esc(flow.busy)}</p>
  </section>`;

  const status = el.querySelector('#status');
  const setBusy = (m) => { flow.busy = m; status.innerHTML = m ? `<span class="spin"></span> ${esc(m)}` : ''; };
  const readForm = () => {
    const f = new FormData(el.querySelector('#info'));
    return {
      artist: f.get('artist').trim(), title: f.get('title').trim(), label: f.get('label').trim(),
      catalog_numbers: f.get('catalog_numbers').split(',').map((s) => s.trim()).filter(Boolean),
      barcode: f.get('barcode').trim(), country: f.get('country').trim(), year: f.get('year').trim(), format: f.get('format'),
      format_details: (flow.info && flow.info.format_details) || [],
      matrix_runout: f.get('matrix_runout').split('|').map((s) => s.trim()).filter(Boolean),
    };
  };

  el.querySelector('#file').addEventListener('change', async (e) => {
    const files = [...e.target.files].slice(0, 4 - flow.photos.length);
    for (const file of files) {
      try { flow.photos.push(await photoToBase64(file)); } catch (err) { toast(err.message, true); }
    }
    renderAdd(el);
  });
  el.querySelector('#shots').addEventListener('click', (e) => {
    const b = e.target.closest('[data-rm]');
    if (b) { flow.photos.splice(Number(b.dataset.rm), 1); renderAdd(el); }
  });

  el.querySelector('#scan').addEventListener('click', async () => {
    const code = await scanBarcode();
    if (!code) return;
    Object.assign(flow, { info: { ...blankInfo(), barcode: code }, cands: null, chosen: null, advice: '', autoSearch: true });
    renderAdd(el);
  });

  el.querySelector('#identify').addEventListener('click', async (ev) => {
    ev.currentTarget.disabled = true;
    setBusy('Reading the photos…');
    try {
      const content = [
        ...flow.photos.map((p) => ({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: p.base64 } })),
        { type: 'text', text: 'Identify this release. Photos may show the front, back, labels or runout.' },
      ];
      const { text } = await askClaude({ key: store.setting('anthropic'), model: store.setting('model'), system: IDENTIFY_SYSTEM, content, maxTokens: 1200 });
      const r = parseJSON(text);
      if (r.is_music_release === false) { setBusy(''); toast('That does not look like a record, CD or tape. Try another photo.', true); renderAdd(el); return; }
      flow.info = { ...blankInfo(), ...r, catalog_numbers: r.catalog_numbers || [], matrix_runout: r.matrix_runout || [] };
      flow.advice = r.advice || '';
      flow.cands = null; flow.chosen = null;
      renderAdd(el);
      el.querySelector('#search').click();
    } catch (e) {
      setBusy('');
      toast(e.message, true);
      renderAdd(el);
    }
  });

  el.querySelector('#search').addEventListener('click', async (ev) => {
    const btn = ev.currentTarget;
    const inf = readForm();
    if (!inf.artist && !inf.title && !inf.barcode && !inf.catalog_numbers.length) { toast('Enter at least an artist, title, barcode or catalog number.', true); return; }
    flow.info = inf;
    btn.disabled = true;
    try {
      flow.cands = await findCandidates(inf, setBusy);
      flow.chosen = flow.cands.length && flow.cands[0].s >= 30 ? flow.cands[0].c : null;
    } catch (e) { toast('Discogs search failed: ' + e.message, true); flow.cands = []; }
    setBusy('');
    btn.disabled = false;
    paintCands();
  });

  function paintCands() {
    const box = el.querySelector('#cands');
    if (!flow.cands) return;
    if (!flow.cands.length) { box.innerHTML = '<p class="small">No matches on Discogs. Check the spelling or catalog number and search again.</p>'; return; }
    const top = flow.cands[0].s;
    box.innerHTML = `<p class="small muted">${top >= 60 ? 'Strong match found. Confirm it’s the one in your hands.' : top >= 30 ? 'Likely match. Check the label and catalog number against your copy.' : 'No exact pressing identified. Pick the closest, or add a back-cover or label photo for a better match.'}</p>
      <ul class="cands">${flow.cands.map(({ c, s, why }, i) => {
        const owned = state.items.filter((x) => x.id === c.id).length;
        return `<li><label class="cand ${flow.chosen && flow.chosen.id === c.id ? 'sel' : ''}">
          <input type="radio" name="cand" value="${i}" ${flow.chosen && flow.chosen.id === c.id ? 'checked' : ''}>
          ${safeUrl(c.thumb) ? `<img src="${esc(c.thumb)}" alt="" loading="lazy">` : '<span class="noimg"></span>'}
          <span><b>${esc(c.title)}</b><br><span class="small">${esc([c.year, c.country, (c.label || [])[0], c.catno].filter(Boolean).join(' · '))}</span><br>
          <span class="small muted">${esc((c.format || []).join(', '))}</span><br>
          ${why.length ? `<span class="why">Matches ${esc(why.join(', '))}</span>` : ''}${i === 0 && s >= 30 ? ' <span class="badge good">Best match</span>' : ''}${owned ? ` <span class="badge warn">You own ${owned}</span>` : ''}
          · <a href="https://www.discogs.com/release/${c.id}" target="_blank" rel="noopener">Check on Discogs</a></span>
        </label></li>`;
      }).join('')}</ul>`;
    box.querySelectorAll('input[name=cand]').forEach((r) => r.addEventListener('change', () => {
      flow.chosen = flow.cands[Number(r.value)].c;
      box.querySelectorAll('.cand').forEach((x) => x.classList.toggle('sel', x.contains(r)));
      showStep4();
    }));
    showStep4();
  }

  function showStep4() {
    const c4 = el.querySelector('#c4');
    c4.hidden = !flow.chosen;
    if (!flow.chosen) return;
    const owned = state.items.filter((x) => x.id === flow.chosen.id).length;
    el.querySelector('#dupe').textContent = owned ? `You already have ${owned} cop${owned > 1 ? 'ies' : 'y'} of this pressing. Adding creates another copy.` : '';
  }

  el.querySelector('#reset').addEventListener('click', () => {
    Object.assign(flow, { photos: [], info: null, cands: null, chosen: null, busy: '', advice: '', added: null });
    renderAdd(el);
  });

  el.querySelector('#addbtn').addEventListener('click', async (ev) => {
    const btn = ev.currentTarget;
    const c = flow.chosen;
    if (!c) return;
    btn.disabled = true; btn.innerHTML = '<span class="spin"></span> Adding…';
    const fsel = el.querySelector('#a-folder');
    const folder = fsel ? Number(fsel.value) : 1;
    try {
      const res = await state.api.addToCollection(c.id, folder);
      const inst = res.instance_id;
      const writes = [[mc, el.querySelector('#a-mc')], [sc, el.querySelector('#a-sc')], [nf, el.querySelector('#a-notes')]];
      for (const [f, input] of writes) {
        if (f && input && input.value) {
          try { await state.api.setField(folder, c.id, inst, f.id, input.value); } catch (e) { toast(`Added, but ${f.name} was not saved: ${e.message}`, true); }
        }
      }
      await syncRecent();
      toast('Added to your Discogs collection');
      Object.assign(flow, { photos: [], info: null, cands: null, chosen: null, busy: '', advice: '' });
      location.hash = 'r-' + inst;
    } catch (e) {
      toast('Discogs did not add it: ' + e.message, true);
      btn.disabled = false; btn.textContent = 'Add to my Discogs collection';
    }
  });

  if (flow.cands) paintCands();
  if (flow.busy) setBusy(flow.busy);
  if (flow.autoSearch) { flow.autoSearch = false; el.querySelector('#search').click(); }
}
