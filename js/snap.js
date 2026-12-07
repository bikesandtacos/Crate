import { state, esc, toast, fmtInt, logPlay, removePlay, matchOwned, countBy } from './core.js';
import * as store from './store.js';
import { askClaude, parseJSON, photoToBase64, IDENTIFY_SYSTEM } from './ai.js';
import { prefillAdd } from './add.js';
import { scanBarcode } from './barcode.js';
import { getDetail } from './core.js';

const snap = { photo: null, info: null, matches: null, busy: '', q: '' };

function when(iso) {
  const d = new Date(iso);
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const diff = Math.floor((today - new Date(d.getFullYear(), d.getMonth(), d.getDate())) / 864e5);
  const time = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  return diff <= 0 ? `Today ${time}` : diff === 1 ? `Yesterday ${time}` : diff < 7 ? `${d.toLocaleDateString([], { weekday: 'short' })} ${time}` : d.toLocaleDateString();
}

export function renderSnap(el) {
  const key = store.setting('anthropic');
  el.onclick = null;
  const weekAgo = Date.now() - 7 * 864e5;
  const monthAgo = Date.now() - 30 * 864e5;
  const week = state.plays.filter((p) => Date.parse(p.at) > weekAgo).length;
  const top = countBy(state.plays.filter((p) => Date.parse(p.at) > monthAgo), (p) => `${p.artist} — ${p.title}`).slice(0, 5);

  el.innerHTML = `
  <section class="band steps">
    <div class="seg" role="tablist"><a class="on" href="#snap">Log what’s playing</a><a href="#add">Add a record</a></div>
    <div><h1>On the turntable</h1>
      <p class="muted">Snap the sleeve or label of what you’re spinning and it’s logged. Your plays shape Explore suggestions.</p></div>

    <div class="card">
      <label class="drop snapdrop">
        <input type="file" id="sn-file" accept="image/*">
        ${snap.photo ? `<img src="${snap.photo.preview}" alt="Your photo" class="snapimg">` : '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 8h3l2-3h6l2 3h3v11H4Z"/><circle cx="12" cy="13" r="3.5"/></svg>'}
        <span class="btn primary">${snap.photo ? 'Snap another' : 'Snap what’s playing'}</span>
        ${key ? '<span class="small muted">About 2¢ per photo on your Anthropic key.</span>' : '<span class="small err">Add an Anthropic key in Settings to log by photo, or search below (free).</span>'}
      </label>
      <div class="row" style="justify-content:center;margin-top:10px"><button id="sn-scan">Scan barcode instead (free)</button></div>
      <p class="small muted" id="sn-status" aria-live="polite">${snap.busy ? `<span class="spin"></span> ${esc(snap.busy)}` : ''}</p>
      <div id="sn-result"></div>
    </div>

    <div class="card">
      <h3>Or find it in your crate</h3>
      <input type="search" id="sn-q" placeholder="Artist or title" value="${esc(snap.q)}" aria-label="Search your collection to log a play">
      <ul class="plist" id="sn-hits" style="margin-top:8px"></ul>
    </div>

    <div class="card">
      <div class="row" style="justify-content:space-between"><h3 style="margin:0">Recent plays</h3><span class="small muted">${fmtInt(week)} this week · ${fmtInt(state.plays.length)} total</span></div>
      ${top.length ? `<p class="small" style="margin:10px 0 6px"><b>Most played, last 30 days:</b> ${top.map(([k, c]) => `${esc(k)} (${c})`).join(' · ')}</p>` : ''}
      <ul class="plays">${state.plays.slice(0, 40).map((p) => `<li>
        ${p.thumb ? `<img src="${esc(p.thumb)}" alt="" loading="lazy">` : '<span class="noimg"></span>'}
        ${p.instance ? `<a href="#r-${p.instance}"><b>${esc(p.title)}</b><small>${esc(p.artist)}</small></a>` : `<span><b>${esc(p.title)}</b><small>${esc(p.artist)} · not in crate</small></span>`}
        <span class="small muted nowrap">${esc(when(p.at))}</span>
        <button class="x" data-unplay="${esc(p.at)}" aria-label="Remove this play">×</button></li>`).join('') || '<li class="small muted">Nothing logged yet.</li>'}</ul>
      <p class="small muted" style="margin-top:10px">Plays are saved on this device.</p>
    </div>
  </section>`;

  const result = el.querySelector('#sn-result');

  const paintResult = () => {
    if (!snap.info) { result.innerHTML = ''; return; }
    const m = snap.matches || [];
    if (m.length) {
      const best = m[0].i;
      result.innerHTML = `<div class="nowplaying">
        ${best.cover || best.thumb ? `<img src="${esc(best.cover || best.thumb)}" alt="">` : '<span class="noimg"></span>'}
        <div><p class="small muted" style="margin:0">From your crate</p><h2 style="margin:2px 0">${esc(best.title)}</h2><p style="margin:0 0 10px">${esc(best.artist)}${best.year ? ` · ${best.year}` : ''}</p>
        <button class="primary" data-log="${best.instance}">Log this play</button></div></div>
        ${m.length > 1 ? `<p class="small muted" style="margin:12px 0 4px">Or one of these copies:</p><ul class="plist">${m.slice(1).map((x) => `<li><button data-log="${x.i.instance}"><span>${esc(x.i.title)}<br><small>${esc(x.i.artist)} · ${esc(x.i.labels[0] ? x.i.labels[0].catno : '')}</small></span><small>Log</small></button></li>`).join('')}</ul>` : ''}`;
    } else {
      result.innerHTML = `<p><b>${esc(snap.info.artist)} — ${esc(snap.info.title)}</b> isn’t in your Discogs collection.</p>
        <div class="row"><button class="primary" id="sn-add">Add it to my collection</button><button id="sn-anyway">Log the play anyway</button></div>`;
      el.querySelector('#sn-add').onclick = () => { prefillAdd(snap.info, snap.photo ? [snap.photo] : []); location.hash = 'add'; };
      el.querySelector('#sn-anyway').onclick = async () => { await logPlay({ artist: snap.info.artist, title: snap.info.title }); toast('Play logged'); snap.info = null; snap.photo = null; renderSnap(el); };
    }
  };

  const logInstance = async (inst) => {
    const it = state.items.find((i) => i.instance === inst);
    if (!it) return;
    await logPlay({ instance: it.instance, id: it.id, artist: it.artist, title: it.title, thumb: it.thumb });
    toast(`Logged: ${it.title}`);
    snap.info = null; snap.photo = null; snap.matches = null; snap.q = '';
    renderSnap(el);
  };
  el.onclick = (e) => {
    const b = e.target.closest('[data-log]');
    if (b) { b.disabled = true; logInstance(Number(b.dataset.log)); return; }
    const u = e.target.closest('[data-unplay]');
    if (u) removePlay(u.dataset.unplay).then(() => renderSnap(el));
  };

  el.querySelector('#sn-file').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    if (!store.setting('anthropic')) { toast('Add an Anthropic API key in Settings first.', true); return; }
    try { snap.photo = await photoToBase64(file); } catch (err) { toast(err.message, true); return; }
    snap.info = null; snap.matches = null; snap.busy = 'Reading the sleeve…';
    renderSnap(el);
    try {
      const { text } = await askClaude({
        key: store.setting('anthropic'), model: store.setting('model'), system: IDENTIFY_SYSTEM, maxTokens: 900,
        content: [{ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: snap.photo.base64 } }, { type: 'text', text: 'Identify this release (it is playing now).' }],
      });
      const r = parseJSON(text);
      if (r.is_music_release === false) toast('Couldn’t spot a record in that photo. Try the sleeve or label straight on.', true);
      else { snap.info = r; snap.matches = matchOwned(r); }
    } catch (err) { toast(err.message, true); }
    snap.busy = '';
    if (location.hash === '#snap') renderSnap(el);
  });

  el.querySelector('#sn-scan').addEventListener('click', async () => {
    const code = await scanBarcode();
    if (!code) return;
    snap.busy = 'Looking up barcode…'; snap.photo = null; snap.info = null; snap.matches = null;
    renderSnap(el);
    try {
      const digits = (s) => String(s || '').replace(/\D/g, '');
      // 1) Owned records whose cached release data carries this barcode.
      let owned = state.items.filter((i) => { const d = state.details.get(i.id); return d && d.identifiers.some((x) => x.type === 'Barcode' && digits(x.value).includes(code)); });
      let info = null;
      if (!owned.length) {
        // 2) Ask Discogs which release it is, then look for it (or its album) in the collection.
        const r = await state.api.search({ barcode: code, type: 'release', per_page: 10 });
        const res = (r && r.results) || [];
        owned = state.items.filter((i) => res.some((x) => x.id === i.id));
        if (!owned.length) { const masters = new Set(res.map((x) => x.master_id).filter(Boolean)); owned = state.items.filter((i) => i.master && masters.has(i.master)); }
        if (res[0]) { const [artist, ...rest] = String(res[0].title || '').split(' - '); info = { artist, title: rest.join(' - '), barcode: code, catalog_numbers: res[0].catno ? [res[0].catno] : [], country: res[0].country || '', year: res[0].year || '', label: (res[0].label || [])[0] || '' }; }
      }
      if (owned.length) { snap.info = info || { artist: owned[0].artist, title: owned[0].title }; snap.matches = owned.slice(0, 4).map((i) => ({ i, s: 100 })); }
      else if (info) { snap.info = info; snap.matches = []; }
      else toast(`Barcode ${code} isn’t on Discogs.`, true);
    } catch (err) { toast('Lookup failed: ' + err.message, true); }
    snap.busy = '';
    if (location.hash === '#snap') renderSnap(el);
  });

  const hits = el.querySelector('#sn-hits');
  const drawHits = () => {
    const q = snap.q.trim().toLowerCase();
    if (q.length < 2) { hits.innerHTML = ''; return; }
    const words = q.split(/\s+/);
    const list = state.items.filter((i) => words.every((w) => `${i.artist} ${i.title}`.toLowerCase().includes(w))).slice(0, 12);
    hits.innerHTML = list.map((i) => `<li><button data-log="${i.instance}"><span>${esc(i.title)}<br><small>${esc(i.artist)}${i.year ? ` · ${i.year}` : ''}</small></span><small>Log play</small></button></li>`).join('') || '<li class="small muted">No match in your crate.</li>';
  };
  el.querySelector('#sn-q').addEventListener('input', (e) => { snap.q = e.target.value; drawHits(); });
  drawHits();
  paintResult();
}

export function playsSummary() {
  const monthAgo = Date.now() - 30 * 864e5;
  const recent = state.plays.filter((p) => Date.parse(p.at) > monthAgo);
  return {
    count30: recent.length,
    topArtists: countBy(recent, (p) => p.artist).slice(0, 15),
    recent: state.plays.slice(0, 40).map((p) => `${p.artist} – ${p.title} (${p.at.slice(0, 10)})`),
  };
}
