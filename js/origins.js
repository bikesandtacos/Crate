// Artist origins from MusicBrainz (free, open; 1 request/second). Discogs has no structured origin data.
import { state, emit } from './core.js';
import * as store from './store.js';

const MB = 'https://musicbrainz.org/ws/2/artist/';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const origins = { map: new Map(), running: false, done: 0, total: 0, error: '', loaded: false };

let regionNames = null;
try { regionNames = new Intl.DisplayNames(['en'], { type: 'region' }); } catch { regionNames = null; }
export const countryName = (code) => { if (!code) return ''; try { return (regionNames && regionNames.of(code)) || code; } catch { return code; } };

export async function loadOrigins() {
  if (origins.loaded) return;
  const m = await store.getPrefix('mb:');
  for (const [k, v] of m) origins.map.set(Number(k.slice(3)), v);
  origins.loaded = true;
}

export function collectionArtists() {
  const m = new Map();
  for (const i of state.items) for (const a of i.artists) {
    if (!a.id || a.id === 194) continue;
    if (!m.has(a.id)) m.set(a.id, { id: a.id, name: a.name, count: 0 });
    m.get(a.id).count++;
  }
  return [...m.values()].sort((a, b) => b.count - a.count);
}

const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/^the\s+/, '').replace(/[^a-z0-9]/g, '');

async function lookup(name) {
  const q = `artist:"${name.replace(/"/g, '')}"`;
  const res = await fetch(`${MB}?query=${encodeURIComponent(q)}&limit=5&fmt=json`, { headers: { Accept: 'application/json' } });
  if (res.status === 503 || res.status === 429) { const e = new Error('busy'); e.retry = true; throw e; }
  if (!res.ok) throw new Error(`MusicBrainz ${res.status}`);
  const data = await res.json();
  const cands = (data.artists || []).filter((a) => norm(a.name) === norm(name) || (a.aliases || []).some((x) => norm(x.name) === norm(name)));
  const best = (cands.length ? cands : (data.artists || []).filter((a) => a.score >= 95))
    .sort((a, b) => b.score - a.score || (b.tags ? b.tags.length : 0) - (a.tags ? a.tags.length : 0))[0];
  if (!best) return { found: false, at: Date.now() };
  const area = best.area || {};
  const begin = best['begin-area'] || {};
  return {
    found: true, at: Date.now(), mbid: best.id, type: best.type || '',
    country: best.country || '', area: area.name || '', areaType: area.type || '',
    begin: begin.name || '', beginType: begin.type || '',
    start: (best['life-span'] && best['life-span'].begin) || '', ended: !!(best['life-span'] && best['life-span'].ended),
    disambiguation: best.disambiguation || '',
    tags: (best.tags || []).sort((a, b) => b.count - a.count).slice(0, 5).map((t) => t.name),
  };
}

export async function originsAll() {
  await loadOrigins();
  if (origins.running) return;
  const todo = collectionArtists().filter((a) => !origins.map.has(a.id));
  origins.running = true; origins.error = ''; origins.total = todo.length; origins.done = 0;
  emit('origins');
  for (const a of todo) {
    if (!origins.running) break;
    let rec = null;
    for (let t = 0; t < 3 && !rec; t++) {
      try { rec = await lookup(a.name); } catch (e) {
        if (e.retry) { await sleep(3000 * (t + 1)); continue; }
        if (origins.done === 0) { origins.error = 'Could not reach MusicBrainz for artist origins. Try again later.'; origins.running = false; emit('origins'); return; }
        rec = { found: false, at: Date.now(), failed: true };
      }
    }
    if (rec && !rec.failed) { origins.map.set(a.id, rec); await store.set('mb:' + a.id, rec); }
    origins.done++;
    if (origins.done % 5 === 0 || origins.done === origins.total) emit('origins');
    await sleep(1100);
  }
  origins.running = false;
  emit('origins');
}
export function stopOrigins() { origins.running = false; }
