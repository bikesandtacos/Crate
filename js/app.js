import * as store from './store.js';
import { state, on, connect, loadCached, sync, esc, toast, setSync, fmtInt, enrichAll, valueAll } from './core.js';
import { DEFAULT_MODEL } from './ai.js';
import { renderOverview } from './overview.js';
import { renderRecords } from './records.js';
import { openDetail, closeDetail } from './detail.js';
import { renderMap } from './mindmap.js';
import { renderDiscover } from './discover.js';
import { renderAdd } from './add.js';
import { renderFlip } from './flip.js';
import { renderSnap } from './snap.js';
import { renderInsights } from './insights.js';
import { originsAll } from './origins.js';
import { mountChat } from './chat.js';
import { renderMarket } from './marketview.js';
import { marketAll } from './market.js';
import { publishSummary, restoreHistory } from './publish.js';
import { renderPrices } from './prices.js';
import { renderValue } from './value.js';

const view = document.getElementById('view');
const views = { overview: renderOverview, records: renderRecords, flip: renderFlip, value: renderValue, snap: renderSnap, insights: renderInsights, market: renderMarket, prices: renderPrices, map: renderMap, discover: renderDiscover, add: renderAdd, settings: renderSettings };
let current = '';
let cleanup = null;

function route() {
  const hash = location.hash.replace(/^#/, '') || 'overview';
  if (!state.api) { renderSetup(); return; }
  const rec = hash.match(/^r-(\d+)$/);
  if (rec) {
    if (!current) show('overview');
    openDetail(Number(rec[1]));
    return;
  }
  const target = views[hash] ? hash : 'overview';
  const wasOpen = !document.getElementById('sheet').hidden;
  closeDetail();
  if (wasOpen && target === current) return; // keep list scroll position
  show(target);
}

const GUEST_BLOCKED = ['snap', 'add', 'discover', 'settings', 'market', 'prices'];
function show(name) {
  if (state.guest && GUEST_BLOCKED.includes(name)) name = 'overview';
  if (cleanup) { try { cleanup(); } catch { /* ignore */ } cleanup = null; }
  current = name;
  const tab = { add: 'snap', value: 'overview', market: 'discover', prices: 'overview' }[name] || name;
  for (const a of document.querySelectorAll('#tabs a')) a.classList.toggle('on', a.dataset.tab === tab);
  const r = views[name](view);
  cleanup = typeof r === 'function' ? r : null;
  window.scrollTo(0, 0);
}

on((what) => {
  if (what === 'collection' && current && ['overview', 'records'].includes(current)) show(current);
});

// ---------- setup ----------
function renderSetup(errorMsg = '') {
  document.getElementById('tabs').hidden = true;
  view.innerHTML = `
  <section class="band setup">
    <h1>Connect your Discogs collection</h1>
    <p class="muted">Crate reads and writes your collection directly with Discogs. Your keys stay in this browser only.</p>
    <ol>
      <li>Open <a href="https://www.discogs.com/settings/developers" target="_blank" rel="noopener">discogs.com/settings/developers</a> and copy your personal access token.</li>
      <li>Optional, for adding records by photo and for suggestions: an API key from <a href="https://console.anthropic.com/settings/keys" target="_blank" rel="noopener">console.anthropic.com</a>.</li>
    </ol>
    <form id="setup-form" autocomplete="off">
      <label class="field">Discogs personal access token
        <input id="tok" type="password" required spellcheck="false" autocapitalize="off" value="${esc(store.setting('token') || '')}">
      </label>
      <label class="field">Anthropic API key <span class="hint">Optional. Used only when you add by photo or ask for suggestions.</span>
        <input id="akey" type="password" spellcheck="false" autocapitalize="off" value="${esc(store.setting('anthropic') || '')}">
      </label>
      ${errorMsg ? `<p class="err">${esc(errorMsg)}</p>` : ''}
      <div class="row"><button class="primary" type="submit" id="go">Connect</button></div>
    </form>
  </section>`;
  document.getElementById('setup-form').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const tok = document.getElementById('tok').value.trim();
    const ak = document.getElementById('akey').value.trim();
    const btn = document.getElementById('go');
    btn.disabled = true; btn.innerHTML = '<span class="spin"></span> Connecting…';
    try {
      await connect(tok);
      store.setting('token', tok);
      store.setting('anthropic', ak || null);
      await start(true);
    } catch (e) {
      const msg = e.status === 401 ? 'Discogs rejected that token. Copy it again from the developers page.'
        : e.status === 0 ? 'This browser could not reach Discogs. Check your connection and try again.'
        : e.message;
      renderSetup(msg);
    }
  });
}

async function start(fresh) {
  document.getElementById('tabs').hidden = false;
  if (!state.guest) mountChat();
  const hadCache = await loadCached();
  if (hadCache) {
    setSync(`${fmtInt(state.items.length)} records`);
    route();
    if (fresh || Date.now() - state.syncedAt > 30 * 60 * 1000) sync().catch(() => {});
  } else {
    view.innerHTML = '<section class="band boot"><p><span class="spin"></span> Loading your collection from Discogs…</p></section>';
    try { await sync(); } catch { /* toast shown */ }
    route();
  }
  // Credits fill in quietly in the background; cached for next time.
  setTimeout(() => enrichAll().then(() => valueAll()), state.guest ? 1500 : 4000);
  setTimeout(() => originsAll().catch(() => {}), 9000);
  if (!state.guest) setTimeout(() => marketAll().catch(() => {}).then(() => publishSummary().catch((e) => console.warn('publish', e.message))), 60000);
  if (!state.guest) restoreHistory().catch(() => {});
  if (!state.guest) setTimeout(() => publishSummary().catch((e) => console.warn('publish', e.message)), 20000);
}

// ---------- settings ----------
function renderSettings(el) {
  const model = store.setting('model') || DEFAULT_MODEL;
  el.innerHTML = `
  <section class="band setup">
    <h1>Settings</h1>
    <p class="muted">Signed in to Discogs as <b>${esc(state.username)}</b>.</p>
    <form id="set-form" class="card" autocomplete="off">
      <label class="field">Discogs token <input id="s-tok" type="password" value="${esc(store.setting('token') || '')}"></label>
      <label class="field">Anthropic API key <span class="hint">For photo add and suggestions.</span><input id="s-ak" type="password" value="${esc(store.setting('anthropic') || '')}"></label>
      <label class="field">AI model <input id="s-model" value="${esc(model)}" spellcheck="false" autocapitalize="off"></label>
      <label class="field">GitHub token <span class="hint">Lets Crate publish a daily summary of your collection, plays, wantlist deals and upgrades to your repo for the Friday scout. Fine-grained token, bikesandtacos/Crate only, Contents: read and write.</span><input id="s-gh" type="password" value="${esc(store.setting('github') || '')}" spellcheck="false" autocapitalize="off"></label>
      <div class="row"><button class="primary" type="submit">Save</button></div>
    </form>
    <div class="card" style="margin-top:16px">
      <h3>Data</h3>
      <p class="muted small">${store.setting('publishedAt') ? `Scout summary published ${new Date(Number(store.setting('publishedAt'))).toLocaleString()}. ` : ''}Last synced ${state.syncedAt ? new Date(state.syncedAt).toLocaleString() : 'never'} · ${fmtInt(state.details.size)} releases with full credits cached.</p>
      <div class="row">
        <button id="s-sync">Sync now</button>
        ${store.setting('github') ? '<button id="s-pub">Publish summary now</button>' : ''}
        <button id="s-clear">Clear cached data</button>
        <button id="s-out" class="danger">Sign out</button>
      </div>
    </div>
  </section>`;
  el.querySelector('#set-form').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const tok = el.querySelector('#s-tok').value.trim();
    store.setting('anthropic', el.querySelector('#s-ak').value.trim() || null);
    store.setting('model', el.querySelector('#s-model').value.trim() || null);
    const gh = el.querySelector('#s-gh').value.trim();
    if (gh !== (store.setting('github') || '')) {
      store.setting('github', gh || null);
      if (gh) { try { await publishSummary({ force: true }); toast('GitHub connected. Summary published for the Friday scout.'); } catch (e) { toast(e.message, true); } return; }
    }
    if (tok && tok !== store.setting('token')) {
      try { await connect(tok); store.setting('token', tok); } catch (e) { toast('Token not accepted: ' + e.message, true); return; }
    }
    toast('Settings saved');
  });
  el.querySelector('#s-sync').addEventListener('click', () => sync().catch(() => {}));
  const pub = el.querySelector('#s-pub');
  if (pub) pub.addEventListener('click', async () => { pub.disabled = true; try { await publishSummary({ force: true }); toast('Summary published'); } catch (e) { toast(e.message, true); } pub.disabled = false; });
  el.querySelector('#s-clear').addEventListener('click', async () => {
    await store.clearAll(); state.details.clear(); toast('Cache cleared. Syncing…'); sync().catch(() => {});
  });
  el.querySelector('#s-out').addEventListener('click', async () => {
    store.setting('token', null); store.setting('anthropic', null); await store.clearAll();
    location.hash = ''; location.reload();
  });
}

// ---------- boot ----------
window.addEventListener('hashchange', route);
(async () => {
  const guestUser = new URLSearchParams(location.search).get('u');
  if (guestUser) {
    const { Discogs } = await import('./discogs.js');
    state.guest = true;
    state.username = guestUser.trim();
    state.api = new Discogs(null);
    state.api.username = state.username;
    state.api.gap = 2500; // Discogs allows 25 unauthenticated requests/minute
    document.documentElement.classList.add('guest');
    const bar = document.createElement('div');
    bar.className = 'guestbar';
    bar.textContent = `${state.username}'s record collection · view only`;
    document.querySelector('.top').after(bar);
    await start(false);
    return;
  }
  const tok = store.setting('token');
  if (!tok) { renderSetup(); return; }
  try {
    // Show cached data instantly while the token is re-checked.
    state.username = store.setting('username') || '';
    await connect(tok);
    await start(false);
  } catch (e) {
    if (e.status === 0 && state.username) {
      // Offline: browse cached data read-only.
      const { Discogs } = await import('./discogs.js');
      state.api = new Discogs(tok); state.api.username = state.username;
      await start(false);
      toast('Offline: showing your cached collection.', true);
    } else {
      renderSetup(e.status === 401 ? 'Your Discogs token no longer works. Paste a new one.' : e.message);
    }
  }
})();
