import { state, esc, fmtInt, on, enrichAll, stopEnrich, enrichCoverage } from './core.js';

const ui = { mode: 'talent', role: 'guitar', min: 2, max: 160, selected: null };

// Discogs credit roles grouped into the instruments/jobs people ask about. Order matters (bass before guitar).
export const ROLES = [
  ['producer', 'Producers', /(^|\s|-)produc/i, /executive/i],
  ['guitar', 'Guitarists', /guitar|slide|dobro|pedal steel|lap steel/i, /bass/i],
  ['bass', 'Bassists', /\bbass\b|upright bass|double bass|contrabass/i, /clarinet|drum|trombone/i],
  ['drums', 'Drummers & percussion', /drum|percussion|congas|bongos|tambourine/i, /machine|programm/i],
  ['keys', 'Keyboards & piano', /keyboard|piano|organ|synth|clavinet|rhodes|mellotron|wurlitzer|harpsichord/i, null],
  ['strings', 'Fiddle, banjo, mandolin & strings', /fiddle|violin|viola|cello|banjo|mandolin/i, null],
  ['horns', 'Horns & woodwinds', /sax|trumpet|trombone|flugelhorn|french horn|tuba|flute|clarinet|horn/i, /arranged/i],
  ['vocals', 'Singers', /vocal|voice|choir/i, null],
  ['harmonica', 'Harmonica', /harmonica|harp \[|blues harp/i, null],
  ['engineer', 'Engineers & mixers', /engineer|recorded by|mixed by|mixing/i, /mastering/i],
  ['mastering', 'Mastering', /master/i, null],
  ['arranger', 'Arrangers & conductors', /arrang|conduct|orchestrat/i, null],
];
const roleOf = (key) => ROLES.find((r) => r[0] === key);
function matchesRole(roleStr, key) {
  const r = roleOf(key);
  return roleStr.split(',').map((x) => x.trim()).some((part) => r[2].test(part) && !(r[3] && r[3].test(part)));
}
const VARIOUS = 194;
const TYPE_LABEL = { artist: 'Artist', person: 'Player / producer / engineer', style: 'Style', genre: 'Genre', label: 'Label' };

function colors() {
  const cs = getComputedStyle(document.documentElement);
  const v = (n) => cs.getPropertyValue(n).trim();
  // light-dark() resolves on use, so read through a probe element.
  const probe = document.createElement('span');
  document.body.appendChild(probe);
  const read = (n) => { probe.style.color = `var(${n})`; return getComputedStyle(probe).color; };
  const out = { artist: read('--red'), person: read('--blue'), style: read('--violet'), genre: read('--green'), label: read('--amber'), line: read('--line'), ink: read('--ink'), muted: read('--muted'), card: read('--card') };
  probe.remove();
  return out || v;
}

// Build the entity graph from the collection (+ cached credits).
function build(mode, min, max) {
  const nodes = new Map();   // key -> {key, name, type, count, roles:Map, recs:Set(instance), artists:Set}
  const pairs = new Map();   // "k1|k2" -> weight
  const mainIds = new Set();
  for (const i of state.items) for (const a of i.artists) mainIds.add(a.id);

  const add = (key, name, type, inst) => {
    let n = nodes.get(key);
    if (!n) { n = { key, name, type, count: 0, roles: new Map(), recs: new Set(), artists: new Set() }; nodes.set(key, n); }
    if (!n.recs.has(inst)) { n.recs.add(inst); n.count++; }
    return n;
  };

  if (mode === 'producers' || mode === 'role') return buildRole(mode === 'producers' ? 'producer' : ui.role, min, max, mainIds);
  for (const i of state.items) {
    const keys = new Set();
    const mains = i.artists.filter((a) => a.id && a.id !== VARIOUS);
    for (const a of mains) { add('a:' + a.id, a.name, 'artist', i.instance); keys.add('a:' + a.id); }
    if (mode === 'talent' || mode === 'all') {
      const d = state.details.get(i.id);
      if (d) {
        const people = [...d.extraartists, ...d.tracklist.flatMap((t) => t.extraartists)].filter((p) => p.id && p.id !== VARIOUS).slice(0, 60);
        for (const p of people) {
          const key = 'a:' + p.id;
          const n = add(key, p.name, mainIds.has(p.id) ? 'artist' : 'person', i.instance);
          for (const r of p.role.split(',').map((s) => s.replace(/\[.*?\]/g, '').trim()).filter(Boolean)) n.roles.set(r, (n.roles.get(r) || 0) + 1);
          for (const m of mains) if (m.id !== p.id) n.artists.add(m.name);
          keys.add(key);
        }
      }
    }
    if (mode === 'sound' || mode === 'all') {
      for (const s of i.styles) { add('s:' + s, s, 'style', i.instance); keys.add('s:' + s); }
      if (mode === 'sound') for (const g of i.genres) { add('g:' + g, g, 'genre', i.instance); keys.add('g:' + g); }
    }
    if (mode === 'labels' || mode === 'all') {
      const l = i.labels.find((x) => x.id && !/^not on label/i.test(x.name));
      if (l) { add('l:' + l.id, l.name, 'label', i.instance); keys.add('l:' + l.id); }
    }
    const ks = [...keys].sort();
    for (let x = 0; x < ks.length; x++) for (let y = x + 1; y < ks.length; y++) {
      const p = ks[x] + '|' + ks[y];
      pairs.set(p, (pairs.get(p) || 0) + 1);
    }
  }

  let list = [...nodes.values()].filter((n) => n.count >= min);
  list.sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  list = list.slice(0, max);
  const keep = new Set(list.map((n) => n.key));
  let links = [];
  for (const [p, w] of pairs) {
    const [s, t] = p.split('|');
    if (keep.has(s) && keep.has(t)) links.push({ source: s, target: t, w });
  }
  links.sort((a, b) => b.w - a.w);
  links = links.slice(0, Math.max(300, list.length * 4));
  const deg = new Map();
  for (const l of links) { deg.set(l.source, (deg.get(l.source) || 0) + 1); deg.set(l.target, (deg.get(l.target) || 0) + 1); }
  const outNodes = list.filter((n) => deg.has(n.key) || n.count >= Math.max(min, 3)).map((n) => ({ ...n, deg: deg.get(n.key) || 0 }));
  return { nodes: outNodes, links, all: nodes, pairs };
}

// People credited in one role (e.g. guitar) linked to the headline artists they played for.
function buildRole(roleKey, min, max, mainIds) {
  const nodes = new Map();
  const pairs = new Map();
  const add = (key, name, type, inst) => {
    let n = nodes.get(key);
    if (!n) { n = { key, name, type, count: 0, roles: new Map(), recs: new Set(), artists: new Set() }; nodes.set(key, n); }
    if (!n.recs.has(inst)) { n.recs.add(inst); n.count++; }
    return n;
  };
  for (const i of state.items) {
    const d = state.details.get(i.id);
    if (!d) continue;
    const mains = i.artists.filter((a) => a.id && a.id !== VARIOUS);
    const seen = new Set();
    for (const p of [...d.extraartists, ...d.tracklist.flatMap((t) => t.extraartists)]) {
      if (!p.id || p.id === VARIOUS || !matchesRole(p.role, roleKey)) continue;
      const key = 'a:' + p.id;
      const n = add(key, p.name, mainIds.has(p.id) ? 'artist' : 'person', i.instance);
      if (!seen.has(key)) {
        for (const r of p.role.split(',').map((x) => x.replace(/\[.*?\]/g, '').trim()).filter((x) => x && matchesRole(x, roleKey))) n.roles.set(r, (n.roles.get(r) || 0) + 1);
      }
      seen.add(key);
    }
    for (const key of seen) {
      const n = nodes.get(key);
      for (const m of mains) {
        if ('a:' + m.id === key) continue;
        n.artists.add(m.name);
        const mk = 'a:' + m.id;
        const mn = add(mk, m.name, 'artist', i.instance);
        mn.role = true;
        const pk = [key, mk].sort().join('|');
        pairs.set(pk, (pairs.get(pk) || 0) + 1);
      }
    }
  }
  // People who meet the threshold, plus every artist they connect to.
  const people = [...nodes.values()].filter((n) => !n.role || n.artists.size).filter((n) => n.artists.size && n.count >= min)
    .sort((a, b) => b.artists.size - a.artists.size || b.count - a.count).slice(0, Math.floor(max * 0.6));
  const keep = new Set(people.map((n) => n.key));
  const links = [];
  for (const [p, w] of pairs) {
    const [a, b] = p.split('|');
    if (keep.has(a) || keep.has(b)) { links.push({ source: a, target: b, w }); keep.add(a); keep.add(b); }
  }
  const deg = new Map();
  for (const l of links) { deg.set(l.source, (deg.get(l.source) || 0) + 1); deg.set(l.target, (deg.get(l.target) || 0) + 1); }
  const out = [...keep].map((k) => nodes.get(k)).filter(Boolean).slice(0, max).map((n) => ({ ...n, deg: deg.get(n.key) || 0 }));
  const outKeys = new Set(out.map((n) => n.key));
  return { nodes: out, links: links.filter((l) => outKeys.has(l.source) && outKeys.has(l.target)), all: nodes, pairs, people, roleKey };
}

// People credited across several different headline artists: the connective tissue of the collection.
function connectors(all) {
  return [...all.values()].filter((n) => n.type === 'person' || (n.type === 'artist' && n.artists.size))
    .map((n) => ({ n, spread: n.artists.size }))
    .filter((x) => x.spread >= 2)
    .sort((a, b) => b.spread - a.spread || b.n.count - a.n.count)
    .slice(0, 12);
}

export function renderMap(el) {
  const cov = enrichCoverage();
  el.innerHTML = `
  <section class="band">
    <h1>Who and what connects your records</h1>
    <p class="muted">Circles are artists, session players, producers, styles and labels. A line means they share a record in your crate; thicker lines share more. Tap a circle to trace it.</p>
    <div class="row" style="margin:14px 0">
      <select id="mm-mode" aria-label="What to map" style="flex:1 1 200px">
        <option value="talent">Talent: artists and credited people</option>
        <option value="producers">Producers and who they produced</option>
        <option value="role">Players by instrument</option>
        <option value="sound">Sound: artists, genres and styles</option>
        <option value="labels">Labels: artists and labels</option>
        <option value="all">Everything</option>
      </select>
      <select id="mm-role" aria-label="Instrument or job" style="flex:1 1 200px">${ROLES.filter((r) => r[0] !== 'producer').map((r) => `<option value="${r[0]}">${r[1]}</option>`).join('')}</select>
      <label class="row small" style="flex:1 1 200px;gap:8px">Appears on at least
        <select id="mm-min" style="width:auto">${[1, 2, 3, 4, 5].map((n) => `<option ${n === ui.min ? 'selected' : ''}>${n}</option>`).join('')}</select> records</label>
      <input type="search" id="mm-q" placeholder="Find a person, artist or style" style="flex:2 1 220px" list="mm-names" aria-label="Find in map">
      <datalist id="mm-names"></datalist>
    </div>
    <div id="mm-enrich" class="card" style="margin-bottom:14px;padding:12px 16px"></div>
    <div class="map-wrap">
      <div>
        <div class="fig" id="mm-fig"><svg id="mm-svg" role="img" aria-label="Network of artists and collaborators"></svg></div>
        <div class="legend" style="margin-top:10px">
          <span><i style="background:var(--red)"></i>Artist</span><span><i style="background:var(--blue)"></i>Player / producer / engineer</span>
          <span><i style="background:var(--violet)"></i>Style</span><span><i style="background:var(--green)"></i>Genre</span><span><i style="background:var(--amber)"></i>Label</span>
        </div>
      </div>
      <aside class="side" id="mm-side"></aside>
    </div>
  </section>`;
  el.onclick = null;

  const modeSel = el.querySelector('#mm-mode');
  modeSel.value = ui.mode;
  const svgEl = el.querySelector('#mm-svg');
  const fig = el.querySelector('#mm-fig');
  const side = el.querySelector('#mm-side');
  const enrichBox = el.querySelector('#mm-enrich');
  let sim = null;
  let graph = null;
  let c = colors();
  let zoomG = null;
  let zoom = null;
  let nodeSel = null; let linkSel = null; let labelSel = null;

  const drawEnrich = () => {
    const e = state.enrich;
    const cv = enrichCoverage();
    if (cv.have >= cv.total) { enrichBox.innerHTML = `<span class="small muted">Credits loaded for all ${fmtInt(cv.total)} releases.</span>`; return; }
    const pct = cv.total ? (cv.have / cv.total) * 100 : 0;
    const mins = Math.ceil((cv.total - cv.have) / 55);
    enrichBox.innerHTML = `<div class="row" style="justify-content:space-between"><span class="small"><b>Credits for ${fmtInt(cv.have)} of ${fmtInt(cv.total)} releases.</b> ${e.running ? `Loading the rest, about ${mins} min (Discogs allows 60 requests a minute). Keep this page open.` : 'Session players and producers appear once their records load.'}</span>
      ${e.running ? '<button id="mm-stop">Pause</button>' : '<button id="mm-go" class="primary">Load credits</button>'}</div>
      <div class="progress"><i style="width:${pct.toFixed(1)}%"></i></div>${e.error ? `<p class="err small">${esc(e.error)}</p>` : ''}`;
    const go = enrichBox.querySelector('#mm-go'); if (go) go.onclick = () => enrichAll();
    const st = enrichBox.querySelector('#mm-stop'); if (st) st.onclick = () => stopEnrich();
  };

  const sideDefault = () => {
    if (graph.people) {
      const r = roleOf(graph.roleKey);
      side.innerHTML = `<div class="card"><h3>${esc(r[1])} in your crate</h3>
        ${graph.people.length ? `<p class="small muted">Ranked by how many different artists they worked with. Tap one to see who and on which records.</p>
        <ul class="plist">${graph.people.slice(0, 25).map((n) => `<li><button data-key="${esc(n.key)}"><span>${esc(n.name)}<br><small>${esc([...n.artists].slice(0, 3).join(', '))}${n.artists.size > 3 ? '…' : ''}</small></span><small>${n.artists.size} artist${n.artists.size > 1 ? 's' : ''} · ${n.count} rec</small></button></li>`).join('')}</ul>`
        : '<p class="small muted">No one credited in this role yet. Credits come from each release’s Discogs page, so they fill in as credits load. Band members are often listed only on the band’s own page, not on each album.</p>'}
        </div>`;
      return;
    }
    const conn = connectors(graph.all);
    side.innerHTML = `
      <div class="card"><h3>Connective tissue</h3>
        ${conn.length ? `<p class="small muted">People credited on records by the most different artists in your crate.</p>
        <ul class="plist">${conn.map((x) => `<li><button data-key="${esc(x.n.key)}"><span>${esc(x.n.name)}<br><small>${esc(topRoles(x.n, 2))}</small></span><small>${x.spread} artists</small></button></li>`).join('')}</ul>`
        : '<p class="small muted">Appears once credits are loaded (Talent or Everything view).</p>'}
      </div>
      <div class="card"><h3>Biggest hubs</h3><ul class="plist">${graph.nodes.slice().sort((a, b) => b.deg - a.deg).slice(0, 8).map((n) => `<li><button data-key="${esc(n.key)}"><span>${esc(n.name)}<br><small>${esc(TYPE_LABEL[n.type])}</small></span><small>${n.deg} links</small></button></li>`).join('')}</ul></div>`;
  };

  const topRoles = (n, k = 3) => [...n.roles.entries()].sort((a, b) => b[1] - a[1]).slice(0, k).map((r) => r[0]).join(', ') || TYPE_LABEL[n.type];

  const sideNode = (key) => {
    const n = graph.all.get(key);
    if (!n) return sideDefault();
    const neigh = [];
    for (const [p, w] of graph.pairs) {
      const [s, t] = p.split('|');
      if (s === key) neigh.push([t, w]); else if (t === key) neigh.push([s, w]);
    }
    neigh.sort((a, b) => b[1] - a[1]);
    const recs = state.items.filter((i) => n.recs.has(i.instance)).sort((a, b) => (a.year || 0) - (b.year || 0));
    const years = recs.map((r) => r.year).filter(Boolean);
    side.innerHTML = `
      <div class="card">
        <p class="small muted" style="margin:0">${esc(TYPE_LABEL[n.type])}</p>
        <h2 style="margin:2px 0 6px">${esc(n.name)}</h2>
        <p class="small">On <b>${n.count}</b> of your records${years.length ? `, ${Math.min(...years)}–${Math.max(...years)}` : ''}.${n.roles.size ? ` Credited as ${esc(topRoles(n, 4))}.` : ''}</p>
        ${n.artists.size ? `<p class="small">Worked with: ${esc([...n.artists].slice(0, 12).join(', '))}${n.artists.size > 12 ? '…' : ''}</p>` : ''}
        <div class="row"><button id="mm-clear">Back to overview</button>
        ${key.startsWith('a:') ? `<a class="btn" href="https://www.discogs.com/artist/${esc(key.slice(2))}" target="_blank" rel="noopener">On Discogs</a>` : ''}</div>
      </div>
      <div class="card"><h3>Strongest connections</h3><ul class="plist">${neigh.slice(0, 12).map(([k2, w]) => { const m = graph.all.get(k2); return m ? `<li><button data-key="${esc(k2)}"><span>${esc(m.name)}<br><small>${esc(TYPE_LABEL[m.type])}</small></span><small>${w} shared</small></button></li>` : ''; }).join('')}</ul></div>
      <div class="card"><h3>Records</h3><ul class="plist">${recs.slice(0, 40).map((r) => `<li><button data-rec="${r.instance}"><span>${esc(r.title)}<br><small>${esc(r.artist)}</small></span><small>${r.year || ''}</small></button></li>`).join('')}</ul></div>`;
    side.querySelector('#mm-clear').onclick = () => select(null);
  };

  side.addEventListener('click', (e) => {
    const k = e.target.closest('[data-key]');
    if (k) { select(k.dataset.key, true); return; }
    const r = e.target.closest('[data-rec]');
    if (r) location.hash = 'r-' + r.dataset.rec;
  });

  function select(key, center = false) {
    ui.selected = key;
    if (!key) { sideDefault(); highlight(null); return; }
    // A node can exist (e.g. a one-record session player) without being drawn; show its card anyway.
    sideNode(key);
    highlight(key);
    if (center && sim) {
      const n = sim.nodes().find((x) => x.key === key);
      if (n && zoom) {
        const W = fig.clientWidth; const H = fig.clientHeight;
        d3.select(svgEl).transition().duration(500).call(zoom.transform, d3.zoomIdentity.translate(W / 2, H / 2).scale(1.4).translate(-n.x, -n.y));
      }
    }
    if (window.innerWidth < 1000) side.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function highlight(key) {
    if (!nodeSel) return;
    if (!key) {
      nodeSel.attr('opacity', 1).attr('stroke', c.card);
      linkSel.attr('stroke-opacity', 0.35).attr('stroke', c.muted);
      labelSel.attr('opacity', (d) => (d.showLabel ? 1 : 0));
      return;
    }
    const nb = new Set([key]);
    linkSel.each((l) => { if (l.source.key === key) nb.add(l.target.key); if (l.target.key === key) nb.add(l.source.key); });
    nodeSel.attr('opacity', (d) => (nb.has(d.key) ? 1 : 0.12)).attr('stroke', (d) => (d.key === key ? c.ink : c.card));
    linkSel.attr('stroke-opacity', (l) => (l.source.key === key || l.target.key === key ? 0.9 : 0.04)).attr('stroke', (l) => (l.source.key === key || l.target.key === key ? c.ink : c.muted));
    labelSel.attr('opacity', (d) => (nb.has(d.key) ? 1 : 0));
  }

  function draw() {
    if (sim) sim.stop();
    graph = build(ui.mode, ui.min, ui.max);
    const dl = el.querySelector('#mm-names');
    dl.innerHTML = [...graph.all.values()].sort((a, b) => b.count - a.count).slice(0, 600).map((n) => `<option value="${esc(n.name)}">`).join('');
    const svg = d3.select(svgEl);
    svg.selectAll('*').remove();
    fig.querySelector('.empty')?.remove();
    if (!graph.nodes.length) {
      fig.insertAdjacentHTML('beforeend', '<div class="empty">Nothing to map at this threshold. Lower “appears on at least”, or load credits.</div>');
      sideDefault();
      return;
    }
    if (typeof d3 === 'undefined') { fig.insertAdjacentHTML('beforeend', '<div class="empty">The graph library did not load. Check your connection and reopen this tab.</div>'); return; }
    const W = fig.clientWidth; const H = fig.clientHeight;
    const nodes = graph.nodes.map((n) => ({ ...n }));
    const byCount = nodes.slice().sort((a, b) => b.count - a.count);
    const labelCut = byCount[Math.min(byCount.length - 1, W < 520 ? 14 : 34)].count;
    for (const n of nodes) { n.r = 4 + Math.sqrt(n.count) * 3.2; n.showLabel = n.count >= labelCut; }
    const links = graph.links.map((l) => ({ ...l }));
    const maxW = Math.max(1, ...links.map((l) => l.w));

    zoomG = svg.append('g');
    zoom = d3.zoom().scaleExtent([0.2, 6]).on('zoom', (ev) => zoomG.attr('transform', ev.transform));
    svg.call(zoom).on('dblclick.zoom', null);
    svg.on('click', (ev) => { if (ev.target === svgEl) select(null); });

    linkSel = zoomG.append('g').selectAll('line').data(links).join('line')
      .attr('stroke', c.muted).attr('stroke-opacity', 0.35).attr('stroke-width', (l) => 0.6 + (l.w / maxW) * 4);
    nodeSel = zoomG.append('g').selectAll('circle').data(nodes).join('circle')
      .attr('r', (d) => d.r).attr('fill', (d) => c[d.type]).attr('stroke', c.card).attr('stroke-width', 1.5).style('cursor', 'pointer')
      .on('click', (ev, d) => { ev.stopPropagation(); select(d.key); })
      .call(d3.drag()
        .on('start', (ev, d) => { if (!ev.active) sim.alphaTarget(0.2).restart(); d.fx = d.x; d.fy = d.y; })
        .on('drag', (ev, d) => { d.fx = ev.x; d.fy = ev.y; })
        .on('end', (ev, d) => { if (!ev.active) sim.alphaTarget(0); d.fx = null; d.fy = null; }));
    nodeSel.append('title').text((d) => `${d.name} · ${d.count} record${d.count > 1 ? 's' : ''}`);
    labelSel = zoomG.append('g').selectAll('text').data(nodes).join('text')
      .attr('class', 'node-label').attr('text-anchor', 'middle').attr('dy', (d) => -d.r - 4)
      .attr('opacity', (d) => (d.showLabel ? 1 : 0)).text((d) => (d.name.length > 26 ? d.name.slice(0, 25) + '…' : d.name));

    sim = d3.forceSimulation(nodes)
      .force('link', d3.forceLink(links).id((d) => d.key).distance((l) => 70 - Math.min(40, l.w * 6)).strength((l) => 0.2 + Math.min(0.6, l.w / maxW)))
      .force('charge', d3.forceManyBody().strength((d) => -60 - d.r * 6))
      .force('collide', d3.forceCollide().radius((d) => d.r + 3))
      .force('x', d3.forceX(W / 2).strength(0.05)).force('y', d3.forceY(H / 2).strength(0.07))
      .on('tick', () => {
        linkSel.attr('x1', (l) => l.source.x).attr('y1', (l) => l.source.y).attr('x2', (l) => l.target.x).attr('y2', (l) => l.target.y);
        nodeSel.attr('cx', (d) => d.x).attr('cy', (d) => d.y);
        labelSel.attr('x', (d) => d.x).attr('y', (d) => d.y);
      });
    sim.on('end', () => {
      // Fit everything in view once settled.
      const xs = nodes.map((n) => n.x); const ys = nodes.map((n) => n.y);
      const x0 = Math.min(...xs) - 30; const x1 = Math.max(...xs) + 30; const y0 = Math.min(...ys) - 30; const y1 = Math.max(...ys) + 30;
      const k = Math.min(2, 0.95 / Math.max((x1 - x0) / fig.clientWidth, (y1 - y0) / fig.clientHeight));
      if (!ui.selected) svg.transition().duration(600).call(zoom.transform, d3.zoomIdentity.translate(fig.clientWidth / 2, fig.clientHeight / 2).scale(k).translate(-(x0 + x1) / 2, -(y0 + y1) / 2));
    });

    if (ui.selected && graph.all.has(ui.selected)) select(ui.selected); else { ui.selected = null; sideDefault(); }
  }

  const roleSel = el.querySelector('#mm-role');
  roleSel.value = ui.role;
  const syncRoleSel = () => { roleSel.hidden = ui.mode !== 'role'; };
  syncRoleSel();
  modeSel.onchange = () => {
    ui.mode = modeSel.value; ui.selected = null;
    if ((ui.mode === 'role' || ui.mode === 'producers') && ui.min > 1) { ui.min = 1; el.querySelector('#mm-min').value = '1'; }
    syncRoleSel(); draw();
  };
  roleSel.onchange = () => { ui.role = roleSel.value; ui.selected = null; draw(); };
  el.querySelector('#mm-min').onchange = (e) => { ui.min = Number(e.target.value); draw(); };
  el.querySelector('#mm-q').addEventListener('change', (e) => {
    const q = e.target.value.trim().toLowerCase();
    if (!q || !graph) return;
    const hit = [...graph.all.values()].filter((n) => n.name.toLowerCase().includes(q)).sort((a, b) => (a.name.toLowerCase() === q ? -1 : 0) - (b.name.toLowerCase() === q ? -1 : 0) || b.count - a.count)[0];
    if (hit) select(hit.key, true);
  });

  // Arriving from Insights: focus a person.
  try {
    const node = sessionStorage.getItem('crate.mapnode');
    if (node) {
      sessionStorage.removeItem('crate.mapnode');
      ui.mode = 'talent'; modeSel.value = 'talent'; ui.min = 1; el.querySelector('#mm-min').value = '1'; ui.selected = node;
      roleSel.hidden = true;
    }
  } catch { /* ignore */ }
  // Arriving from a record's credits: focus its lead artist.
  try {
    const rid = sessionStorage.getItem('crate.mapfocus');
    if (rid) {
      sessionStorage.removeItem('crate.mapfocus');
      const it = state.items.find((i) => String(i.id) === rid);
      if (it && it.artists[0]) { ui.mode = 'talent'; modeSel.value = 'talent'; ui.min = 1; el.querySelector('#mm-min').value = '1'; ui.selected = 'a:' + it.artists[0].id; }
    }
  } catch { /* ignore */ }

  drawEnrich();
  const start = () => { c = colors(); draw(); if (ui.selected) setTimeout(() => select(ui.selected, true), 1200); };
  if (typeof d3 === 'undefined') window.addEventListener('load', start, { once: true }); else start();

  let last = enrichCoverage().have;
  let t = null;
  const off = on((what) => {
    if (what === 'enrich') drawEnrich();
    const have = enrichCoverage().have;
    if ((what === 'details' || have - last >= 40) && ui.mode !== 'sound' && ui.mode !== 'labels') {
      last = have; clearTimeout(t); t = setTimeout(draw, 300);
    }
  });
  const ro = new ResizeObserver(() => { if (sim) { sim.force('x', d3.forceX(fig.clientWidth / 2).strength(0.05)).force('y', d3.forceY(fig.clientHeight / 2).strength(0.07)); } });
  ro.observe(fig);
  return () => { off(); ro.disconnect(); if (sim) sim.stop(); clearTimeout(t); };
}
