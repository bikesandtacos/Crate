import { state, esc, fmtInt, sortName, countBy, formatLine } from './core.js';

const ui = { order: 'shuffle', genre: '', seed: Math.random(), index: 0 };

// Deterministic shuffle so returning to Flip keeps your place in the same crate.
function shuffled(list, seed) {
  const a = list.slice();
  let s = Math.floor(seed * 2 ** 31) || 1;
  const rnd = () => ((s = (s * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

function ordered() {
  const list = state.items.filter((i) => !ui.genre || i.genres.includes(ui.genre));
  if (ui.order === 'shuffle') return shuffled(list, ui.seed);
  const by = {
    artist: (a, b) => sortName(a.artist).localeCompare(sortName(b.artist)) || (a.year || 0) - (b.year || 0),
    added: (a, b) => (b.added || '').localeCompare(a.added || ''),
    year: (a, b) => (a.year || 9999) - (b.year || 9999),
  }[ui.order];
  return list.sort(by);
}

export function renderFlip(el) {
  const genres = countBy(state.items, (i) => i.genres).map((g) => g[0]).sort();
  const list = ordered();
  if (ui.index >= list.length) ui.index = 0;
  el.onclick = null;
  el.innerHTML = `
  <section class="flip">
    <div class="flip-tools band">
      <select id="fl-order" aria-label="Order">
        <option value="shuffle">Shuffled</option><option value="artist">Artist A–Z</option>
        <option value="added">Recently added</option><option value="year">Release year</option>
      </select>
      <select id="fl-genre" aria-label="Genre"><option value="">All genres</option>${genres.map((g) => `<option ${g === ui.genre ? 'selected' : ''} value="${esc(g)}">${esc(g)}</option>`).join('')}</select>
      <button id="fl-shuffle" ${ui.order === 'shuffle' ? '' : 'hidden'}>Shuffle again</button>
      <span class="small muted" id="fl-count"></span>
    </div>
    ${list.length ? `
    <div class="flip-track" id="fl-track" tabindex="0" aria-label="Record covers, swipe to flip">
      ${list.map((i, n) => `<a class="slide" href="#r-${i.instance}" data-n="${n}">
        <span class="sleeve">${i.cover || i.thumb ? `<img ${Math.abs(n - ui.index) <= 4 ? 'src' : 'data-src'}="${esc(i.cover || i.thumb)}" alt="${esc(i.artist)} – ${esc(i.title)}" width="600" height="600">` : `<span class="nocover">${esc(i.title)}</span>`}</span>
        <span class="cap"><b>${esc(i.artist)}</b><span>${esc(i.title)}</span><small>${esc([i.year || '', i.labels[0] ? i.labels[0].name : '', formatLine(i)].filter(Boolean).join(' · '))}</small></span>
      </a>`).join('')}
    </div>
    <div class="flip-nav band">
      <button id="fl-prev" aria-label="Previous record">‹ Prev</button>
      <input type="range" id="fl-scrub" min="0" max="${Math.max(0, list.length - 1)}" value="${ui.index}" aria-label="Jump through the crate">
      <button id="fl-next" aria-label="Next record">Next ›</button>
    </div>` : '<p class="band muted">No records in this genre.</p>'}
  </section>`;

  el.querySelector('#fl-order').value = ui.order;
  el.querySelector('#fl-order').onchange = (e) => { ui.order = e.target.value; ui.index = 0; renderFlip(el); };
  el.querySelector('#fl-genre').onchange = (e) => { ui.genre = e.target.value; ui.index = 0; renderFlip(el); };
  el.querySelector('#fl-shuffle').onclick = () => { ui.seed = Math.random(); ui.index = 0; renderFlip(el); };
  if (!list.length) return;

  const track = el.querySelector('#fl-track');
  const slides = [...track.children];
  const count = el.querySelector('#fl-count');
  const scrub = el.querySelector('#fl-scrub');

  const go = (n, smooth = true) => {
    n = Math.max(0, Math.min(list.length - 1, n));
    const s = slides[n];
    track.scrollTo({ left: s.offsetLeft - (track.clientWidth - s.clientWidth) / 2, behavior: smooth ? 'smooth' : 'auto' });
  };
  const current = () => {
    const mid = track.scrollLeft + track.clientWidth / 2;
    let best = 0; let dist = Infinity;
    // Binary-ish scan is unnecessary at crate sizes; slides are uniform width.
    const w = slides[0].offsetWidth + parseFloat(getComputedStyle(track).columnGap || 0);
    const guess = Math.round((mid - slides[0].offsetLeft - slides[0].offsetWidth / 2) / w);
    for (let n = Math.max(0, guess - 2); n <= Math.min(slides.length - 1, guess + 2); n++) {
      const c = slides[n].offsetLeft + slides[n].offsetWidth / 2;
      if (Math.abs(c - mid) < dist) { dist = Math.abs(c - mid); best = n; }
    }
    return best;
  };
  const update = () => {
    const n = current();
    ui.index = n;
    count.textContent = `${fmtInt(n + 1)} of ${fmtInt(list.length)}`;
    scrub.value = n;
  };
  // Scale follows the swipe continuously: centre cover full size, neighbours a touch smaller. No dimming.
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let raf = 0;
  const shape = () => {
    raf = 0;
    const mid = track.scrollLeft + track.clientWidth / 2;
    const w = slides[0].offsetWidth || 1;
    const n = current();
    for (let k = Math.max(0, n - 3); k <= Math.min(slides.length - 1, n + 3); k++) {
      const c = slides[k].offsetLeft + slides[k].offsetWidth / 2;
      const d = Math.min(1, Math.abs(c - mid) / w);
      slides[k].style.setProperty('--s', reduce ? 1 : (1 - 0.06 * d).toFixed(4));
      slides[k].style.setProperty('--c', (1 - d).toFixed(3));
    }
  };
  // Load covers well before they reach the centre so nothing pops in.
  const io = new IntersectionObserver((entries) => {
    for (const e of entries) {
      if (!e.isIntersecting) continue;
      const img = e.target.querySelector('img[data-src]');
      if (img) { img.src = img.dataset.src; img.removeAttribute('data-src'); }
      io.unobserve(e.target);
    }
  }, { root: track, rootMargin: '0px 300%' });
  slides.forEach((s) => { if (s.querySelector('img[data-src]')) io.observe(s); });

  let t;
  track.addEventListener('scroll', () => { if (!raf) raf = requestAnimationFrame(shape); clearTimeout(t); t = setTimeout(update, 60); }, { passive: true });
  el.querySelector('#fl-prev').onclick = () => go(current() - 1);
  el.querySelector('#fl-next').onclick = () => go(current() + 1);
  scrub.oninput = () => go(Number(scrub.value), false);
  const onKey = (e) => {
    if (!document.getElementById('sheet').hidden || /INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName) && document.activeElement !== track) return;
    if (e.key === 'ArrowRight') { e.preventDefault(); go(current() + 1); }
    if (e.key === 'ArrowLeft') { e.preventDefault(); go(current() - 1); }
  };
  document.addEventListener('keydown', onKey);
  // Tapping a side record brings it to the front instead of opening it.
  track.addEventListener('click', (e) => {
    const s = e.target.closest('.slide');
    if (s && Number(s.dataset.n) !== current()) { e.preventDefault(); go(Number(s.dataset.n)); }
  });
  requestAnimationFrame(() => { go(ui.index, false); update(); shape(); });
  return () => { document.removeEventListener('keydown', onKey); io.disconnect(); };
}
