// Crate assistant: a chat on every page, answering from the collection via tools. Text or voice.
import { state, esc, countBy, getDetail, valueOf, playsOf, noteValue, fieldByName, formatLine, money, sortName } from './core.js';
import * as store from './store.js';
import { callClaude } from './ai.js';
import { people, score, GROUPS } from './insights.js';
import { origins, countryName } from './origins.js';
import { market, loadMarket, priceTitle, addWatch, removeWatch, watchFindings, wantFindings } from './market.js';

const convo = { messages: [], busy: false, speak: false };
let panel; let log; let input; let micBtn; let rec = null; let listening = false;

const SYSTEM = `You are the assistant inside Crate, a record collector's app built on his Discogs collection. He collects vinyl and loves the Grateful Dead, Billy Strings, Tedeschi Trucks Band, Sturgill Simpson and the jam/bluegrass/Americana world, but go by the data.
Use the tools to answer anything about his collection, credits, plays or values. Never state a fact about his collection that a tool did not return. General music knowledge (history, who played on what, what to listen to next) is welcome; when it goes beyond the tool data, say so briefly.
When you mention a record from his collection, link it as [[r:INSTANCE|Title]] using the instance number from the tools.
You are also his record-shopping advisor. Use discogs_search to identify albums and pressings, price_check to see what each pressing is listed for right now versus Discogs' suggested prices, and the watchlist tools to track things. Judge value plainly: an asking price well under the VG+ suggestion is a deal, at NM suggestion or above is full retail. Discogs only exposes the cheapest listing and count per pressing, not each seller's grading or shipping, so send him to the listings link to vet sellers. Explain which pressings matter (originals vs reissues, notable masterings) when you know; say when that is general knowledge. Only add to his Crate watchlist or Discogs wantlist when he asks.
He reads on a phone: lead with the answer, keep it short (under ~150 words unless he asks for more), use short lists when listing. Plain text with **bold** and "- " bullets only. Be direct; no filler.`;

function brief(i) {
  const mc = fieldByName('Media Condition');
  const v = valueOf(i, 'suggested') || valueOf(i, 'lowest');
  return {
    instance: i.instance, release_id: i.id, artist: i.artist, title: i.title, year: i.year || null,
    label: i.labels[0] ? `${i.labels[0].name} ${i.labels[0].catno}` : '', format: formatLine(i),
    genres: i.genres, styles: i.styles, rating: i.rating || null, condition: noteValue(i, mc) || null,
    plays: playsOf(i).length, value: v ? Math.round(v.value) : null, added: (i.added || '').slice(0, 10),
  };
}

const TOOLS = [
  { name: 'search_collection', description: 'Search and list records in the collection. All filters optional. Returns up to `limit` records with instance numbers.',
    input_schema: { type: 'object', properties: {
      query: { type: 'string', description: 'Words matched against artist, title, label, catalog number' },
      artist: { type: 'string' }, genre: { type: 'string' }, style: { type: 'string' },
      year_from: { type: 'integer' }, year_to: { type: 'integer' },
      sort: { type: 'string', enum: ['artist', 'year', 'added', 'rating', 'plays', 'value'] },
      limit: { type: 'integer', description: 'Max 40, default 15' } } } },
  { name: 'get_record', description: 'Full details for one record: tracklist, credits with roles, pressing info, community stats, value, plays.',
    input_schema: { type: 'object', properties: { instance: { type: 'integer' } }, required: ['instance'] } },
  { name: 'collection_overview', description: 'Totals and breakdowns: records, artists, top artists, genres, styles, decades, labels, formats, value range, artist origins.',
    input_schema: { type: 'object', properties: {} } },
  { name: 'top_people', description: 'Most influential credited people across the collection for a role group.',
    input_schema: { type: 'object', properties: { role: { type: 'string', enum: GROUPS.map((g) => g[0]) }, limit: { type: 'integer' } }, required: ['role'] } },
  { name: 'find_person', description: 'Every record in the collection a person is credited on (as artist or in credits), with their roles.',
    input_schema: { type: 'object', properties: { name: { type: 'string' } }, required: ['name'] } },
  { name: 'discogs_search', description: 'Search the whole Discogs database (not just his collection) to identify an album (type master) or specific pressings (type release).',
    input_schema: { type: 'object', properties: { query: { type: 'string' }, artist: { type: 'string' }, title: { type: 'string' }, type: { type: 'string', enum: ['master', 'release'] }, barcode: { type: 'string' }, catno: { type: 'string' }, country: { type: 'string' }, limit: { type: 'integer' } } } },
  { name: 'price_check', description: 'Live Discogs marketplace check: every vinyl pressing of an album (master_id) or one pressing (release_id), with copies for sale, lowest price, and suggested VG+/NM prices for the cheapest. Slow-ish (about 1 second per pressing).',
    input_schema: { type: 'object', properties: { master_id: { type: 'integer' }, release_id: { type: 'integer' }, original_only: { type: 'boolean', description: 'Only pressings from the original release year' }, country: { type: 'string', description: 'e.g. US, UK, Germany, Japan' } } } },
  { name: 'watchlist', description: 'His Crate watchlist and Discogs wantlist with the latest market findings and alerts.',
    input_schema: { type: 'object', properties: {} } },
  { name: 'watch_add', description: 'Add an album to his Crate watchlist (tracked daily while the app is open and reported in his Friday email). Only when he asks.',
    input_schema: { type: 'object', properties: { master_id: { type: 'integer' }, release_id: { type: 'integer' }, artist: { type: 'string' }, title: { type: 'string' }, year: { type: 'integer' }, target: { type: 'number' }, original_only: { type: 'boolean' }, country: { type: 'string' }, notes: { type: 'string' } }, required: ['artist', 'title'] } },
  { name: 'watch_remove', description: 'Remove an item from his Crate watchlist by key.',
    input_schema: { type: 'object', properties: { key: { type: 'string' } }, required: ['key'] } },
  { name: 'wantlist_add', description: 'Add a specific pressing (release_id) to his Discogs wantlist. Only when he explicitly asks.',
    input_schema: { type: 'object', properties: { release_id: { type: 'integer' } }, required: ['release_id'] } },
  { name: 'listening', description: 'Turntable plays logged in the app over the last N days, with counts by artist.',
    input_schema: { type: 'object', properties: { days: { type: 'integer' } } } },
];

async function runTool(name, x) {
  const items = state.items;
  if (name === 'search_collection') {
    const words = (x.query || '').toLowerCase().split(/\s+/).filter(Boolean);
    let list = items.filter((i) => {
      const hay = `${i.artist} ${i.title} ${i.labels.map((l) => `${l.name} ${l.catno}`).join(' ')}`.toLowerCase();
      return words.every((w) => hay.includes(w))
        && (!x.artist || i.artist.toLowerCase().includes(x.artist.toLowerCase()))
        && (!x.genre || i.genres.some((g) => g.toLowerCase().includes(x.genre.toLowerCase())))
        && (!x.style || i.styles.some((g) => g.toLowerCase().includes(x.style.toLowerCase())))
        && (!x.year_from || (i.year && i.year >= x.year_from)) && (!x.year_to || (i.year && i.year <= x.year_to));
    });
    const by = {
      artist: (a, b) => sortName(a.artist).localeCompare(sortName(b.artist)), year: (a, b) => (a.year || 9999) - (b.year || 9999),
      added: (a, b) => (b.added || '').localeCompare(a.added || ''), rating: (a, b) => b.rating - a.rating,
      plays: (a, b) => playsOf(b).length - playsOf(a).length,
      value: (a, b) => ((valueOf(b, 'suggested') || valueOf(b, 'lowest') || { value: 0 }).value) - ((valueOf(a, 'suggested') || valueOf(a, 'lowest') || { value: 0 }).value),
    }[x.sort || 'artist'];
    list = list.sort(by);
    return { total_matches: list.length, records: list.slice(0, Math.min(40, x.limit || 15)).map(brief) };
  }
  if (name === 'get_record') {
    const i = items.find((r) => r.instance === x.instance);
    if (!i) return { error: 'No record with that instance in the collection.' };
    let d = state.details.get(i.id);
    if (!d) { try { d = await getDetail(i.id, true); } catch (e) { d = null; } }
    return { ...brief(i), country: d && d.country, released: d && d.released,
      tracklist: d ? d.tracklist.filter((t) => t.type !== 'heading').map((t) => `${t.position} ${t.title} ${t.duration || ''}`.trim()) : 'not loaded',
      credits: d ? [...d.extraartists, ...d.tracklist.flatMap((t) => t.extraartists)].slice(0, 60).map((c) => `${c.name}: ${c.role}`) : 'not loaded',
      identifiers: d ? d.identifiers.slice(0, 8).map((v) => `${v.type}: ${v.value}`) : [],
      community: d && d.community, lowest_price: d && d.lowest_price, notes: d && d.notes ? d.notes.slice(0, 600) : '' };
  }
  if (name === 'collection_overview') {
    const top = (rows, k) => rows.slice(0, k).map(([a, b]) => `${a} (${b})`);
    const withO = [...origins.map.entries()].filter(([, o]) => o.found);
    return {
      records: items.length, artists: new Set(items.flatMap((i) => i.artists.map((a) => a.id))).size,
      value: state.value, top_artists: top(countBy(items, (i) => i.artists.filter((a) => a.id !== 194).map((a) => a.name)), 20),
      genres: top(countBy(items, (i) => i.genres), 10), styles: top(countBy(items, (i) => i.styles), 20),
      decades: top(countBy(items.filter((i) => i.year), (i) => Math.floor(i.year / 10) * 10 + 's'), 10),
      labels: top(countBy(items, (i) => i.labels.slice(0, 1).map((l) => l.name)), 12),
      formats: top(countBy(items, (i) => (i.formats[0] ? i.formats[0].name : '')), 6),
      artist_countries: top(countBy(withO, ([, o]) => countryName(o.country)), 8),
      credits_loaded_for: `${state.details.size} releases`, plays_logged: state.plays.length,
    };
  }
  if (name === 'top_people') {
    const g = x.role;
    return people().filter((p) => p.groups.has(g)).sort((a, b) => score(b, g) - score(a, g)).slice(0, Math.min(25, x.limit || 12))
      .map((p) => ({ name: p.name, artists: [...p.artists].slice(0, 8), records: p.groups.get(g).size, plays: p.plays, instruments: [...p.instruments.keys()] }));
  }
  if (name === 'find_person') {
    const q = x.name.toLowerCase();
    const out = [];
    for (const i of items) {
      const roles = new Set();
      if (i.artists.some((a) => a.name.toLowerCase().includes(q))) roles.add('Main artist');
      const d = state.details.get(i.id);
      if (d) for (const c of [...d.extraartists, ...d.tracklist.flatMap((t) => t.extraartists)]) if (c.name.toLowerCase().includes(q)) roles.add(c.role);
      if (roles.size) out.push({ instance: i.instance, artist: i.artist, title: i.title, year: i.year, roles: [...roles].slice(0, 6) });
    }
    return { matches: out.length, records: out.slice(0, 40), note: `Credits are loaded for ${state.details.size} of ${new Set(items.map((i) => i.id)).size} releases.` };
  }
  if (name === 'discogs_search') {
    const r = await state.api.search({ q: x.query, artist: x.artist, release_title: x.title, type: x.type || 'master', barcode: x.barcode, catno: x.catno, country: x.country, per_page: Math.min(15, x.limit || 8) });
    return ((r && r.results) || []).map((h) => ({ type: h.type, id: h.id, master_id: h.master_id || (h.type === 'master' ? h.id : null), title: h.title, year: h.year, country: h.country, format: (h.format || []).join(', '), label: (h.label || [])[0], catno: h.catno, have: h.community && h.community.have, want: h.community && h.community.want,
      owned: state.items.some((i) => i.id === h.id || (h.type === 'master' && i.master === h.id)) }));
  }
  if (name === 'price_check') {
    if (!x.master_id && !x.release_id) return { error: 'Need master_id or release_id' };
    const r = await priceTitle({ master: x.master_id || 0, release: x.release_id || 0, original: !!x.original_only, country: x.country || '', priority: true });
    const owned = state.items.filter((i) => (x.master_id && i.master === x.master_id) || i.id === x.release_id).map((i) => ({ instance: i.instance, pressing: i.labels[0] ? `${i.labels[0].name} ${i.labels[0].catno}` : '', year: i.year }));
    return { original_year: r.masterYear || null, pressings_checked: r.versions.length, you_own: owned,
      pressings: r.versions.sort((a, b) => (a.lowest ?? 1e9) - (b.lowest ?? 1e9)).slice(0, 15).map((v) => ({ release_id: v.id, pressing: [String(v.released || '').slice(0, 4), v.country, v.label, v.catno].filter(Boolean).join(' · '), format: v.format, for_sale: v.forSale, lowest: v.lowest, suggested_vgplus: v.suggested || null, suggested_nm: v.suggestedNM || null, listings_url: `https://www.discogs.com/sell/release/${v.id}` })) };
  }
  if (name === 'watchlist') {
    await loadMarket();
    const f = (c) => (c ? { checked: new Date(c.at).toISOString().slice(0, 10), cheapest: c.best ? { price: c.best.lowest, pressing: [c.best.country, c.best.label, c.best.catno].filter(Boolean).join(' · '), url: `https://www.discogs.com/sell/release/${c.best.id}` } : null, alerts: c.flags.map((z) => z.text) } : { checked: null });
    return { crate_watchlist: watchFindings().map(({ w, c }) => ({ key: w.key, artist: w.artist, title: w.title, target: w.target, original_only: w.original, country: w.country, notes: w.notes, ...f(c) })),
      discogs_wantlist: market.wants.slice(0, 60).map((w) => ({ release_id: w.id, artist: w.artist, title: w.title, target: w.target, ...f(market.checks.get('w:' + w.id)) })) };
  }
  if (name === 'watch_add') {
    const w = await addWatch({ master: x.master_id || 0, release: x.release_id || 0, artist: x.artist, title: x.title, year: x.year || 0, target: x.target || null, original: !!x.original_only, country: x.country || '', notes: x.notes || '' });
    return { added: true, key: w.key, note: 'Prices are checked while Crate is open and in the Friday email. See Explore → Market watch.' };
  }
  if (name === 'watch_remove') { await removeWatch(x.key); return { removed: true }; }
  if (name === 'wantlist_add') { await state.api.addWant(x.release_id); return { added_to_discogs_wantlist: x.release_id }; }
  if (name === 'listening') {
    const since = Date.now() - (x.days || 30) * 864e5;
    const pl = state.plays.filter((p) => Date.parse(p.at) > since);
    return { plays: pl.length, by_artist: countBy(pl, (p) => p.artist).slice(0, 15), recent: pl.slice(0, 30).map((p) => ({ instance: p.instance || null, artist: p.artist, title: p.title, at: p.at.slice(0, 16) })) };
  }
  return { error: 'Unknown tool' };
}

// ---------- rendering ----------
function md(text) {
  let h = esc(text);
  h = h.replace(/\[\[r:(\d+)\|([^\]]+)\]\]/g, (_, inst, t) => `<a href="#r-${inst}" class="reclink">${t}</a>`);
  h = h.replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>');
  return h.split(/\n{2,}/).map((block) => {
    const lines = block.split('\n');
    if (lines.every((l) => /^\s*[-•] /.test(l))) return `<ul>${lines.map((l) => `<li>${l.replace(/^\s*[-•] /, '')}</li>`).join('')}</ul>`;
    return `<p>${lines.join('<br>')}</p>`;
  }).join('');
}
const plain = (t) => t.replace(/\[\[r:\d+\|([^\]]+)\]\]/g, '$1').replace(/\*\*/g, '').replace(/^\s*[-•] /gm, '');

function bubble(role, html) {
  const d = document.createElement('div');
  d.className = 'msg ' + role;
  d.innerHTML = html;
  log.appendChild(d);
  log.scrollTop = log.scrollHeight;
  return d;
}

function pageContext() {
  const h = location.hash.replace('#', '') || 'overview';
  const m = h.match(/^r-(\d+)$/);
  if (m) {
    const i = state.items.find((r) => r.instance === Number(m[1]));
    if (i) return `He is looking at the record ${i.artist} – ${i.title} (instance ${i.instance}).`;
  }
  return `He is on the ${h} screen.`;
}

async function send(text) {
  text = text.trim();
  if (!text || convo.busy) return;
  const key = store.setting('anthropic');
  if (!key) { bubble('bot', '<p>Add an Anthropic API key in <a href="#settings">Settings</a> to use the assistant.</p>'); return; }
  convo.busy = true;
  input.value = '';
  bubble('me', `<p>${esc(text)}</p>`);
  const thinking = bubble('bot', '<p class="muted"><span class="spin"></span> Thinking…</p>');
  const start = convo.messages.length;
  convo.messages.push({ role: 'user', content: `${text}\n\n(${pageContext()})` });
  try {
    for (let step = 0; step < 8; step++) {
      const res = await callClaude({ key, model: store.setting('model'), system: SYSTEM, messages: convo.messages, tools: TOOLS, maxTokens: 1500 });
      convo.messages.push({ role: 'assistant', content: res.content });
      const calls = res.content.filter((b) => b.type === 'tool_use');
      if (res.stop_reason !== 'tool_use' || !calls.length) {
        const text2 = res.content.filter((b) => b.type === 'text').map((b) => b.text).join('\n').trim();
        thinking.innerHTML = md(text2 || 'I couldn’t find an answer to that.');
        if (convo.speak && 'speechSynthesis' in window) { speechSynthesis.cancel(); speechSynthesis.speak(new SpeechSynthesisUtterance(plain(text2))); }
        break;
      }
      thinking.innerHTML = `<p class="muted"><span class="spin"></span> Checking your ${calls.map((c) => ({ search_collection: 'collection', get_record: 'record', collection_overview: 'collection stats', top_people: 'credits', find_person: 'credits', listening: 'plays', discogs_search: 'Discogs', price_check: 'marketplace prices', watchlist: 'watchlist', watch_add: 'watchlist', watch_remove: 'watchlist', wantlist_add: 'wantlist' }[c.name] || 'data')).join(' and ')}…</p>`;
      const results = [];
      for (const c of calls) {
        let out;
        try { out = await runTool(c.name, c.input || {}); } catch (e) { out = { error: e.message }; }
        results.push({ type: 'tool_result', tool_use_id: c.id, content: JSON.stringify(out).slice(0, 30000) });
      }
      convo.messages.push({ role: 'user', content: results });
    }
  } catch (e) {
    thinking.innerHTML = `<p class="err">${esc(e.message)}</p>`;
    convo.messages.length = start;
  }
  // Keep the conversation bounded.
  if (convo.messages.length > 30) {
    let cut = convo.messages.length - 20;
    while (cut < convo.messages.length && !(convo.messages[cut].role === 'user' && typeof convo.messages[cut].content === 'string')) cut++;
    convo.messages = convo.messages.slice(cut);
  }
  log.scrollTop = log.scrollHeight;
  convo.busy = false;
}

// ---------- voice ----------
function setupVoice() {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) { micBtn.hidden = true; return; }
  micBtn.onclick = () => {
    if (listening) { rec && rec.stop(); return; }
    rec = new SR();
    rec.lang = navigator.language || 'en-US';
    rec.interimResults = true;
    rec.continuous = false;
    let finalText = '';
    rec.onresult = (e) => {
      let interim = '';
      for (let k = e.resultIndex; k < e.results.length; k++) {
        if (e.results[k].isFinal) finalText += e.results[k][0].transcript; else interim += e.results[k][0].transcript;
      }
      input.value = (finalText + ' ' + interim).trim();
    };
    rec.onerror = (e) => { if (e.error === 'not-allowed') bubble('bot', '<p class="err">Microphone access was blocked. Allow it for this site in your browser settings, or use your keyboard’s dictation key.</p>'); };
    rec.onend = () => {
      listening = false; micBtn.classList.remove('live'); micBtn.setAttribute('aria-label', 'Speak');
      if (finalText.trim()) { convo.speak = convo.speak || panel.querySelector('#ch-speak').checked; send(finalText); }
    };
    try { rec.start(); listening = true; micBtn.classList.add('live'); micBtn.setAttribute('aria-label', 'Stop listening'); } catch { /* already started */ }
  };
}

export function mountChat() {
  if (document.getElementById('chat-fab')) return;
  const fab = document.createElement('button');
  fab.id = 'chat-fab';
  fab.setAttribute('aria-label', 'Ask about your records');
  fab.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5h16v11H9l-5 4Z"/><circle cx="9" cy="10.5" r="1"/><circle cx="12" cy="10.5" r="1"/><circle cx="15" cy="10.5" r="1"/></svg>';
  document.body.appendChild(fab);

  panel = document.createElement('section');
  panel.id = 'chat';
  panel.hidden = true;
  panel.setAttribute('aria-label', 'Crate assistant');
  panel.innerHTML = `
    <header><b>Ask Crate</b>
      <label class="small muted spk"><input type="checkbox" id="ch-speak"> Read aloud</label>
      <button id="ch-new" class="small" title="New conversation">New</button>
      <button id="ch-close" aria-label="Close">×</button></header>
    <div class="log" id="ch-log" aria-live="polite">
      <div class="msg bot"><p>Ask me anything about your records: who played on what, what to spin tonight, what you own from a scene, what’s worth the most, or general music history.</p>
      <div class="sugg">${['What should I spin tonight?', 'Find me an original pressing of Europe ’72 under $80', 'What’s on my watchlist?', 'Tell me about this record'].map((q) => `<button data-q="${esc(q)}">${esc(q)}</button>`).join('')}</div></div>
    </div>
    <form id="ch-form" autocomplete="off">
      <button type="button" id="ch-mic" aria-label="Speak"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg></button>
      <input id="ch-in" placeholder="Ask about your records…" aria-label="Your question" enterkeyhint="send">
      <button class="primary" type="submit" aria-label="Send">↑</button>
    </form>`;
  document.body.appendChild(panel);
  log = panel.querySelector('#ch-log');
  input = panel.querySelector('#ch-in');
  micBtn = panel.querySelector('#ch-mic');

  const open = (v) => {
    panel.hidden = !v; fab.hidden = v;
    if (v) setTimeout(() => input.focus(), 50); else if (listening && rec) rec.stop();
  };
  fab.onclick = () => open(true);
  panel.querySelector('#ch-close').onclick = () => open(false);
  panel.querySelector('#ch-new').onclick = () => {
    convo.messages = [];
    [...log.querySelectorAll('.msg')].slice(1).forEach((m) => m.remove());
  };
  panel.querySelector('#ch-speak').onchange = (e) => { convo.speak = e.target.checked; if (!e.target.checked && 'speechSynthesis' in window) speechSynthesis.cancel(); };
  panel.querySelector('#ch-form').onsubmit = (e) => { e.preventDefault(); send(input.value); };
  log.addEventListener('click', (e) => {
    const q = e.target.closest('[data-q]');
    if (q) send(q.dataset.q);
    const a = e.target.closest('a.reclink');
    if (a && window.innerWidth < 900) open(false);
  });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !panel.hidden) open(false); });
  setupVoice();
}
