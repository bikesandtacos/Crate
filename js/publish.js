// Publishes a compact collection summary to the GitHub repo so the Friday scout can read it.
import { state, countBy, valueHistory, monthHistory, saveMonthHistory, fieldByName, noteValue, playsOf, emit } from './core.js';
import * as store from './store.js';
import { people, score, GROUPS } from './insights.js';
import { market, loadMarket, wantFindings, upgradeFindings, watchFindings } from './market.js';
import { origins, loadOrigins, countryName } from './origins.js';

const REPO = 'bikesandtacos/Crate';
const PATH = 'data/crate-summary.json';
const API = `https://api.github.com/repos/${REPO}/contents/${PATH}`;

export async function buildSummary() {
  await loadMarket(); await loadOrigins();
  const items = state.items;
  const monthAgo = Date.now() - 30 * 864e5;
  const plays30 = state.plays.filter((p) => Date.parse(p.at) > monthAgo);
  const artistMap = new Map();
  for (const i of items) for (const a of i.artists) {
    if (!a.id || a.id === 194) continue;
    if (!artistMap.has(a.id)) artistMap.set(a.id, { name: a.name, records: 0, titles: [] });
    const x = artistMap.get(a.id); x.records++; if (x.titles.length < 6) x.titles.push(`${i.title}${i.year ? ` (${i.year})` : ''}`);
  }
  const artists = [...artistMap.entries()].map(([id, a]) => {
    const o = origins.map.get(id);
    return { ...a, plays30: plays30.filter((p) => p.artist.includes(a.name)).length, origin: o && o.found ? [o.begin, countryName(o.country)].filter(Boolean).join(', ') : undefined };
  }).sort((a, b) => b.records - a.records);
  const ppl = people();
  const keyPeople = {};
  for (const g of GROUPS) {
    keyPeople[g[0]] = ppl.filter((p) => p.groups.has(g[0])).sort((a, b) => score(b, g[0]) - score(a, g[0])).slice(0, 20)
      .map((p) => ({ name: p.name, artists: [...p.artists].slice(0, 8), records: p.groups.get(g[0]).size, instruments: [...p.instruments.keys()].slice(0, 3) }));
  }
  const hist = await valueHistory();
  const mc = fieldByName('Media Condition');
  return {
    generated: new Date().toISOString(),
    discogsUser: state.username,
    note: 'Written by the Crate app for the weekly New Music Scout. Plays are logged on the turntable in Crate.',
    collection: {
      records: items.length, artists: artists.length,
      value: state.value || null,
      valueHistory: hist.map((h) => ({ date: new Date(h.at).toISOString().slice(0, 10), min: h.min, median: h.median, max: h.max })),
      genres: countBy(items, (i) => i.genres).slice(0, 10),
      styles: countBy(items, (i) => i.styles).slice(0, 30),
      decades: countBy(items.filter((i) => i.year), (i) => Math.floor(i.year / 10) * 10 + 's'),
    },
    artists: artists.slice(0, 250),
    keyPeople,
    plays: { last30Days: plays30.length, total: state.plays.length, recent: state.plays.slice(0, 40).map((p) => ({ date: p.at.slice(0, 10), artist: p.artist, title: p.title })) },
    topRated: items.filter((i) => i.rating >= 4).slice(0, 40).map((i) => `${i.artist} – ${i.title}`),
    wantlist: wantFindings().map(({ w, c }) => ({
      releaseId: w.id, artist: w.artist, title: w.title, year: w.year, target: w.target,
      checked: new Date(c.at).toISOString().slice(0, 10),
      pressingsChecked: c.versions.length, pressingsForSale: c.versions.filter((v) => v.forSale > 0).length,
      cheapest: c.best ? { releaseId: c.best.id, price: c.best.lowest, suggestedVGplus: c.best.suggested || null, pressing: [String(c.best.released || '').slice(0, 4), c.best.country, c.best.label, c.best.catno].filter(Boolean).join(' · '), url: `https://www.discogs.com/sell/release/${c.best.id}` } : null,
      alerts: c.flags.map((f) => f.text),
    })).concat(watchFindings().map(({ w, c }) => ({
      source: 'Crate watchlist', artist: w.artist, title: w.title, year: w.year, target: w.target, preference: [w.original ? 'original pressing' : '', w.country].filter(Boolean).join(', ') || undefined, notes: w.notes || undefined,
      checked: c ? new Date(c.at).toISOString().slice(0, 10) : null,
      cheapest: c && c.best ? { releaseId: c.best.id, price: c.best.lowest, suggestedVGplus: c.best.suggested || null, pressing: [String(c.best.released || '').slice(0, 4), c.best.country, c.best.label, c.best.catno].filter(Boolean).join(' · '), url: `https://www.discogs.com/sell/release/${c.best.id}` } : null,
      alerts: c ? c.flags.map((f) => f.text) : [],
    }))).concat(market.wants.filter((w) => !market.checks.has('w:' + w.id)).map((w) => ({ releaseId: w.id, artist: w.artist, title: w.title, year: w.year, target: w.target, checked: null }))),
    priceHistory: (await monthHistory()).map((h) => ({ month: h.month, min: h.min, median: h.median, max: h.max, records: h.records, owned: h.owned, per: h.per })),
    upgrades: upgradeFindings().map(({ i, c, reissue, cond }) => ({
      owned: `${i.artist} – ${i.title}`, ownedAs: [reissue ? 'reissue' : '', cond || noteValue(i, mc)].filter(Boolean).join(', '), plays: playsOf(i).length, rating: i.rating,
      original: { year: c.masterYear, price: c.best.lowest, pressing: [c.best.country, c.best.label, c.best.catno].filter(Boolean).join(' · '), url: `https://www.discogs.com/sell/release/${c.best.id}` },
      alerts: c.flags.map((f) => f.text),
    })),
  };
}

const b64 = (str) => btoa(unescape(encodeURIComponent(str)));

export async function publishSummary({ force = false } = {}) {
  const token = store.setting('github');
  if (!token || state.guest || !state.items.length) return { skipped: true };
  const last = Number(store.setting('publishedAt') || 0);
  if (!force && Date.now() - last < 20 * 36e5) return { skipped: true };
  const headers = { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' };
  let sha;
  const cur = await fetch(API, { headers });
  if (cur.status === 200) sha = (await cur.json()).sha;
  else if (cur.status === 401 || cur.status === 403) throw new Error('GitHub rejected the token. It needs Contents: read and write on bikesandtacos/Crate.');
  const summary = await buildSummary();
  const res = await fetch(API, {
    method: 'PUT', headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({ message: `Update collection summary (${summary.generated.slice(0, 10)})`, content: b64(JSON.stringify(summary, null, 1)), ...(sha ? { sha } : {}) }),
  });
  if (!res.ok) { const d = await res.json().catch(() => ({})); throw new Error(d.message || `GitHub ${res.status}`); }
  store.setting('publishedAt', String(Date.now()));
  return { ok: true, at: Date.now() };
}

// On a new device (or after clearing data), pull monthly price history back from the published summary.
export async function restoreHistory() {
  const local = await monthHistory();
  const res = await fetch(`https://raw.githubusercontent.com/${REPO}/main/${PATH}`, { cache: 'no-store' });
  if (!res.ok) return;
  const remote = (await res.json()).priceHistory || [];
  const have = new Set(local.map((h) => h.month));
  const add = remote.filter((h) => h.month && !have.has(h.month)).map((h) => ({ ...h, at: Date.parse(h.month + '-15') }));
  if (!add.length) return;
  const merged = local.concat(add).sort((a, b) => a.month.localeCompare(b.month));
  await saveMonthHistory(merged);
  emit('history');
}
