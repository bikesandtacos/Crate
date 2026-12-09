import { state, esc, fmtInt, money, on, toast } from './core.js';
import { market, loadMarket, marketAll, stopMarket, setTarget, syncWants, wantFindings, upgradeFindings, upgradeCandidates, addWatch, removeWatch, checkWatchNow, watchFindings } from './market.js';
import { safeUrl } from './core.js';

const wl = { q: '', html: '' };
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
    const redraw = () => {
      // Don't yank the page out from under someone typing.
      const a = document.activeElement;
      if (a && el.contains(a) && /INPUT|SELECT|TEXTAREA/.test(a.tagName)) { t = setTimeout(redraw, 1500); return; }
      const y = window.scrollY; draw(); window.scrollTo(0, y);
    };
    off = on((w) => { if (w === 'market') { clearTimeout(t); t = setTimeout(redraw, 400); } });
  });

  function draw() {
    const wf = wantFindings();
    const uf = upgradeFindings();
    const cf = watchFindings();
    const alerts = [
      ...cf.filter((x) => x.c).flatMap(({ w, c }) => c.flags.map((f) => ({ f, title: w.title, artist: w.artist, thumb: w.thumb, v: c.versions.find((x) => x.id === f.id) || c.best, kind: 'Watchlist' }))),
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
      <p class="muted">Every vinyl pressing of everything on your Crate watchlist and Discogs wantlist, plus original pressings of records you own as reissues or in worn condition. Crate checks Discogs listings while the app is open, a batch at a time, and your Friday scout reports what it found.</p>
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

      <h2 class="sec-h">Crate watchlist</h2>
      <p class="muted small">Albums you’re shopping for without putting them on your Discogs wantlist. Ask the assistant (chat button) too: “find me an original pressing of Europe ’72 under $80.”</p>
      <form id="wl-form" class="row" style="margin-bottom:10px" autocomplete="off">
        <input id="wl-q" placeholder="Artist and album to watch" style="flex:3 1 220px" aria-label="Album to watch" value="${esc(wl.q)}">
        <button class="primary" type="submit">Find</button>
      </form>
      <div id="wl-results">${wl.html}</div>
      ${market.watch.length ? `<ul class="mk-list">${cf.map(({ w, c }) => {
        const sale = c ? c.versions.filter((v) => v.forSale > 0) : [];
        return `<li class="mk-row">
          ${w.thumb ? `<img src="${esc(w.thumb)}" alt="" loading="lazy">` : '<span class="noimg"></span>'}
          <span><b>${esc(w.title)}</b><small>${esc(w.artist)}${w.year ? ' · ' + w.year : ''}${w.original ? ' · original pressings only' : ''}${w.country ? ' · ' + esc(w.country) : ''}${w.notes ? ' · ' + esc(w.notes) : ''}</small>
            <small>${c ? (c.best ? `Cheapest: ${esc(money(c.best.lowest))} (${esc(pressing(c.best))})${c.best.suggested ? ` · VG+ suggested ${esc(money(c.best.suggested))}` : ''} · ${sale.length} of ${c.versions.length} pressings for sale` : `None of ${c.versions.length} matching pressings for sale`) + ` · checked ${ago(c.at)}` : 'Not checked yet'}</small>
            <span class="row" style="gap:6px;margin-top:6px"><label class="small muted">Target $</label><input class="mk-target" inputmode="decimal" data-wtarget="${esc(w.key)}" value="${w.target || ''}" placeholder="none" aria-label="Target price">
              <label class="small row" style="gap:4px"><input type="checkbox" data-worig="${esc(w.key)}" ${w.original ? 'checked' : ''} style="width:18px;height:18px;min-height:0"> Originals only</label>
              <button class="mk-save" data-wsave="${esc(w.key)}">Save</button><button class="mk-save" data-wcheck="${esc(w.key)}">Check</button><button class="mk-save danger" data-wrm="${esc(w.key)}" aria-label="Stop watching">×</button></span></span>
          <span class="mk-price">${c && c.best ? esc(money(c.best.lowest)) : ''}${c && c.best ? `<a href="${sellUrl(c.best.id)}" target="_blank" rel="noopener">Listings</a>` : ''}</span></li>`;
      }).join('')}</ul>` : '<p class="muted small">Nothing on your Crate watchlist yet.</p>'}

      <h2 class="sec-h">Your Discogs wantlist</h2>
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
    el.querySelector('#wl-form').onsubmit = async (e) => {
      e.preventDefault();
      const q = el.querySelector('#wl-q').value.trim(); if (!q) return;
      const box = el.querySelector('#wl-results');
      wl.q = q;
      box.innerHTML = '<p class="small muted"><span class="spin"></span> Searching Discogs…</p>';
      try {
        const r = await state.api.search({ q, type: 'master', per_page: 6 });
        const res = (r && r.results) || [];
        wl.html = res.length ? `<ul class="mk-list">${res.map((x) => `<li class="mk-row">${safeUrl(x.thumb) ? `<img src="${esc(x.thumb)}" alt="" loading="lazy">` : '<span class="noimg"></span>'}<span><b>${esc(x.title)}</b><small>${esc([x.year, (x.genre || []).join(', ')].filter(Boolean).join(' · '))}</small></span><span class="mk-price"><button class="mk-save primary" data-wadd="${x.id}" data-wtitle="${esc(x.title)}" data-wyear="${esc(x.year || '')}" data-wthumb="${esc(safeUrl(x.thumb))}">Watch</button></span></li>`).join('')}</ul>` : '<p class="small muted">No albums found. Try artist and title.</p>';
        const live = el.querySelector('#wl-results'); if (live) live.innerHTML = wl.html;
      } catch (err) { box.innerHTML = `<p class="small err">${esc(err.message)}</p>`; }
    };
    el.onclick = async (e) => {
      const add = e.target.closest('[data-wadd]');
      if (add) {
        const [artist, ...rest] = add.dataset.wtitle.split(' - ');
        add.disabled = true;
        const w = await addWatch({ master: Number(add.dataset.wadd), artist, title: rest.join(' - ') || artist, year: Number(add.dataset.wyear) || 0, thumb: add.dataset.wthumb });
        toast(`Watching ${w.title}. Checking prices…`);
        wl.html = ''; wl.q = ''; const rb = el.querySelector('#wl-results'); if (rb) rb.innerHTML = '';
        checkWatchNow(w.key).catch((err) => toast(err.message, true));
        return;
      }
      const ws = e.target.closest('[data-wsave]');
      if (ws) {
        const key = ws.dataset.wsave; const w = market.watch.find((x) => x.key === key);
        const t = el.querySelector(`[data-wtarget="${CSS.escape(key)}"]`).value.replace(/[^0-9.]/g, '');
        const orig = el.querySelector(`[data-worig="${CSS.escape(key)}"]`).checked;
        await removeWatch(key);
        const nw = await addWatch({ ...w, target: t ? Number(t) : null, original: orig });
        toast('Saved. Checking prices…'); checkWatchNow(nw.key).catch(() => {});
        return;
      }
      const wc = e.target.closest('[data-wcheck]');
      if (wc) { wc.disabled = true; wc.innerHTML = '<span class="spin"></span>'; try { await checkWatchNow(wc.dataset.wcheck); } catch (err) { toast(err.message, true); } return; }
      const wr = e.target.closest('[data-wrm]');
      if (wr) { await removeWatch(wr.dataset.wrm); toast('Removed from watchlist'); return; }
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
