import { state, esc, fmtInt, countBy, on, enrichAll, enrichCoverage, toast } from './core.js';
import * as store from './store.js';
import { ROLES } from './mindmap.js';
import { origins, originsAll, stopOrigins, loadOrigins, collectionArtists, countryName } from './origins.js';
import { askClaude } from './ai.js';

// Credit groups shown in "The people behind your sound".
export const GROUPS = [
  ['producer', 'Producers', /(^|\s|-)produc/i, /executive/i],
  ['engineer', 'Engineers & mixers', /engineer|recorded by|mixed by|mixing|recording/i, /master/i],
  ['writer', 'Songwriters', /written|writer|lyrics|music by|composed|songwriter/i, null],
  ['mastering', 'Mastering', /master/i, null],
  ['players', 'Session players', null, null],
  ['arranger', 'Arrangers', /arrang|conduct|orchestrat/i, null],
];
const PLAYER_ROLES = ROLES.filter((r) => !['producer', 'engineer', 'mastering', 'arranger'].includes(r[0]));
const instrumentOf = (part) => { const r = PLAYER_ROLES.find((x) => x[2].test(part) && !(x[3] && x[3].test(part))); return r ? r[1] : null; };

export function people() {
  const map = new Map();
  const playsBy = new Map();
  for (const p of state.plays) if (p.id) playsBy.set(p.id, (playsBy.get(p.id) || 0) + 1);
  for (const i of state.items) {
    const d = state.details.get(i.id);
    if (!d) continue;
    const mains = new Set(i.artists.map((a) => a.id));
    const credits = [...d.extraartists, ...d.tracklist.flatMap((t) => t.extraartists)];
    for (const c of credits) {
      if (!c.id || c.id === 194 || mains.has(c.id)) continue;
      let n = map.get(c.id);
      if (!n) { n = { id: c.id, name: c.name, groups: new Map(), recs: new Set(), artists: new Set(), plays: 0, instruments: new Map() }; map.set(c.id, n); }
      const newRec = !n.recs.has(i.instance);
      n.recs.add(i.instance);
      for (const a of i.artists) if (a.id !== 194) n.artists.add(a.name);
      if (newRec) n.plays += playsBy.get(i.id) || 0;
      for (const part of c.role.split(',').map((x) => x.replace(/\[.*?\]/g, '').trim()).filter(Boolean)) {
        for (const g of GROUPS) {
          const hit = g[0] === 'players' ? instrumentOf(part) : (g[2].test(part) && !(g[3] && g[3].test(part)));
          if (!hit) continue;
          if (!n.groups.has(g[0])) n.groups.set(g[0], new Set());
          n.groups.get(g[0]).add(i.instance);
          if (g[0] === 'players') n.instruments.set(hit, (n.instruments.get(hit) || 0) + 1);
        }
      }
    }
  }
  return [...map.values()];
}
export const score = (n, g) => (g ? n.groups.get(g).size : n.recs.size) + n.artists.size * 2 + n.plays * 1.5;

function bars(rows, total, fmt = (n) => (total ? Math.round((n / total) * 100) + '%' : fmtInt(n))) {
  if (!rows.length) return '<p class="muted small">Nothing yet.</p>';
  const max = rows[0][1] || 1;
  return `<ul class="bars">${rows.map(([k, n]) => `<li><span class="lab" title="${esc(k)}">${esc(k)}</span><span class="track"><span class="fill" style="width:${((n / max) * 100).toFixed(1)}%"></span></span><span class="n">${fmt(n)}</span></li>`).join('')}</ul>`;
}
const card = (title, body, note = '') => `<div class="card"><h3>${esc(title)}</h3>${note ? `<p class="muted small">${note}</p>` : ''}${body}</div>`;

function compute() {
  const items = state.items;
  const n = items.length;
  const arts = collectionArtists();
  const ppl = people();
  // Origins
  const withO = arts.map((a) => ({ a, o: origins.map.get(a.id) })).filter((x) => x.o && x.o.found);
  const tally = (fn) => { const m = new Map(); for (const x of withO) { const k = fn(x); if (k) m.set(k, (m.get(k) || 0) + x.a.count); } return [...m.entries()].sort((a, b) => b[1] - a[1]); };
  const byCountry = tally((x) => countryName(x.o.country) || (x.o.areaType === 'Country' ? x.o.area : ''));
  const byPlace = tally((x) => (x.o.begin && x.o.beginType !== 'Country' ? `${x.o.begin}${x.o.country ? ', ' + x.o.country : ''}` : ''));
  const byType = tally((x) => x.o.type || '');
  const byStart = tally((x) => (x.o.start ? Math.floor(Number(x.o.start.slice(0, 4)) / 10) * 10 + 's' : '')).sort((a, b) => a[0].localeCompare(b[0]));
  const placeArtists = new Map();
  for (const x of withO) { const k = x.o.begin; if (k && x.o.beginType !== 'Country') { if (!placeArtists.has(k)) placeArtists.set(k, []); placeArtists.get(k).push(x.a.name); } }
  // Shape
  const topTen = arts.slice(0, 10).reduce((s, a) => s + a.count, 0);
  const singles = arts.filter((a) => a.count === 1).length;
  const reissues = items.filter((i) => i.formats.some((f) => (f.descriptions || []).some((d) => /reissue|repress|remaster/i.test(d)))).length;
  // Listening
  const monthAgo = Date.now() - 30 * 864e5;
  const recent = state.plays.filter((p) => Date.parse(p.at) > monthAgo);
  const playedIds = new Set(state.plays.map((p) => p.id).filter(Boolean));
  const byId = new Map(items.map((i) => [i.id, i]));
  const ownedGenre = countBy(items, (i) => i.genres);
  const playedGenre = countBy(recent.map((p) => byId.get(p.id)).filter(Boolean), (i) => i.genres);
  const never = items.filter((i) => !playedIds.has(i.id));
  const favUnplayed = never.filter((i) => i.rating >= 4).slice(0, 8);
  const artistPlays = countBy(recent, (p) => p.artist);
  const goDeeper = artistPlays.map(([a, c]) => ({ a, c, own: (arts.find((x) => x.name === a) || { count: 0 }).count })).filter((x) => x.own <= 2 && x.c >= 2).slice(0, 6);
  return { n, arts, ppl, withO, byCountry, byPlace, byType, byStart, placeArtists, topTen, singles, reissues, recent, ownedGenre, playedGenre, never, favUnplayed, artistPlays, goDeeper };
}

export function renderInsights(el) {
  loadOrigins().then(() => { draw(); if (!origins.running && collectionArtists().some((a) => !origins.map.has(a.id))) originsAll(); });

  function draw() {
    const c = compute();
    const cov = enrichCoverage();
    const artsTotal = c.arts.length;
    const oHave = c.arts.filter((a) => origins.map.has(a.id)).length;
    const sharePct = c.n ? Math.round((c.topTen / c.n) * 100) : 0;
    const topPeople = (g, k = 8) => c.ppl.filter((p) => p.groups.has(g)).sort((a, b) => score(b, g) - score(a, g)).slice(0, k);
    const personRow = (p, g) => `<li><button data-person="${p.id}"><span>${esc(p.name)}<br><small>${esc([...p.artists].slice(0, 3).join(', '))}${p.artists.size > 3 ? ` +${p.artists.size - 3}` : ''}${g === 'players' && p.instruments.size ? ` · ${esc([...p.instruments.keys()][0].replace(/s$/, '').replace('Drummers & percussion', 'Drums'))}` : ''}</small></span><small>${p.artists.size} artist${p.artists.size > 1 ? 's' : ''} · ${p.groups.get(g).size} rec${p.plays ? ` · ${p.plays} plays` : ''}</small></button></li>`;
    const topCountry = c.byCountry[0];
    const topPlace = c.byPlace[0];
    const bigProducer = topPeople('producer', 1)[0];
    const headline = [
      topCountry ? `${Math.round((topCountry[1] / Math.max(1, c.withO.reduce((s, x) => s + x.a.count, 0))) * 100)}% of your records are by artists from ${topCountry[0]}` : '',
      topPlace ? `${topPlace[0].split(',')[0]} is your most common hometown` : '',
      bigProducer ? `${bigProducer.name} produced records for ${bigProducer.artists.size} of your artists` : '',
    ].filter(Boolean);

    el.innerHTML = `
    <section class="band">
      <h1>${esc(headline[0] || 'What your crate says about you')}</h1>
      ${headline.length > 1 ? `<p class="lede">${esc(headline.slice(1).join('. '))}.</p>` : ''}
      ${oHave < artsTotal || cov.have < cov.total ? `<div class="card" style="padding:12px 16px;margin:14px 0">
        <p class="small" style="margin:0 0 6px">${origins.error ? `<span class="err">${esc(origins.error)}</span>` : `Artist origins: <b>${fmtInt(oHave)} of ${fmtInt(artsTotal)}</b> looked up${origins.running ? ` (about ${Math.ceil((artsTotal - oHave) / 50)} min left)` : ''}.`} Credits: <b>${fmtInt(cov.have)} of ${fmtInt(cov.total)}</b> releases.
        ${origins.running ? '<button id="in-stop" class="small" style="min-height:32px;margin-left:6px">Pause</button>' : oHave < artsTotal ? '<button id="in-go" style="min-height:32px;margin-left:6px">Look up origins</button>' : ''}
        ${!state.enrich.running && cov.have < cov.total ? '<button id="in-credits" style="min-height:32px;margin-left:6px">Load credits</button>' : ''}</p>
        <div class="progress"><i style="width:${(((oHave / Math.max(1, artsTotal)) + (cov.have / Math.max(1, cov.total))) * 50).toFixed(1)}%"></i></div></div>` : ''}

      <h2 class="sec-h">Where your artists come from</h2>
      <div class="panels">
        ${card('Country of origin', bars(c.byCountry.slice(0, 10), c.withO.reduce((s, x) => s + x.a.count, 0)), 'Share of your records, by where the artist is from.')}
        ${card('Hometowns and scenes', c.byPlace.length ? `<ul class="plist">${c.byPlace.slice(0, 10).map(([k, v]) => `<li><span style="display:grid;grid-template-columns:minmax(0,1fr) auto;gap:8px;padding:6px 4px"><span>${esc(k)}<br><small class="muted">${esc((c.placeArtists.get(k.split(',')[0]) || []).slice(0, 4).join(', '))}</small></span><small class="muted">${v} rec</small></span></li>`).join('')}</ul>` : '<p class="muted small">Appears as origins are looked up.</p>', 'Where artists were born or formed.')}
        ${card('Bands vs. solo artists', bars(c.byType, c.withO.reduce((s, x) => s + x.a.count, 0)))}
        ${card('When your artists started', bars(c.byStart, 0, (v) => fmtInt(v) + ' rec'), 'Decade the artist was born or the band formed, weighted by records you own.')}
      </div>

      <h2 class="sec-h">The people behind your sound</h2>
      <p class="muted small">Ranked by how many of your artists they worked with, how many of your records they’re on, and how often you play those records. Tap a name to see them in the mind map.</p>
      <div class="panels" id="in-people">
        ${GROUPS.map((g) => { const list = topPeople(g[0]); return card(g[1], list.length ? `<ul class="plist">${list.map((p) => personRow(p, g[0])).join('')}</ul>` : `<p class="muted small">${cov.have ? 'No one credited in this role on your releases.' : 'Appears once credits load.'}</p>`); }).join('')}
      </div>

      ${state.guest ? '' : `<h2 class="sec-h">Listening vs. owning</h2>
      ${state.plays.length ? `<div class="panels">
        ${card('What you own vs. what you play', `<div class="dual">${c.ownedGenre.slice(0, 7).map(([g, owned]) => { const pl = (c.playedGenre.find((x) => x[0] === g) || [g, 0])[1]; const op = Math.round((owned / c.n) * 100); const pp = c.recent.length ? Math.round((pl / c.recent.length) * 100) : 0; return `<div><span class="lab">${esc(g)}</span><span class="track"><span class="fill own" style="width:${op}%"></span></span><span class="track"><span class="fill play" style="width:${pp}%"></span></span><span class="n">${op}% / ${pp}%</span></div>`; }).join('')}</div>
          <p class="legend small" style="margin-top:8px"><span><i style="background:var(--ink)"></i>Share of collection</span><span><i style="background:var(--red)"></i>Share of plays, last 30 days</span></p>`)}
        ${card('Go deeper', c.goDeeper.length ? `<ul class="plist">${c.goDeeper.map((x) => `<li><span style="display:grid;grid-template-columns:minmax(0,1fr) auto;gap:8px;padding:6px 4px"><span>${esc(x.a)}<br><small class="muted">You own ${x.own}, played ${x.c} times this month</small></span></span></li>`).join('')}</ul>` : '<p class="muted small">Artists you play a lot but own little of will show up here.</p>', 'Heavy rotation, thin shelf.')}
        ${card('Loved but not spun', c.favUnplayed.length ? `<div class="mini">${c.favUnplayed.map((i) => `<a href="#r-${i.instance}"><img src="${esc(i.thumb)}" alt="" loading="lazy"><span>${esc(i.title)}<small>${esc(i.artist)}</small></span><span class="num">${'★'.repeat(i.rating)}</span></a>`).join('')}</div>` : '<p class="muted small">Rate records 4–5 stars and the ones you haven’t logged a play for will show here.</p>', `${fmtInt(c.never.length)} of ${fmtInt(c.n)} records have no logged play yet.`)}
      </div>` : '<p class="card muted small">Log what you play from the Snap tab and this section compares what you own with what you actually spin.</p>'}`}

      <h2 class="sec-h">Shape of the collection</h2>
      <div class="stats">
        <div class="stat"><b>${sharePct}%</b><span>of records come from your top 10 artists</span></div>
        <div class="stat"><b>${fmtInt(c.singles)}</b><span>artists you own just one record by</span></div>
        <div class="stat"><b>${c.n ? Math.round((c.reissues / c.n) * 100) : 0}%</b><span>reissues or remasters (per Discogs format)</span></div>
        <div class="stat"><b>${fmtInt(c.ppl.length)}</b><span>credited players, producers and engineers</span></div>
      </div>

      ${state.guest ? '' : `      <h2 class="sec-h">Read my crate</h2>
      <div class="card">
        <p class="small muted">Claude reads these numbers and gives you a short take on your collecting and listening, plus concrete next steps. About 3–5¢ per read.</p>
        <div class="row"><button class="primary" id="in-ai" ${store.setting('anthropic') ? '' : 'disabled'}>Read my crate</button>${store.setting('anthropic') ? '' : '<span class="small muted">Add an Anthropic key in Settings.</span>'}</div>
        <div id="in-read" class="readout"></div>
      </div>`}
    </section>`;

    const b = (id, fn) => { const x = el.querySelector(id); if (x) x.onclick = fn; };
    b('#in-go', () => originsAll());
    b('#in-stop', () => stopOrigins());
    b('#in-credits', () => enrichAll());
    b('#in-ai', () => readCrate(c));
    el.onclick = (e) => {
      const p = e.target.closest('[data-person]');
      if (!p) return;
      try { sessionStorage.setItem('crate.mapnode', 'a:' + p.dataset.person); } catch { /* ignore */ }
      location.hash = 'map';
    };
    store.get('read:' + state.username).then((r) => { const box = el.querySelector('#in-read'); if (r && box && !box.innerHTML) paintRead(box, r.text, r.at); });
  }

  async function readCrate(c) {
    const btn = el.querySelector('#in-ai');
    btn.disabled = true; btn.innerHTML = '<span class="spin"></span> Reading…';
    const top = (rows, k) => rows.slice(0, k).map(([a, v]) => `${a} (${v})`).join('; ');
    const ppl = (g) => c.ppl.filter((p) => p.groups.has(g)).sort((a, b) => score(b, g) - score(a, g)).slice(0, 10).map((p) => `${p.name} [${p.artists.size} artists, ${p.groups.get(g).size} records${p.plays ? `, ${p.plays} plays` : ''}]`).join('; ');
    const facts = `Records: ${c.n}. Artists: ${c.arts.length}. Top 10 artists = ${Math.round((c.topTen / Math.max(1, c.n)) * 100)}% of records. Artists owned with just one record: ${c.singles}. Reissue/remaster share: ${Math.round((c.reissues / Math.max(1, c.n)) * 100)}%.
Top artists: ${c.arts.slice(0, 25).map((a) => `${a.name} (${a.count})`).join('; ')}
Genres owned: ${top(c.ownedGenre, 8)}
Styles: ${top(countBy(state.items, (i) => i.styles), 15)}
Artist countries (records): ${top(c.byCountry, 8)}
Hometowns/scenes: ${top(c.byPlace, 10)}
Producers: ${ppl('producer')}
Engineers: ${ppl('engineer')}
Songwriters: ${ppl('writer')}
Session players: ${ppl('players')}
Plays logged: ${state.plays.length} total, ${c.recent.length} in last 30 days. Most played artists (30d): ${top(c.artistPlays, 10) || 'none'}. Genres played (30d): ${top(c.playedGenre, 6) || 'none'}. Records never played: ${c.never.length}.`;
    try {
      const { text } = await askClaude({
        key: store.setting('anthropic'), model: store.setting('model'), maxTokens: 1400,
        system: 'You are a sharp, knowledgeable record-store owner and music historian talking to a serious collector who values directness and data over flattery. From the stats, write: (1) three or four short, specific observations about patterns in their collecting and listening, citing the numbers, including any blind spots or imbalances; (2) "Next steps": four concrete, specific actions (named albums, people, scenes or habits) to deepen their journey. Plain text, no markdown symbols except a line "Next steps:" and lines starting with "- ". Under 300 words. Do not invent facts about their collection beyond the stats.',
        content: facts,
      });
      const rec = { text, at: Date.now() };
      await store.set('read:' + state.username, rec);
      paintRead(el.querySelector('#in-read'), text, rec.at);
    } catch (e) { toast(e.message, true); }
    btn.disabled = false; btn.textContent = 'Read it again';
  }

  function paintRead(box, text, at) {
    if (!box) return;
    box.innerHTML = text.split(/\n+/).filter((l) => l.trim()).map((l) => (/^- /.test(l) ? `<p class="step">${esc(l.slice(2))}</p>` : /^next steps:?$/i.test(l.trim()) ? '<h3>Next steps</h3>' : `<p>${esc(l)}</p>`)).join('') + `<p class="small muted">Read on ${esc(new Date(at).toLocaleString())}.</p>`;
  }

  let t; let last = 0;
  const off = on((what) => {
    if (!['origins', 'enrich', 'details', 'plays'].includes(what)) return;
    const n = origins.done + state.enrich.done;
    if (n - last >= 20 || what === 'details' || what === 'plays' || (what === 'origins' && !origins.running)) {
      last = n; clearTimeout(t);
      t = setTimeout(() => { const y = window.scrollY; draw(); window.scrollTo(0, y); }, 400);
    }
  });
  draw();
  return () => { off(); clearTimeout(t); };
}
