import { state, esc, safeUrl, countBy, toast, fmtInt, enrichCoverage } from './core.js';
import * as store from './store.js';
import { askClaude, parseJSON, SUGGEST_SYSTEM } from './ai.js';
import { playsSummary } from './snap.js';
import { addWatch, checkWatchNow } from './market.js';

function profile() {
  const items = state.items;
  const top = (rows, n) => rows.slice(0, n).map(([k, c]) => `${k} (${c})`).join('; ');
  const artists = countBy(items, (i) => i.artists.filter((a) => a.id !== 194).map((a) => a.name));
  const styles = countBy(items, (i) => i.styles);
  const genres = countBy(items, (i) => i.genres);
  const labels = countBy(items, (i) => i.labels.slice(0, 1).map((l) => l.name));
  const decades = countBy(items.filter((i) => i.year), (i) => Math.floor(i.year / 10) * 10 + 's');
  const people = new Map();
  for (const i of items) {
    const d = state.details.get(i.id);
    if (!d) continue;
    const mains = new Set(i.artists.map((a) => a.id));
    for (const p of d.extraartists) {
      if (mains.has(p.id)) continue;
      const k = `${p.name} [${p.role.split(',')[0]}]`;
      people.set(k, (people.get(k) || 0) + 1);
    }
  }
  const keyPeople = [...people.entries()].filter((x) => x[1] >= 2).sort((a, b) => b[1] - a[1]).slice(0, 40);
  const titles = items.slice().sort((a, b) => a.artist.localeCompare(b.artist)).slice(0, 1500).map((i) => `${i.artist} – ${i.title}${i.year ? ` (${i.year})` : ''}`).join('\n');
  const ps = playsSummary();
  const playsBlock = ps.recent.length
    ? `\nTURNTABLE, LAST 30 DAYS: ${ps.count30} plays. Most played artists: ${ps.topArtists.map(([k, c]) => `${k} (${c})`).join('; ')}\nRecent plays, newest first:\n${ps.recent.join('\n')}\n`
    : '\nTURNTABLE: no plays logged yet.\n';
  return `COLLECTION PROFILE (${items.length} records)
Genres: ${top(genres, 10)}
Styles: ${top(styles, 30)}
Decades: ${top(decades, 10)}
Most-collected artists: ${top(artists, 50)}
Top labels: ${top(labels, 25)}
Recurring credited players/producers: ${keyPeople.map(([k, c]) => `${k} (${c})`).join('; ') || 'not loaded'}
${playsBlock}
ALL TITLES OWNED:
${titles}`;
}

export function renderDiscover(el) {
  const key = store.setting('anthropic');
  el.onclick = null;
  el.innerHTML = `
  <section class="band">
    <div class="seg" role="tablist"><a class="on" href="#discover">Suggestions</a><a href="#market">Market watch</a></div>
    <h1 style="margin-top:14px">Where to dig next</h1>
    <p class="muted">Albums to dig into and YouTube to watch, built from your collection, the players and producers who recur across it, and what you’ve been spinning lately. Each run costs about 5–10¢ on your Anthropic key.</p>
    ${key ? '' : '<p class="card">Add an Anthropic API key in <a href="#settings">Settings</a> to get suggestions.</p>'}
    <div class="row" style="margin:16px 0">
      <button class="primary" id="go" ${key ? '' : 'disabled'}>Suggest areas to explore</button>
      <input id="focus" placeholder="Optional steer, e.g. “more 70s jazz-funk” or “nothing from the 2010s”" style="flex:1 1 280px">
    </div>
    <p class="small muted" id="note"></p>
    <div id="out" class="areas"></div>
  </section>`;

  const out = el.querySelector('#out');
  const note = el.querySelector('#note');
  const cov = enrichCoverage();
  if (cov.have < cov.total) note.textContent = `Credits loaded for ${fmtInt(cov.have)} of ${fmtInt(cov.total)} releases; suggestions get sharper as the rest load.`;

  store.get('suggestions:' + state.username).then((saved) => {
    if (saved && !out.innerHTML) { paint(saved.data); note.textContent = `Last run ${new Date(saved.at).toLocaleString()}.`; }
  });

  el.querySelector('#go').addEventListener('click', async (ev) => {
    const btn = ev.currentTarget;
    btn.disabled = true; btn.innerHTML = '<span class="spin"></span> Thinking about your crate…';
    try {
      const steer = el.querySelector('#focus').value.trim();
      const { text } = await askClaude({
        key: store.setting('anthropic'), model: store.setting('model'), system: SUGGEST_SYSTEM, maxTokens: 4000,
        content: profile() + (steer ? `\n\nThe collector asks: ${steer}` : ''),
      });
      const data = parseJSON(text);
      await store.set('suggestions:' + state.username, { at: Date.now(), data });
      paint(data);
      note.textContent = 'Fresh suggestions. Tap “Find on Discogs” to check a pressing or add it to your wantlist.';
    } catch (e) {
      toast(e.message, true);
    }
    btn.disabled = false; btn.textContent = 'Suggest again';
  });

  function paint(data) {
    const areas = (data && data.areas) || [];
    const vids = (data && data.videos) || [];
    const vidHtml = vids.length ? `<div class="card"><h3>Watch on YouTube</h3><p class="small muted">Each opens a YouTube search for that performance or explainer.</p>
      <ul class="yt">${vids.map((v) => `<li><a href="https://www.youtube.com/results?search_query=${encodeURIComponent(v.search || v.title)}" target="_blank" rel="noopener">
        <span class="kind">${esc(v.kind || 'Video')}</span><b>${esc(v.title)}</b><small>${esc(v.why)}</small></a></li>`).join('')}</ul></div>` : '';
    out.innerHTML = vidHtml + areas.map((a, ai) => `
      <div class="card area">
        <h3>${esc(a.title)}</h3>
        <p>${esc(a.why)}</p>
        ${a.anchors && a.anchors.length ? `<div class="row">${a.anchors.map((x) => `<span class="chip">From: ${esc(x)}</span>`).join('')}</div>` : ''}
        <ul class="picks">${(a.picks || []).map((p, pi) => `
          <li class="pick" id="p-${ai}-${pi}">
            <span><span class="pa">${esc(p.artist)}</span> — <i>${esc(p.title)}</i>${p.year ? ` (${esc(p.year)})` : ''}</span>
            <span class="small muted">${esc(p.why)}</span>
            <div class="row"><button data-find="${ai}-${pi}">Find on Discogs</button></div>
          </li>`).join('')}</ul>
      </div>`).join('');
    out.onclick = async (ev) => {
      const b = ev.target.closest('[data-find]');
      const wb = ev.target.closest('[data-watch]');
      if (wb) {
        wb.disabled = true;
        const item = await addWatch({ master: Number(wb.dataset.watch) || 0, release: Number(wb.dataset.wrel) || 0, artist: wb.dataset.wa, title: wb.dataset.wt, year: Number(wb.dataset.wy) || 0, thumb: wb.dataset.wth });
        wb.outerHTML = '<b>Watching</b> (<a href="#market">Market watch</a>)';
        toast(`Watching ${item.title}`);
        checkWatchNow(item.key).catch(() => {});
        return;
      }
      const w = ev.target.closest('[data-want]');
      if (b) {
        const [ai, pi] = b.dataset.find.split('-').map(Number);
        const p = areas[ai].picks[pi];
        b.disabled = true; b.innerHTML = '<span class="spin"></span> Searching…';
        try {
          const r = await state.api.search({ type: 'master', artist: p.artist, release_title: p.title, per_page: 5 });
          let hit = r.results && r.results[0];
          if (!hit) {
            const r2 = await state.api.search({ q: `${p.artist} ${p.title}`, type: 'release', per_page: 5 });
            hit = r2.results && r2.results[0];
          }
          const li = out.querySelector(`#p-${ai}-${pi} .row`);
          if (!hit) { li.innerHTML = '<span class="small muted">Not found on Discogs under that name.</span>'; return; }
          let relId = hit.id;
          if (hit.type === 'master') {
            try { relId = (await state.api.master(hit.id)).main_release || 0; } catch { relId = 0; }
          }
          const owned = state.items.some((i) => i.id === relId || (hit.type === 'master' && i.master === hit.id));
          const url = safeUrl(hit.uri && hit.uri.startsWith('/') ? 'https://www.discogs.com' + hit.uri : hit.uri) || `https://www.discogs.com/${hit.type}/${hit.id}`;
          li.innerHTML = `<div class="found">${safeUrl(hit.thumb) ? `<img src="${esc(hit.thumb)}" alt="" loading="lazy">` : '<span></span>'}
            <span>${esc(hit.title)}${hit.year ? ` · ${esc(hit.year)}` : ''}<br>
            <a href="${esc(url)}" target="_blank" rel="noopener">Open on Discogs</a>
            ${owned ? '' : ` · <button data-watch="${hit.type === 'master' ? hit.id : ''}" data-wrel="${hit.type === 'master' ? '' : hit.id}" data-wa="${esc(p.artist)}" data-wt="${esc(p.title)}" data-wy="${esc(p.year || '')}" data-wth="${esc(safeUrl(hit.thumb))}" style="min-height:36px;padding:0 12px">Watch prices</button>`}
            ${owned ? ' · <b>Already in your crate</b>' : !relId ? '' : ` · <button data-want="${relId}" style="min-height:36px;padding:0 12px">Add to wantlist</button>`}</span></div>`;
        } catch (e) {
          toast('Search failed: ' + e.message, true);
          b.disabled = false; b.textContent = 'Find on Discogs';
        }
      } else if (w) {
        w.disabled = true;
        try { await state.api.addWant(w.dataset.want); w.outerHTML = '<b>On your wantlist</b>'; toast('Added to your Discogs wantlist'); } catch (e) { toast('Could not add: ' + e.message, true); w.disabled = false; }
      }
    };
  }
}
