// Tiny IndexedDB key-value store with a localStorage-free fallback (in-memory).
const DB_NAME = 'crate-discogs';
const STORE = 'kv';
let dbPromise = null;
const memory = new Map();

function open() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(STORE);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return dbPromise;
}

function tx(db, mode, fn) {
  return new Promise((resolve, reject) => {
    const t = db.transaction(STORE, mode);
    const s = t.objectStore(STORE);
    const req = fn(s);
    t.oncomplete = () => resolve(req && req.result);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  });
}

export async function get(key) {
  const db = await open();
  if (!db) return memory.get(key);
  try { return await tx(db, 'readonly', (s) => s.get(key)); } catch { return undefined; }
}

export async function set(key, value) {
  const db = await open();
  if (!db) { memory.set(key, value); return; }
  try { await tx(db, 'readwrite', (s) => s.put(value, key)); } catch { memory.set(key, value); }
}

export async function del(key) {
  const db = await open();
  if (!db) { memory.delete(key); return; }
  try { await tx(db, 'readwrite', (s) => s.delete(key)); } catch { /* ignore */ }
}

// Returns a Map of key -> value for every key starting with prefix.
export async function getPrefix(prefix) {
  const out = new Map();
  const db = await open();
  if (!db) {
    for (const [k, v] of memory) if (String(k).startsWith(prefix)) out.set(k, v);
    return out;
  }
  await new Promise((resolve) => {
    try {
      const t = db.transaction(STORE, 'readonly');
      const range = IDBKeyRange.bound(prefix, prefix + '￿');
      const req = t.objectStore(STORE).openCursor(range);
      req.onsuccess = () => {
        const c = req.result;
        if (c) { out.set(c.key, c.value); c.continue(); } else resolve();
      };
      req.onerror = () => resolve();
    } catch { resolve(); }
  });
  return out;
}

export async function clearAll() {
  memory.clear();
  const db = await open();
  if (!db) return;
  try { await tx(db, 'readwrite', (s) => s.clear()); } catch { /* ignore */ }
}

// Settings live in localStorage (small, synchronous).
export function setting(key, value) {
  try {
    if (value === undefined) return localStorage.getItem('crate.' + key);
    if (value === null) localStorage.removeItem('crate.' + key);
    else localStorage.setItem('crate.' + key, value);
  } catch { /* storage unavailable */ }
  return value;
}
