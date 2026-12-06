import { state, esc, fmtInt, sortName, letterOf, formatLine, fieldByName, noteValue, shortCond, countBy } from './core.js';

const ui = { q: '', sort: 'artist', genre: '', style: '', folder: '' };

function matches(i, q) {
  if (!q) return true;
  const hay = `${i.artist} ${i.title} ${i.labels.map((l) => l.name + ' ' + l.catno).join(' ')} ${i.year || ''} ${i.styles.join(' ')}`.toLowerCase();
  return q.toLowerCase().split(/\s+/).every((w) => hay.includes(w));
}

const sorters = {
  artist: (a, b) => sortName(a.artist).localeCompare(sortName(b.artist)) || (a.year || 9999) - (b.year || 9999) || a.title.localeCompare(b.title),
  title: (a, b) => sortName(a.title).localeCompare(sortName(b.title)),
  year: (a, b) => (a.year || 9999) - (b.year || 9999) || sortName(a.artist).localeCompare(sortName(b.artist)),
  added: (a, b) => (b.added || '').localeCompare(a.added || ''),
};

export function renderRecords(el) {
  try {
    const f = JSON.parse(sessionStorage.getItem('crate.filter') || 'null');
    if (f) { Object.assign(ui, { q: '', genre: '', style: '' }, f); sessionStorage.removeItem('crate.filter'); }
  } catch { /* ignore */ }

  const genres = countBy(state.items, (i) => i.genres).map((g) => g[0]).sort();
  const styles = countBy(state.items, (i) => i.styles).map((g) => g[0]).sort();
  const opt = (list, cur, label) => `<option value="">${label}</option>` + list.map((g) => `<option ${g === cur ? 'selected' : ''} value="${esc(g)}">${esc(g)}</option>`).join('');

  el.innerHTML = `
  <div class="list-tools">
    <div class="row">
      <input type="search" id="q" placeholder="Search artist, title, label, cat no." value="${esc(ui.q)}" aria-label="Search records">
      <select id="sort" aria-label="Sort">
        <option value="artist">Artist A–Z</option><option value="title">Title A–Z</option>
        <option value="year">Release year</option><option value="added">Recently added</option>
      </select>
      <select id="genre" aria-label="Genre">${opt(genres, ui.genre, 'All genres')}</select>
      <select id="style" aria-label="Style">${opt(styles, ui.style, 'All styles')}</select>
      ${state.folders.length > 2 ? `<select id="folder" aria-label="Folder">${'<option value="">All folders</option>' + state.folders.filter((f) => f.id !== 0).map((f) => `<option ${String(f.id) === ui.folder ? 'selected' : ''} value="${f.id}">${esc(f.name)} (${f.count})</option>`).join('')}</select>` : ''}
    </div>
    <nav class="letters" id="letters" aria-label="Jump to letter"></nav>
  </div>
  <section class="band" style="padding-top:8px"><p class="count-line" id="count"></p><div id="list"></div></section>`;

  el.querySelector('#sort').value = ui.sort;
  const mc = fieldByName('Media Condition');

  const draw = () => {
    const list = state.items.filter((i) => matches(i, ui.q)
      && (!ui.genre || i.genres.includes(ui.genre))
      && (!ui.style || i.styles.includes(ui.style))
      && (!ui.folder || String(i.folder) === ui.folder)).sort(sorters[ui.sort]);
    el.querySelector('#count').textContent = `${fmtInt(list.length)} of ${fmtInt(state.items.length)} records`;
    const grouped = ui.sort === 'artist' || ui.sort === 'title';
    const keyOf = (i) => (ui.sort === 'title' ? letterOf(i.title) : ui.sort === 'artist' ? letterOf(i.artist) : ui.sort === 'year' ? (i.year ? Math.floor(i.year / 10) * 10 + 's' : 'No year') : '');
    let html = '';
    let lastKey = null;
    const present = new Set();
    let open = false;
    for (const i of list) {
      const k = keyOf(i);
      if ((grouped || ui.sort === 'year') && k !== lastKey) {
        if (open) html += '</ul>';
        html += `<h2 class="letter-h" id="L-${esc(k)}">${esc(k)}</h2><ul class="recs">`;
        open = true; lastKey = k; present.add(k);
      } else if (!open) { html += '<ul class="recs">'; open = true; }
      const label = i.labels[0];
      const cond = shortCond(noteValue(i, mc));
      html += `<li><a class="rec" href="#r-${i.instance}">
        ${i.thumb ? `<img src="${esc(i.thumb)}" alt="" loading="lazy" width="56" height="56">` : '<span class="noimg"></span>'}
        <span><span class="a">${esc(i.artist)}</span><span class="t">${esc(i.title)}</span>
          <span class="m">${esc([i.year || '', label ? `${label.name} ${label.catno}` : '', formatLine(i)].filter(Boolean).join(' · '))}</span></span>
        <span class="r">${cond ? `<span class="badge">${esc(cond)}</span>` : ''}${i.rating ? `<span class="small muted">${'★'.repeat(i.rating)}</span>` : ''}</span>
      </a></li>`;
    }
    if (open) html += '</ul>';
    el.querySelector('#list').innerHTML = html || '<p class="muted">No records match.</p>';
    const letters = el.querySelector('#letters');
    if (grouped) {
      letters.hidden = false;
      letters.innerHTML = ['#', ...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'].map((c) => `<a href="#records" data-jump="${c}" class="${present.has(c) ? '' : 'off'}">${c}</a>`).join('');
    } else letters.hidden = true;
  };

  let t;
  el.querySelector('#q').addEventListener('input', (e) => { ui.q = e.target.value; clearTimeout(t); t = setTimeout(draw, 120); });
  el.querySelector('#sort').addEventListener('change', (e) => { ui.sort = e.target.value; draw(); });
  el.querySelector('#genre').addEventListener('change', (e) => { ui.genre = e.target.value; draw(); });
  el.querySelector('#style').addEventListener('change', (e) => { ui.style = e.target.value; draw(); });
  const fs = el.querySelector('#folder');
  if (fs) fs.addEventListener('change', (e) => { ui.folder = e.target.value; draw(); });
  el.onclick = (ev) => {
    const j = ev.target.closest('[data-jump]');
    if (!j) return;
    ev.preventDefault();
    const h = document.getElementById('L-' + j.dataset.jump);
    if (h) h.scrollIntoView({ block: 'start' });
  };
  draw();
}
