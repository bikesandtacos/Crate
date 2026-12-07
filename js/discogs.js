// Discogs API client: rate-limited queue (60 req/min authenticated), token auth.
const BASE = 'https://api.discogs.com';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export class DiscogsError extends Error {
  constructor(message, status) { super(message); this.status = status; }
}

export class Discogs {
  constructor(token) {
    this.token = token;
    this.queue = [];
    this.busy = false;
    this.nextAt = 0;
    this.gap = globalThis.CRATE_GAP || 1050; // ~57 requests/minute, under the 60/min limit
    this.username = null;
    this.currency = 'USD';
  }

  // priority=true jumps ahead of background work (e.g. credit enrichment).
  request(path, { method = 'GET', body, params = {}, priority = false } = {}) {
    return new Promise((resolve, reject) => {
      const job = { path, method, body, params, resolve, reject, tries: 0 };
      if (priority) this.queue.unshift(job); else this.queue.push(job);
      this.pump();
    });
  }

  async pump() {
    if (this.busy) return;
    this.busy = true;
    while (this.queue.length) {
      const job = this.queue.shift();
      const wait = this.nextAt - Date.now();
      if (wait > 0) await sleep(wait);
      this.nextAt = Date.now() + this.gap;
      try {
        job.resolve(await this.send(job));
      } catch (err) {
        if (err.status === 429 && job.tries < 3) {
          job.tries++;
          this.queue.unshift(job);
          this.nextAt = Date.now() + 20000 * job.tries;
          continue;
        }
        job.reject(err);
      }
    }
    this.busy = false;
  }

  async send({ path, method, body, params }) {
    const url = new URL(BASE + path);
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, v);
    }
    // Token as a query parameter keeps GETs free of CORS preflight.
    if (this.token) url.searchParams.set('token', this.token);
    const opts = { method, headers: {} };
    if (body !== undefined) {
      opts.headers['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(body);
    }
    let res;
    try {
      res = await fetch(url, opts);
    } catch {
      throw new DiscogsError('Could not reach Discogs (network or browser blocked the request).', 0);
    }
    if (res.status === 204) return null;
    const text = await res.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = null; }
    if (!res.ok) {
      const msg = (data && data.message) || `Discogs returned ${res.status}`;
      throw new DiscogsError(msg, res.status);
    }
    return data;
  }

  u(path = '') { return `/users/${encodeURIComponent(this.username)}${path}`; }

  async identity() {
    const me = await this.request('/oauth/identity', { priority: true });
    this.username = me.username;
    try {
      const profile = await this.request(this.u(), { priority: true });
      if (profile && profile.curr_abbr) this.currency = profile.curr_abbr;
    } catch { /* currency stays USD */ }
    return me;
  }

  folders() { return this.request(this.u('/collection/folders'), { priority: true }); }
  fields() { return this.request(this.u('/collection/fields'), { priority: true }); }
  value() { return this.request(this.u('/collection/value'), { priority: true }); }

  collectionPage(page, sort = 'added', order = 'desc', perPage = 100) {
    return this.request(this.u('/collection/folders/0/releases'), {
      params: { page, per_page: perPage, sort, sort_order: order }, priority: true,
    });
  }

  async allCollection(onProgress) {
    const first = await this.collectionPage(1);
    const pages = first.pagination ? first.pagination.pages : 1;
    const total = first.pagination ? first.pagination.items : first.releases.length;
    let all = first.releases.slice();
    onProgress && onProgress(all.length, total);
    for (let p = 2; p <= pages; p++) {
      const res = await this.collectionPage(p);
      all = all.concat(res.releases);
      onProgress && onProgress(all.length, total);
    }
    return all;
  }

  release(id, priority = false) {
    return this.request(`/releases/${id}`, { params: { curr_abbr: this.currency }, priority });
  }
  master(id) { return this.request(`/masters/${id}`, { priority: true }); }
  masterVersions(id, page = 1, perPage = 100, extra = {}, priority = true) {
    return this.request(`/masters/${id}/versions`, { params: { page, per_page: perPage, ...extra }, priority });
  }
  wantsPage(page) { return this.request(this.u('/wants'), { params: { page, per_page: 100 }, priority: true }); }
  setWant(releaseId, notes) { return this.request(this.u(`/wants/${releaseId}`), { method: 'POST', body: { notes }, priority: true }); }
  marketStats(id, priority = false) { return this.request(`/marketplace/stats/${id}`, { params: { curr_abbr: this.currency }, priority }); }
  priceSuggestions(id, priority = true) { return this.request(`/marketplace/price_suggestions/${id}`, { priority }); }
  search(params) {
    return this.request('/database/search', { params: { per_page: 50, ...params }, priority: true });
  }

  // ---- writes ----
  addToCollection(releaseId, folderId = 1) {
    return this.request(this.u(`/collection/folders/${folderId}/releases/${releaseId}`), { method: 'POST', priority: true });
  }
  instancePath(folderId, releaseId, instanceId) {
    return this.u(`/collection/folders/${folderId}/releases/${releaseId}/instances/${instanceId}`);
  }
  setField(folderId, releaseId, instanceId, fieldId, value) {
    return this.request(this.instancePath(folderId, releaseId, instanceId) + `/fields/${fieldId}`, {
      method: 'POST', body: { value }, params: { value }, priority: true,
    });
  }
  setInstance(folderId, releaseId, instanceId, changes) {
    return this.request(this.instancePath(folderId, releaseId, instanceId), { method: 'POST', body: changes, priority: true });
  }
  removeInstance(folderId, releaseId, instanceId) {
    return this.request(this.instancePath(folderId, releaseId, instanceId), { method: 'DELETE', priority: true });
  }
  addWant(releaseId) {
    return this.request(this.u(`/wants/${releaseId}`), { method: 'PUT', priority: true });
  }
}

// Keep only the parts of a release we use, so thousands fit in the browser cache.
export function trimRelease(r) {
  const person = (a) => ({ id: a.id, name: cleanName(a.name), role: (a.role || '').trim(), tracks: a.tracks || '' });
  return {
    id: r.id,
    title: r.title,
    year: r.year,
    country: r.country || '',
    released: r.released_formatted || r.released || '',
    master_id: r.master_id || 0,
    uri: r.uri || '',
    artists: (r.artists || []).map((a) => ({ id: a.id, name: cleanName(a.name), join: a.join || '' })),
    extraartists: (r.extraartists || []).map(person),
    tracklist: (r.tracklist || []).map((t) => ({
      position: t.position, title: t.title, duration: t.duration, type: t.type_,
      extraartists: (t.extraartists || []).map(person),
    })),
    identifiers: (r.identifiers || []).map((i) => ({ type: i.type, value: i.value, description: i.description || '' })),
    labels: (r.labels || []).map((l) => ({ id: l.id, name: cleanName(l.name), catno: l.catno })),
    companies: (r.companies || []).slice(0, 12).map((c) => ({ name: cleanName(c.name), role: c.entity_type_name })),
    formats: r.formats || [],
    genres: r.genres || [],
    styles: r.styles || [],
    community: r.community ? {
      have: r.community.have, want: r.community.want,
      rating: r.community.rating ? r.community.rating.average : null,
      votes: r.community.rating ? r.community.rating.count : 0,
    } : null,
    lowest_price: r.lowest_price,
    num_for_sale: r.num_for_sale,
    notes: (r.notes || '').slice(0, 1500),
    image: r.images && r.images[0] ? r.images[0].uri : '',
    fetched: Date.now(),
  };
}

export function cleanName(s) {
  return String(s || '').replace(/\s\(\d+\)$/, '').replace(/\*$/, '').trim();
}
