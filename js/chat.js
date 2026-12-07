// Crate assistant: a chat on every page, answering from the collection via tools. Text or voice.
import { state, esc, countBy, getDetail, valueOf, playsOf, noteValue, fieldByName, formatLine, money, sortName } from './core.js';
import * as store from './store.js';
import { callClaude } from './ai.js';
import { people, score, GROUPS } from './insights.js';
import { origins, countryName } from './origins.js';

const convo = { messages: [], busy: false, speak: false };
let panel; let log; let input; let micBtn; let rec = null; let listening = false;

const SYSTEM = `You are the assistant inside Crate, a record collector's app built on his Discogs collection. He collects vinyl and loves the Grateful Dead, Billy Strings, Tedeschi Trucks Band, Sturgill Simpson and the jam/bluegrass/Americana world, but go by the data.
Use the tools to answer anything about his collection, credits, plays or values. Never state a fact about his collection that a tool did not return. General music knowledge (history, who played on what, what to listen to next) is welcome; when it goes beyond the tool data, say so briefly.
When you mention a record from his collection, link it as [[r:INSTANCE|Title]] using the instance number from the tools.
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
      thinking.innerHTML = `<p class="muted"><span class="spin"></span> Checking your ${calls.map((c) => ({ search_collection: 'collection', get_record: 'record', collection_overview: 'collection stats', top_people: 'credits', find_person: 'credits', listening: 'plays' }[c.name] || 'data')).join(' and ')}…</p>`;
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
      <div class="sugg">${['What should I spin tonight?', 'Which producers show up most?', 'What did I play most this month?', 'Tell me about this record'].map((q) => `<button data-q="${esc(q)}">${esc(q)}</button>`).join('')}</div></div>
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
