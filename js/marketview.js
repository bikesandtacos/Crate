import { state, esc, fmtInt, money, on, toast } from './core.js';
import { market, loadMarket, marketAll, stopMarket, setTarget, syncWants, wantFindings, upgradeFindings, upgradeCandidates } from './market.js';

const sellUrl = (id) => `https://www.discogs.com/sell/release/${id}`;
const ago = (t) => { if (!t) return 'never'; const h = Math.round((Date.now() - t) / 36e5); return h < 1 ? 'just now' : h < 48 ? `${h}h ago` : `${Math.round(h / 24)}d ago`; };
const pressing = (v) => [String(v.released || '').slice(0, 4), v.country, v.label, v.catno].filter(Boolean).join(' · ');

export function renderMarket(el) {
  el.onclick = null;
  el.innerHTML = '<section class="band"><p class="muted"><span class="spin"></span> Loading market watch…</p></section>';
  let off = () => {};
  loadMarket().then(() => {
    draw();
    if (!market.running && Date.now() - market.wantsAt > 864e5) marketAll();
    let t;
    off = on((w) => { if (w === 'market') { clearTimeout(t); t = setTimeout(() => { const y = window.scrollY; draw(); window.scrollTo(0, y); }, 250); } });
  });

  function draw() {
    const wf = wantFindings();
    const uf = upgradeFindings();
    const alerts = [
      ...wf.flatMap(({ w, c }) => c.flags.map((f) => ({ f, title: w.title, artist: w.artist, thumb: w.thumb, v: c.versions.find((x) => x.id === f.id) || c.best, kind: 'Wantlist' }))),
      ...uf.flatMap(({ i, c }) => c.flags.map((f) => ({ f, title: i.title, artist: i.artist, thumb: i.thumb, v: c.versions.find((x) => x.id === f.id) || c.best, kind: 'Upgrade' }))),
    ];
    const order = { target: 0, new: 1, deal: 2, drop: 3 };
    alerts.sort((a, b) => order[a.f.type] - order[b.f.type]);
    alerts.splice(40);
    const cands = upgradeCandidates().length;

    el.innerHTML = `
    <section class="band">
      <div class="seg" role="tablist"><a href="#discover">Suggestions</a><a class="on" href="#market">Market watch</a></div>
      <h1 style="margin-top:14px">Market watch</h1>
      <p class="muted">Every vinyl pressing of everything on your wantlist, plus original pressings of records you own as reissues or in worn condition. Crate checks Discogs listings while the app is open, a batch at a time, and your Friday scout reports what it found.</p>
      <div class="card" style="padding:12px 16px">
        <div class="row" style="justify-content:space-between">
          <span class="small">Wantlist: <b>${fmtInt(market.wants.length)}</b> titles, synced ${ago(market.wantsAt)} · ${market.running ? `<span class="spin"></span> Checking ${market.done} of ${market.total}…` : `${fmtInt(wf.length)} titles checked`}</span>
          ${market.running ? '<button id="mk-stop">Pause</button>' : '<button class="primary" id="mk-go">Check now</button>'}
        </div>
        ${market.error ? `<p class="err small" style="margin:6px 0 0">${esc(market.error)}</p>` : ''}
      </div>

      <h2 class="sec-h">Alerts</h2>
      ${alerts.length ? `<ul class="mk-list">${alerts.map((a) => `<li class="mk-row">
          ${a.thumb ? `<img src="${esc(a.thumb)}" alt="" loading="lazy">` : '<span class="noimg"></span>'}
          <span><span class="badge ${a.f.type === 'target' || a.f.type === 'deal' ? 'good' : 'warn'}">${esc(a.f.text)}</span>
            <b>${esc(a.title)}</b><small>${esc(a.artist)} · ${esc(a.kind)}${a.v ? ' · ' + esc(pressing(a.v)) : ''}</small></span>
          <span class="mk-price">${a.v && a.v.lowest != null ? esc(money(a.v.lowest)) : ''}<a href="${sellUrl(a.f.id)}" target="_blank" rel="noopener">Listings</a></span></li>`).join('')}</ul>`
        : `<p class="muted small">No alerts yet. Alerts appear when a pressing is newly listed, drops in price, falls under your target, or lists well under Discogs’ suggested price. The first check sets the baseline.</p>`}

      <h2 class="sec-h">Your wantlist</h2>
      ${market.wants.length ? `<ul class="mk-list">${market.wants.map((w) => {
        const c = market.checks.get('w:' + w.id);
        const sale = c ? c.versions.filter((v) => v.forSale > 0) : [];
        return `<li class="mk-row">
          ${w.thumb ? `<img src="${esc(w.thumb)}" alt="" loading="lazy">` : '<span class="noimg"></span>'}
          <span><b>${esc(w.title)}</b><small>${esc(w.artist)}${w.year ? ' · ' + w.year : ''}</small>
            <small>${c ? (c.best ? `Cheapest: ${esc(money(c.best.lowest))} (${esc(pressing(c.best))})${c.best.suggested ? ` · VG+ suggested ${esc(money(c.best.suggested))}` : ''} · ${sale.length} of ${c.versions.length} pressings for sale` : `None of ${c.versions.length} pressings for sale`) + ` · checked ${ago(c.at)}` : 'Waiting for first check'}</small>
            <span class="row" style="gap:6px;margin-top:6px"><label class="small muted">Target $</label><input class="mk-target" inputmode="decimal" data-target="${w.id}" value="${w.target || ''}" placeholder="none" aria-label="Target price for ${esc(w.title)}"><button class="mk-save" data-save="${w.id}">Save</button></span></span>
          <span class="mk-price">${c && c.best ? esc(money(c.best.lowest)) : ''}<a href="${sellUrl(c && c.best ? c.best.id : w.id)}" target="_blank" rel="noopener">Listings</a></span></li>`;
      }).join('')}</ul>`
        : `<p class="muted small">${market.wantsAt ? 'Your Discogs wantlist is empty. Add titles from Explore or on Discogs.' : 'Loading your wantlist…'}</p>`}

      <h2 class="sec-h">Upgrades for records you own</h2>
      <p class="muted small">${fmtInt(cands)} of your records are reissues or graded VG or lower. Crate checks original pressings for the ones you rate and play most.</p>
      ${uf.length ? `<ul class="mk-list">${uf.map(({ i, c, reissue, cond }) => `<li class="mk-row">
          ${i.thumb ? `<img src="${esc(i.thumb)}" alt="" loading="lazy">` : '<span class="noimg"></span>'}
          <span><b><a href="#r-${i.instance}">${esc(i.title)}</a></b><small>${esc(i.artist)} · yours: ${reissue ? 'reissue' : ''}${reissue && cond ? ', ' : ''}${esc(cond || '')}</small>
            <small>Original ${c.masterYear || ''} pressing for sale: ${esc(pressing(c.best))}</small></span>
          <span class="mk-price">${esc(money(c.best.lowest))}<a href="${sellUrl(c.best.id)}" target="_blank" rel="noopener">Listings</a></span></li>`).join('')}</ul>`
        : '<p class="muted small">No original pressings found for sale yet. They appear as checks run.</p>'}
      <p class="small muted" style="margin-top:18px">Discogs only exposes the cheapest price and number of copies per pressing. Open Listings to judge each seller, condition and shipping.</p>
    </section>`;

    const b = (sel, fn) => { const x = el.querySelector(sel); if (x) x.onclick = fn; };
    b('#mk-go', () => { for (const c of market.checks.values()) c.at = 0; marketAll({ budget: 60 }); });
    b('#mk-stop', () => stopMarket());
    el.onclick = async (e) => {
      const s = e.target.closest('[data-save]');
      if (!s) return;
      const w = market.wants.find((x) => String(x.id) === s.dataset.save);
      const input = el.querySelector(`[data-target="${s.dataset.save}"]`);
      const val = input.value.trim() ? Number(input.value.replace(/[^0-9.]/g, '')) : null;
      if (input.value.trim() && !(val > 0)) { toast('Enter a price like 40', true); return; }
      s.disabled = true;
      try { await setTarget(w, val); toast(val ? `Target set: $${val}. Saved to your Discogs want note.` : 'Target cleared'); } catch (err) { toast('Could not save: ' + err.message, true); }
      s.disabled = false;
    };
  }
  return () => off();
}

export { syncWants };
