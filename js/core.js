// Shared state, helpers, collection sync and credit enrichment.
import * as store from './store.js';
import { Discogs, trimRelease, cleanName } from './discogs.js';

export const state = {
  guest: false,       // read-only view of someone's public collection
  api: null,
  username: '',
  items: [],          // normalized collection instances
  fields: [],         // custom collection fields (Media Condition, Sleeve Condition, Notes)
  folders: [],
  value: null,        // {minimum, median, maximum}
  details: new Map(), // release id -> trimmed release
  syncedAt: 0,
  enrich: { running: false, done: 0, total: 0, error: '' },
  prices: new Map(),  // release id -> {at, data} Discogs price suggestions by condition
  valuation: { running: false, done: 0, total: 0, error: '' },
  plays: [],          // [{instance, id, artist, title, thumb, at}] newest first, this device
  listeners: new Set(),
};

export function emit(what) { for (const fn of state.listeners) { try { fn(what); } catch (e) { console.error(e); } } }
export function on(fn) { state.listeners.add(fn); return () => state.listeners.delete(fn); }

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const safeUrl = (u) => (typeof u === 'string' && u.startsWith('https://') ? u : '');
export const fmtInt = (n) => Number(n || 0).toLocaleString();

export function toast(msg, bad = false) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.className = 'toast' + (bad ? ' bad' : '');
  t.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => { t.hidden = true; }, bad ? 6000 : 3200);
}

export function setSync(html) { document.getElementById('sync').innerHTML = html; }

const ARTICLE = /^(the|a|an)\s+/i;
export function sortName(s) { return String(s || '').replace(ARTICLE, '').trim().toLocaleUpperCase(); }
export function letterOf(s) {
  const c = sortName(s).normalize('NFD').replace(/[̀-ͯ]/g, '').charAt(0);
  return /[A-Z]/.test(c) ? c : '#';
}

export function normalize(r) {
  const b = r.basic_information || {};
  const artists = (b.artists || []).map((a) => ({ id: a.id, name: cleanName(a.name), join: a.join || '' }));
  const artist = artists.map((a, i) => a.name + (i < artists.length - 1 ? (a.join && a.join !== ',' ? ` ${a.join} ` : ', ') : '')).join('');
  return {
    instance: r.instance_id,
    id: r.id,
    folder: r.folder_id,
    rating: r.rating || 0,
    added: r.date_added || '',
    notes: r.notes || [],
    title: b.title || '',
    year: b.year || 0,
    artists,
    artist: artist || 'Unknown artist',
    thumb: safeUrl(b.thumb),
    cover: safeUrl(b.cover_image),
    labels: (b.labels || []).map((l) => ({ id: l.id, name: cleanName(l.name), catno: l.catno })),
    formats: b.formats || [],
    genres: b.genres || [],
    styles: b.styles || [],
    master: b.master_id || 0,
  };
}

export function formatLine(item) {
  const f = item.formats[0];
  if (!f) return '';
  const desc = (f.descriptions || []).filter((d) => !['Album'].includes(d)).slice(0, 3);
  return [f.qty > 1 ? `${f.qty}×${f.name}` : f.name, ...desc].join(', ');
}

export function fieldByName(name) {
  const n = name.toLowerCase();
  return state.fields.find((f) => f.name.toLowerCase() === n) || null;
}
export function noteValue(item, field) {
  if (!field) return '';
  const n = item.notes.find((x) => x.field_id === field.id);
  return n ? n.value : '';
}
export function shortCond(v) {
  const m = String(v || '').match(/\(([^)]+)\)/);
  return m ? m[1] : v || '';
}
export function folderName(id) {
  const f = state.folders.find((x) => x.id === id);
  return f ? f.name : '';
}

// ---------- boot & sync ----------
export async function connect(token) {
  const api = new Discogs(token);
  await api.identity();
  state.api = api;
  state.username = api.username;
  store.setting('username', api.username);
  return api;
}

export async function loadCached() {
  const cached = await store.get('collection:' + state.username);
  if (cached) {
    state.items = cached.items || [];
    state.fields = cached.fields || [];
    state.folders = cached.folders || [];
    state.value = cached.value || null;
    state.syncedAt = cached.syncedAt || 0;
  }
  const det = await store.getPrefix('rel:');
  for (const [, v] of det) state.details.set(v.id, v);
  state.plays = state.guest ? [] : (await store.get('plays:' + state.username)) || [];
  const ps = await store.getPrefix('ps:');
  for (const [k, v] of ps) state.prices.set(Number(k.slice(3)), v);
  return !!cached;
}

async function saveCache() {
  await store.set('collection:' + state.username, {
    items: state.items, fields: state.fields, folders: state.folders, value: state.value, syncedAt: state.syncedAt,
  });
}

export async function sync() {
  const api = state.api;
  setSync('<span class="spin"></span> Syncing with Discogs…');
  try {
    const [fieldsRes, foldersRes] = await Promise.all([api.fields().catch(() => null), api.folders().catch(() => null)]);
    state.fields = (fieldsRes && fieldsRes.fields) || [];
    state.folders = (foldersRes && foldersRes.folders) || [];
    if (state.guest) state.folders = [];
    const raw = await api.allCollection((n, total) => setSync(`<span class="spin"></span> Loading ${fmtInt(n)} of ${fmtInt(total)}`));
    state.items = raw.map(normalize);
    if (!state.guest) { try { state.value = await api.value(); } catch { state.value = null; } } else state.value = null;
    state.syncedAt = Date.now();
    await saveCache();
    setSync(`${fmtInt(state.items.length)} records · synced`);
    snapshotValue().catch(() => {});
    emit('collection');
  } catch (e) {
    setSync('<span class="err">Sync failed</span>');
    toast(state.guest && (e.status === 403 || e.status === 401 || e.status === 404) ? 'This collection is private on Discogs, so it can’t be viewed here.' : 'Sync failed: ' + e.message, true);
    throw e;
  }
}

// Pull the newest additions only (after adding a record).
export async function syncRecent() {
  const res = await state.api.collectionPage(1, 'added', 'desc', 25);
  const known = new Set(state.items.map((i) => i.instance));
  const fresh = res.releases.map(normalize).filter((i) => !known.has(i.instance));
  state.items = fresh.concat(state.items);
  try { state.value = await state.api.value(); } catch { /* keep old */ }
  await saveCache();
  emit('collection');
  return fresh;
}

export async function updateItem(item) {
  const i = state.items.findIndex((x) => x.instance === item.instance);
  if (i >= 0) state.items[i] = item;
  await saveCache();
  emit('collection');
}

export async function removeItem(item) {
  state.items = state.items.filter((x) => x.instance !== item.instance);
  try { state.value = await state.api.value(); } catch { /* keep */ }
  await saveCache();
  emit('collection');
}

export async function getDetail(id, priority = true) {
  if (state.details.has(id)) return state.details.get(id);
  const raw = await state.api.release(id, priority);
  const d = trimRelease(raw);
  state.details.set(id, d);
  await store.set('rel:' + id, d);
  return d;
}

// Background: fetch full release data (credits, country, community stats) for every record.
export async function enrichAll() {
  const e = state.enrich;
  if (e.running) return;
  const todo = [...new Set(state.items.map((i) => i.id))].filter((id) => !state.details.has(id));
  e.running = true; e.error = ''; e.total = todo.length; e.done = 0;
  emit('enrich');
  for (const id of todo) {
    if (!e.running) break;
    try {
      await getDetail(id, false);
    } catch (err) {
      if (err.status === 401 || err.status === 0) { e.error = err.message; break; }
    }
    e.done++;
    if (e.done % 5 === 0 || e.done === e.total) emit('enrich');
  }
  e.running = false;
  emit('enrich');
  emit('details');
}
export function stopEnrich() { state.enrich.running = false; }
export function enrichCoverage() {
  const ids = new Set(state.items.map((i) => i.id));
  let have = 0;
  for (const id of ids) if (state.details.has(id)) have++;
  return { have, total: ids.size };
}

export function countBy(list, keyFn) {
  const m = new Map();
  for (const x of list) {
    const keys = keyFn(x);
    for (const k of Array.isArray(keys) ? keys : [keys]) {
      if (k === undefined || k === null || k === '') continue;
      m.set(k, (m.get(k) || 0) + 1);
    }
  }
  return [...m.entries()].sort((a, b) => b[1] - a[1]);
}

export function money(v) {
  if (v === null || v === undefined || v === '') return '—';
  if (typeof v === 'string') return v;
  if (typeof v === 'object' && v.value !== undefined) return new Intl.NumberFormat(undefined, { style: 'currency', currency: v.currency || state.api?.currency || 'USD' }).format(v.value);
  return new Intl.NumberFormat(undefined, { style: 'currency', currency: state.api?.currency || 'USD' }).format(v);
}

// ---------- value ----------
// Prices are refreshed once per calendar month.
export function monthStart(d = new Date()) { return new Date(d.getFullYear(), d.getMonth(), 1).getTime(); }
export function monthKey(t = Date.now()) { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; }
const fresh = (at) => at && at >= monthStart();
export async function getPrices(id, priority = true) {
  const c = state.prices.get(id);
  if (c && fresh(c.at)) return c.data;
  const data = await state.api.priceSuggestions(id, priority);
  const rec = { at: Date.now(), data: data || {} };
  state.prices.set(id, rec);
  await store.set('ps:' + id, rec);
  return rec.data;
}

export async function valueAll() {
  const v = state.valuation;
  if (state.guest) return;
  if (v.running) return;
  const todo = [...new Set(state.items.map((i) => i.id))].filter((id) => { const c = state.prices.get(id); return !c || !fresh(c.at); });
  v.running = true; v.error = ''; v.total = todo.length; v.done = 0;
  emit('value');
  for (const id of todo) {
    if (!v.running) break;
    try {
      await getPrices(id, false);
    } catch (err) {
      if (err.status === 0 || err.status === 401 || ((err.status === 403 || err.status === 422) && state.prices.size === 0)) {
        v.error = err.status === 403 || err.status === 422
          ? 'Discogs only gives suggested prices once your seller settings are filled in (Discogs → Settings → Seller Settings; you do not have to list anything). Lowest-listed prices still work.'
          : err.message;
        break;
      }
    }
    v.done++;
    if (v.done % 10 === 0 || v.done === v.total) emit('value');
  }
  v.running = false;
  emit('value');
  // Without seller settings Discogs gives no suggested prices; track lowest listings instead.
  // Lowest listings are refreshed monthly too: they set the floor under each estimate.
  await lowestAll();
  snapshotValue().catch(() => {});
}

export async function lowestAll() {
  const v = state.valuation;
  const ids = [...new Set(state.items.map((i) => i.id))].filter((id) => { const d = state.details.get(id); return d && !fresh(d.priceAt || d.fetched); });
  if (!ids.length) return;
  v.running = true; v.total = ids.length; v.done = 0; emit('value');
  for (const id of ids) {
    if (!v.running) break;
    try {
      const st = await state.api.marketStats(id, false);
      const d = state.details.get(id);
      d.lowest_price = st && st.lowest_price ? st.lowest_price.value : null;
      d.num_for_sale = st ? st.num_for_sale || 0 : 0;
      d.priceAt = Date.now();
      await store.set('rel:' + id, d);
    } catch (e) { if (e.status === 0 || e.status === 401) break; }
    v.done++;
    if (v.done % 10 === 0) emit('value');
  }
  v.running = false; emit('value');
}
export function stopValue() { state.valuation.running = false; }

export const DEFAULT_COND = 'Very Good Plus (VG+)';
// metric: 'suggested' (Discogs price suggestion for your media condition) or 'lowest' (cheapest listing now)
export function valueOf(item, metric) {
  if (metric === 'lowest') {
    const d = state.details.get(item.id);
    return d && typeof d.lowest_price === 'number' ? { value: d.lowest_price, assumed: false } : null;
  }
  const c = state.prices.get(item.id);
  if (!c || !c.data) return null;
  const cond = noteValue(item, fieldByName('Media Condition'));
  const key = cond && c.data[cond] ? cond : DEFAULT_COND;
  const p = c.data[key];
  if (!p || typeof p.value !== 'number') return null;
  // ~75th percentile: halfway from this grade's suggestion to the next grade up,
  // floored at the cheapest copy for sale right now.
  const idx = GRADES.indexOf(key);
  const up = idx > 0 ? c.data[GRADES[idx - 1]] : null;
  let est = up && typeof up.value === 'number' && up.value > p.value ? (p.value + up.value) / 2 : p.value;
  const d = state.details.get(item.id);
  const floor = d && typeof d.lowest_price === 'number' ? d.lowest_price : null;
  const floored = floor != null && floor > est;
  if (floored) est = floor;
  return { value: Math.round(est * 100) / 100, currency: p.currency, assumed: key !== cond, cond: key, base: p.value, floored };
}
export const GRADES = ['Mint (M)', 'Near Mint (NM or M-)', 'Very Good Plus (VG+)', 'Very Good (VG)', 'Good Plus (G+)', 'Good (G)', 'Fair (F)', 'Poor (P)'];
// Collection-level ~75th percentile from Discogs' low/median/high.
export function collectionP75(v) {
  if (!v) return null;
  const n = (x) => (typeof x === 'number' ? x : Number(String(x || '').replace(/[^0-9.]/g, '')) || 0);
  const med = n(v.median); const max = n(v.maximum);
  return med ? med + (max - med) / 2 : null;
}

// ---------- turntable play log ----------
export async function logPlay(entry) {
  const play = {
    instance: entry.instance || 0, id: entry.id || 0, artist: entry.artist || '', title: entry.title || '',
    thumb: entry.thumb || '', at: new Date().toISOString(),
  };
  state.plays.unshift(play);
  await store.set('plays:' + state.username, state.plays);
  emit('plays');
  return play;
}
export async function removePlay(at) {
  state.plays = state.plays.filter((p) => p.at !== at);
  await store.set('plays:' + state.username, state.plays);
  emit('plays');
}
export function playsOf(item) { return state.plays.filter((p) => (item.instance && p.instance === item.instance) || (p.id && p.id === item.id)); }

const n2 = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/^the\s+/, '').replace(/[^a-z0-9]/g, '');
// Find records in the collection that match what a photo or search says is playing.
export function matchOwned({ artist = '', title = '', catalog_numbers = [] }) {
  const a = n2(artist); const t = n2(title);
  const cats = (catalog_numbers || []).map(n2).filter((x) => x.length >= 3);
  return state.items.map((i) => {
    let s = 0;
    const it = n2(i.title); const ia = n2(i.artist);
    if (t && it === t) s += 45; else if (t && t.length >= 4 && (it.includes(t) || t.includes(it))) s += 28;
    if (a && (ia === a || ia.includes(a) || a.includes(ia))) s += 30;
    if (cats.length && i.labels.some((l) => cats.includes(n2(l.catno)))) s += 30;
    return { i, s };
  }).filter((x) => x.s >= 40).sort((x, y) => y.s - x.s).slice(0, 4);
}

// ---------- value history (weekly snapshots) ----------
const num = (v) => (typeof v === 'number' ? v : Number(String(v || '').replace(/[^0-9.]/g, '')) || 0);
// Monthly snapshots: one entry per calendar month, updated through the month as prices load.
// per: { instance: [suggestedForCondition|null, lowestListed|null] }
export async function monthHistory() {
  let hist = (await store.get('mhist:' + state.username)) || null;
  if (!hist) {
    // Fold earlier weekly snapshots into months.
    const old = (await store.get('vhist:' + state.username)) || [];
    const byMonth = new Map();
    for (const h of old) byMonth.set(monthKey(h.at), { month: monthKey(h.at), at: h.at, min: h.min, median: h.median, max: h.max, records: h.records, per: Object.fromEntries(Object.entries(h.per || {}).map(([k, v]) => [k, [v, null]])) });
    hist = [...byMonth.values()];
    await store.set('mhist:' + state.username, hist);
  }
  return hist;
}
export async function saveMonthHistory(hist) { await store.set('mhist:' + state.username, hist); }
export async function valueHistory() {
  return (await monthHistory()).map((h) => ({ ...h, per: Object.fromEntries(Object.entries(h.per || {}).map(([k, v]) => [k, v[0] != null ? v[0] : v[1]]).filter(([, v]) => v != null)) }));
}
export async function snapshotValue() {
  if (state.guest || !state.items.length) return;
  const hist = await monthHistory();
  const per = {};
  for (const i of state.items) {
    const sug = valueOf(i, 'suggested'); const low = valueOf(i, 'lowest');
    if (sug || low) per[i.instance] = [sug ? Math.round(sug.value * 100) / 100 : null, low ? Math.round(low.value * 100) / 100 : null];
  }
  const v = state.value || {};
  const snap = { month: monthKey(), at: Date.now(), min: num(v.minimum), median: num(v.median), max: num(v.maximum), records: state.items.length, owned: state.items.map((i) => i.instance), per };
  const i = hist.findIndex((h) => h.month === snap.month);
  if (i >= 0) hist[i] = snap; else hist.push(snap);
  hist.sort((a, b) => a.month.localeCompare(b.month));
  while (hist.length > 60) hist.shift();
  await saveMonthHistory(hist);
  emit('history');
}

// Headline collection value on the 75th-percentile method: sum of each record's estimate.
// Until most records are priced, fall back to the 75% point of Discogs' collection range.
export function collectionValue() {
  let sum = 0; let n = 0;
  for (const i of state.items) { const v = valueOf(i, 'suggested') || valueOf(i, 'lowest'); if (v) { sum += v.value; n++; } }
  const share = state.items.length ? n / state.items.length : 0;
  if (share >= 0.9 || !state.value) return { value: sum, priced: n, total: state.items.length, basis: 'records' };
  return { value: collectionP75(state.value), priced: n, total: state.items.length, basis: 'discogs' };
}
