/*
 * Where My recipes and Favourites are kept. Browsers give a site only about 5 MB of
 * localStorage, which a few hundred saved recipes fill, so these two lists live in IndexedDB,
 * which allows hundreds of megabytes. Everything else (your ingredients, basics, choices) is
 * small and stays in localStorage.
 *
 * The lists are read into memory once, when the page opens (PantryStore.ready), so the rest of
 * the app reads and writes them straight away, like localStorage (getItem / setItem with the
 * same keys); each write is then saved to IndexedDB in the background. Lists already kept in
 * localStorage are moved across the first time, and removed from localStorage once saved.
 * Where IndexedDB isn't available, localStorage is used as before.
 */
(function (root) {
  'use strict';

  const BIG = ['pantrychef:myrecipes', 'pantrychef:favourites'];
  const DB = 'pantrychef';
  const TABLE = 'kv';
  const memory = new Map();
  let db = null;
  let lastError = '';

  function open() {
    return new Promise((resolve, reject) => {
      if (!root.indexedDB) { reject(new Error('no IndexedDB')); return; }
      const req = root.indexedDB.open(DB, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(TABLE);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error || new Error('IndexedDB would not open'));
      req.onblocked = () => reject(new Error('IndexedDB is blocked'));
    });
  }

  function request(mode, fn) {
    return new Promise((resolve, reject) => {
      const tx = db.transaction(TABLE, mode);
      const req = fn(tx.objectStore(TABLE));
      tx.oncomplete = () => resolve(req && req.result);
      tx.onerror = () => reject(tx.error || new Error('IndexedDB write failed'));
      tx.onabort = () => reject(tx.error || new Error('IndexedDB write was stopped'));
    });
  }

  function local(key) {
    try { return root.localStorage.getItem(key); } catch (_) { return null; }
  }

  const ready = (async () => {
    try {
      db = await open();
      for (const key of BIG) {
        let value = await request('readonly', (s) => s.get(key));
        const old = local(key);
        if (value == null && old != null) {               // first time: move it across
          await request('readwrite', (s) => s.put(old, key));
          value = old;
        }
        if (old != null) { try { root.localStorage.removeItem(key); } catch (_) { /* ignore */ } }
        if (value != null) memory.set(key, String(value));
      }
    } catch (e) {
      db = null;                                           // fall back to localStorage
      lastError = (e && e.message) || String(e);
    }
  })();

  // Saving in the background, one write at a time, so a later write always wins.
  let queue = Promise.resolve();
  function persist(key, value) {
    queue = queue.then(() => request('readwrite', (s) => s.put(value, key)))
      .catch((e) => { lastError = (e && e.message) || String(e); });
    return queue;
  }

  // The same calls as localStorage, for the big lists.
  const storage = {
    getItem(key) {
      if (db && BIG.includes(key)) return memory.has(key) ? memory.get(key) : null;
      return local(key);
    },
    setItem(key, value) {
      if (db && BIG.includes(key)) { memory.set(key, String(value)); persist(key, String(value)); return; }
      root.localStorage.setItem(key, value);   // throws when localStorage is full, as before
    },
    removeItem(key) {
      if (db && BIG.includes(key)) { memory.delete(key); persist(key, null); return; }
      try { root.localStorage.removeItem(key); } catch (_) { /* ignore */ }
    },
  };

  // Roughly how much is kept, for the backup panel: { big, small } in characters.
  function usage() {
    let small = 0;
    try {
      for (let i = 0; i < root.localStorage.length; i++) {
        const k = root.localStorage.key(i);
        small += k.length + (root.localStorage.getItem(k) || '').length;
      }
    } catch (_) { /* ignore */ }
    let big = 0;
    for (const v of memory.values()) big += v.length;
    return { big, small, database: !!db, error: lastError };
  }

  root.PantryStore = { ready, storage, usage, saved: () => queue };
})(typeof self !== 'undefined' ? self : this);
