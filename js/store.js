// Storage: small settings and the singer list in localStorage,
// sessions in IndexedDB. Everything stays on the phone.

const PREFIX = 'sls.';

export function load(key, fallback) {
  try {
    const v = localStorage.getItem(PREFIX + key);
    return v === null ? fallback : JSON.parse(v);
  } catch {
    return fallback;
  }
}

export function save(key, value) {
  try { localStorage.setItem(PREFIX + key, JSON.stringify(value)); } catch {}
}

// ---------- singers ----------

export function newSinger(name) {
  return {
    id: Date.now().toString(36),
    name,
    rangeMode: 'auto',          // 'auto' | 'manual'
    manual: { low: 45, high: 64 }, // A2–E4
    test: null,                 // { low, high, at } from the range test
  };
}

export function getSingers() {
  return load('singers', []);
}

export function saveSingers(list) {
  save('singers', list);
}

// ---------- sessions (IndexedDB) ----------

let dbPromise = null;

function db() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open('sls', 1);
      req.onupgradeneeded = () => {
        const store = req.result.createObjectStore('sessions', { keyPath: 'id', autoIncrement: true });
        store.createIndex('singer', 'singer');
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return dbPromise;
}

// session: { singer, startedAt, endedAt, held: [midi, ...] }
export async function addSession(session) {
  const d = await db();
  return new Promise((resolve, reject) => {
    const tx = d.transaction('sessions', 'readwrite');
    tx.objectStore('sessions').add(session);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function sessionsFor(singerId) {
  const d = await db();
  return new Promise((resolve, reject) => {
    const req = d.transaction('sessions').objectStore('sessions').index('singer').getAll(singerId);
    req.onsuccess = () => resolve(req.result.sort((a, b) => a.startedAt - b.startedAt));
    req.onerror = () => reject(req.error);
  });
}
