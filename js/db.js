/* IndexedDB storage. Stores:
   songs     song metadata (no blobs, so the library loads fast)
   audio     {id, blob} the audio file of each song
   covers    {id, blob|url} album art, shared by songs of one album
   playlists {id, name, songIds, createdAt}
   kv        {k, v} settings, favorites, radio favorites, eq, session
   history   {id(auto), songId, at, ms} one row per listen
   lyrics    {id: songId, synced, plain, src, at} lyric cache */
(function () {
  'use strict';
  const STORES = {
    songs: { keyPath: 'id' }, audio: { keyPath: 'id' }, covers: { keyPath: 'id' },
    playlists: { keyPath: 'id' }, kv: { keyPath: 'k' },
    history: { keyPath: 'id', autoIncrement: true }, lyrics: { keyPath: 'id' }
  };
  let dbp = null;

  function open() {
    if (dbp) return dbp;
    dbp = new Promise((resolve, reject) => {
      const req = indexedDB.open(window.TEMPO_CONFIG.dbName, 1);
      req.onupgradeneeded = () => {
        const d = req.result;
        for (const [name, opt] of Object.entries(STORES)) {
          if (!d.objectStoreNames.contains(name)) d.createObjectStore(name, opt);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    return dbp;
  }

  async function run(store, mode, fn) {
    const d = await open();
    return new Promise((resolve, reject) => {
      const t = d.transaction(store, mode);
      const s = t.objectStore(store);
      let out;
      const r = fn(s);
      if (r && typeof r === 'object' && 'onsuccess' in r) r.onsuccess = () => { out = r.result; };
      t.oncomplete = () => resolve(out);
      t.onerror = () => reject(t.error);
      t.onabort = () => reject(t.error || new Error('Transaction aborted'));
    });
  }

  const DB = {
    STORES: Object.keys(STORES),
    open,
    get: (store, key) => run(store, 'readonly', s => s.get(key)),
    all: (store) => run(store, 'readonly', s => s.getAll()),
    put: (store, val) => run(store, 'readwrite', s => s.put(val)),
    del: (store, key) => run(store, 'readwrite', s => s.delete(key)),
    clear: (store) => run(store, 'readwrite', s => s.clear()),
    putMany: (store, vals) => run(store, 'readwrite', s => { vals.forEach(v => s.put(v)); }),
    delMany: (store, keys) => run(store, 'readwrite', s => { keys.forEach(k => s.delete(k)); }),
    async kvGet(k, dflt) { const r = await DB.get('kv', k); return r ? r.v : dflt; },
    kvSet: (k, v) => DB.put('kv', { k, v }),
    async wipe() { for (const s of DB.STORES) await DB.clear(s); }
  };
  window.TempoDB = DB;
})();
