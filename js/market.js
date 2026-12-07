// Market scout: wantlist pressings for sale, price drops, targets, and upgrades for records you own.
import { state, emit, getPrices, fieldByName, noteValue, playsOf, DEFAULT_COND } from './core.js';
import { cleanName as cleanNameSafe } from './discogs.js';
import * as store from './store.js';

export const market = {
  wants: [], wantsAt: 0,
  checks: new Map(),   // key ("w:<releaseId>" or "u:<instance>") -> {at, versions:[...], flags:[...], best}
  running: false, done: 0, total: 0, error: '', loaded: false,
};
const DAY = 864e5;
const VERSIONS_PER_TITLE = 20;
const TARGET_RE = /\[target\s*\$?\s*(\d+(?:\.\d+)?)\]/i;
const k = () => 'market:' + state.username;

export async function loadMarket() {
  if (market.loaded) return;
  const saved = await store.get(k());
  if (saved) {
    market.wants = saved.wants || [];
    market.wantsAt = saved.wantsAt || 0;
    market.checks = new Map(saved.checks || []);
  }
  market.loaded = true;
}
async function save() {
  await store.set(k(), { wants: market.wants, wantsAt: market.wantsAt, checks: [...market.checks.entries()] });
}

function normWant(w) {
  const b = w.basic_information || {};
  const m = String(w.notes || '').match(TARGET_RE);
  return {
    id: w.id, master: b.master_id || 0, title: b.title || '', year: b.year || 0,
    artist: (b.artists || []).map((a) => cleanNameSafe(a.name)).join(', '),
    thumb: b.thumb || '', format: (b.formats && b.formats[0] && b.formats[0].name) || 'Vinyl',
    notes: w.notes || '', target: m ? Number(m[1]) : null, rating: w.rating || 0,
    label: b.labels && b.labels[0] ? `${cleanNameSafe(b.labels[0].name)} ${b.labels[0].catno}` : '',
  };
}

export async function syncWants() {
  const api = state.api;
  const first = await api.wantsPage(1);
  let all = first.wants || [];
  const pages = first.pagination ? first.pagination.pages : 1;
  for (let p = 2; p <= pages; p++) all = all.concat((await api.wantsPage(p)).wants || []);
  market.wants = all.map(normWant);
  market.wantsAt = Date.now();
  await save();
  emit('market');
  return market.wants;
}

export async function setTarget(want, value) {
  const clean = String(want.notes || '').replace(TARGET_RE, '').trim();
  const notes = value ? `[target $${value}]${clean ? ' ' + clean : ''}` : clean;
  await state.api.setWant(want.id, notes);
  want.notes = notes; want.target = value || null;
  await save();
  emit('market');
}

async function stats(id) {
  const s = await state.api.marketStats(id);
  return { lowest: s && s.lowest_price ? s.lowest_price.value : null, forSale: s ? s.num_for_sale || 0 : 0, blocked: !!(s && s.blocked_from_sale) };
}

// Pressings to check for a title: same master, same format, oldest first.
async function versionsFor(master, format, fallbackId) {
  if (!master) return [{ id: fallbackId }];
  const r = await state.api.masterVersions(master, 1, VERSIONS_PER_TITLE, { format: format || 'Vinyl', sort: 'released', sort_order: 'asc' }, false);
  const v = (r && r.versions) || [];
  if (fallbackId && !v.some((x) => x.id === fallbackId)) v.push({ id: fallbackId });
  return v;
}

function compare(prev, versions) {
  const flags = [];
  const before = new Map(((prev && prev.versions) || []).map((v) => [v.id, v]));
  for (const v of versions) {
    const p = before.get(v.id);
    if (!p || v.forSale === 0) continue;
    if (p.forSale === 0 && v.forSale > 0) flags.push({ type: 'new', id: v.id, text: 'Newly for sale' });
    else if (p.lowest != null && v.lowest != null && v.lowest < p.lowest * 0.95) flags.push({ type: 'drop', id: v.id, text: `Price dropped from ${p.lowest.toFixed(2)}` });
  }
  return flags;
}

async function checkWant(w) {
  const key = 'w:' + w.id;
  const prev = market.checks.get(key);
  const list = await versionsFor(w.master, w.format, w.id);
  const versions = [];
  for (const v of list) {
    if (!market.running) return;
    try {
      const s = await stats(v.id);
      versions.push({ id: v.id, title: v.title || w.title, country: v.country || '', released: v.released || '', label: v.label || '', catno: v.catno || '', format: v.format || '', exact: v.id === w.id, ...s });
    } catch { /* skip one version */ }
  }
  const flags = prev ? compare(prev, versions) : [];
  const forSale = versions.filter((v) => v.forSale > 0 && v.lowest != null).sort((a, b) => a.lowest - b.lowest);
  const best = forSale[0] || null;
  if (best && w.target && best.lowest <= w.target) flags.unshift({ type: 'target', id: best.id, text: `Under your $${w.target} target` });
  // Value check on the cheapest copy: compare with Discogs' suggested VG+ price.
  if (best) {
    try {
      const ps = await getPrices(best.id, false);
      const ref = ps && ps[DEFAULT_COND] && ps[DEFAULT_COND].value;
      if (ref) { best.suggested = ref; if (best.lowest <= ref * 0.8) flags.push({ type: 'deal', id: best.id, text: `Cheapest is ${Math.round((1 - best.lowest / ref) * 100)}% under the VG+ suggested price` }); }
    } catch { /* no suggestions available */ }
  }
  market.checks.set(key, { at: Date.now(), versions, flags, best, firstCheck: !prev });
}

// Upgrade candidates: reissues or worn copies of records you care about.
const WORN = /^(Very Good \(VG\)|Good Plus|Good \(G\)|Fair|Poor)/;
export function upgradeCandidates() {
  const mc = fieldByName('Media Condition');
  return state.items.filter((i) => i.master).map((i) => {
    const reissue = i.formats.some((f) => (f.descriptions || []).some((d) => /reissue|repress|remaster|unofficial/i.test(d)));
    const cond = noteValue(i, mc);
    const worn = WORN.test(cond || '');
    const care = i.rating * 2 + playsOf(i).length;
    return { i, reissue, worn, cond, care };
  }).filter((x) => x.reissue || x.worn).sort((a, b) => b.care - a.care);
}

export async function checkUpgrade(item, priority = false) {
  const key = 'u:' + item.instance;
  const prev = market.checks.get(key);
  let masterYear = 0;
  try { masterYear = (await state.api.master(item.master)).year || 0; } catch { /* unknown */ }
  const list = await versionsFor(item.master, (item.formats[0] && item.formats[0].name) || 'Vinyl', 0);
  const originals = list.filter((v) => masterYear && String(v.released || '').slice(0, 4) === String(masterYear) && v.id !== item.id);
  const versions = [];
  for (const v of originals.slice(0, 8)) {
    if (!priority && !market.running) return;
    try { versions.push({ id: v.id, title: v.title || item.title, country: v.country || '', released: v.released || '', label: v.label || '', catno: v.catno || '', format: v.format || '', original: true, ...(await stats(v.id)) }); } catch { /* skip */ }
  }
  const flags = prev ? compare(prev, versions) : [];
  const forSale = versions.filter((v) => v.forSale > 0 && v.lowest != null).sort((a, b) => a.lowest - b.lowest);
  market.checks.set(key, { at: Date.now(), versions, flags, best: forSale[0] || null, masterYear });
  if (priority) { await save(); emit('market'); }
  return market.checks.get(key);
}

// Background job: refresh the wantlist daily, check the stalest titles first, a slice per session.
export async function marketAll({ budget = 40 } = {}) {
  await loadMarket();
  if (market.running || state.guest) return;
  market.running = true; market.error = '';
  emit('market');
  try {
    if (Date.now() - market.wantsAt > DAY) await syncWants();
    const age = (key) => (market.checks.get(key) || { at: 0 }).at;
    const jobs = [
      ...market.wants.map((w) => ({ key: 'w:' + w.id, run: () => checkWant(w) })),
      ...upgradeCandidates().slice(0, 25).map((x) => ({ key: 'u:' + x.i.instance, run: () => checkUpgrade(x.i) })),
    ].filter((j) => Date.now() - age(j.key) > DAY).sort((a, b) => age(a.key) - age(b.key)).slice(0, budget);
    market.total = jobs.length; market.done = 0;
    for (const j of jobs) {
      if (!market.running) break;
      try { await j.run(); } catch (e) { if (e.status === 401 || e.status === 0) { market.error = e.message; break; } }
      market.done++;
      await save();
      emit('market');
    }
  } catch (e) { market.error = e.message; }
  market.running = false;
  emit('market');
}
export function stopMarket() { market.running = false; }

export function wantFindings() {
  return market.wants.map((w) => ({ w, c: market.checks.get('w:' + w.id) })).filter((x) => x.c);
}
export function upgradeFindings() {
  return upgradeCandidates().map((x) => ({ ...x, c: market.checks.get('u:' + x.i.instance) })).filter((x) => x.c && x.c.best);
}
