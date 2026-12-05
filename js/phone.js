/* Music on the phone (Android app only). The native side lists every song on the phone from
   MediaStore; they join the library as songs with source:'phone' and play straight from the phone
   through https://appassets.androidplatform.net/media/<id> (nothing is copied into IndexedDB).
   Their metadata, stats, favorites and playlist places live in the songs store like any song;
   backups keep them as references (no audio), and a rescan re-links them by file name + size.

   Native scan rows: {id, t title, ar artist, al album, aa album artist, alid album id, d duration ms,
   tr track, y year, g genre, da date added (s), dm date modified (s), sz size, mt mime, fn file name, fd folder}.
   In a normal browser TempoNative is missing and supported() is false: nothing here runs. */
(function () {
  'use strict';
  const L = window.TempoLibrary, DB = window.TempoDB;
  const N = () => window.TempoNative;
  const listeners = new Set();
  const norm = (s) => String(s || '').trim().toLowerCase();
  /* MediaStore uses the folder name as the album of untagged files; generic folders aren't albums */
  const GENERIC = /^(music|download|downloads|audio|audios|media|recordings?|sounds?|documents?|bluetooth|whatsapp audio|telegram audio|telegram|songs|mp3|0|sdcard|storage|emulated|podcasts|audiobooks|ringtones)$/i;

  const Ph = {
    scanning: false, lastScan: 0, lastResult: null, base: '',
    on(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    emit(t, x) { listeners.forEach(fn => { try { fn(t, x); } catch (e) { console.error(e); } }); }
  };

  /* the bridge has the phone-music methods and answers with real strings (old/mock bridges don't) */
  Ph.supported = function () {
    const n = N();
    if (!n) return false;
    try { return typeof n.musicPermission === 'function' && typeof n.musicPermission() === 'string'; } catch (e) { return false; }
  };
  Ph.permission = function () {
    if (!Ph.supported()) return 'unsupported';
    try { const p = N().musicPermission(); return ['granted', 'prompt', 'denied', 'blocked'].includes(p) ? p : 'prompt'; } catch (e) { return 'unsupported'; }
  };
  Ph.mediaBase = function () {
    if (Ph.base) return Ph.base;
    let b = '';
    try { b = N().mediaBase(); } catch (e) { }
    Ph.base = typeof b === 'string' && b ? b : location.origin + '/media/';
    return Ph.base;
  };
  Ph.urlFor = (s) => (s && s.source === 'phone' && s.mediaId !== undefined ? Ph.mediaBase() + encodeURIComponent(s.mediaId) : '');

  /* ---------- permission ---------- */
  let permWait = null;
  Ph.request = function () {
    if (!Ph.supported()) return Promise.resolve('unsupported');
    return new Promise((resolve) => {
      permWait = resolve;
      try { N().requestMusicPermission(); } catch (e) { permWait = null; resolve(Ph.permission()); }
    });
  };
  Ph._perm = function (state) {
    const w = permWait; permWait = null;
    Ph.emit('perm', state);
    if (w) w(state);
  };
  Ph.openSettings = () => { try { N().openAppSettings(); } catch (e) { } };

  /* ---------- album art ---------- */
  const artCache = new Map();
  const artKey = (s) => s.album ? 'pha_' + L.albumKey(s) : 'phs_' + s.id;
  Ph.artUrl = function (s) {
    if (!s || s.source !== 'phone') return Promise.resolve('');
    const k = artKey(s);
    if (artCache.has(k)) return artCache.get(k);
    const url = Ph.mediaBase() + 'art/' + encodeURIComponent(s.mediaId) + '?v=' + encodeURIComponent(s.modifiedAt || 0);
    const p = new Promise((resolve) => {
      const img = new Image();
      img.onload = () => resolve(img.naturalWidth > 1 ? url : '');
      img.onerror = () => resolve('');
      img.src = url;
    });
    artCache.set(k, p);
    return p;
  };

  /* ---------- scan + reconcile ---------- */
  let scanWait = null, scanP = null;
  function nativeScan() {
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => { scanWait = null; reject(new Error('The phone took too long to list its music')); }, 120000);
      scanWait = (ok, x) => { clearTimeout(t); scanWait = null; ok ? resolve(x) : reject(new Error(x === 'permission' ? 'permission' : 'Couldn’t read the music on this phone')); };
      try { N().scanMusic(); } catch (e) { clearTimeout(t); scanWait = null; reject(e); }
    });
  }
  Ph._scanDone = function (ok, x) { if (scanWait) scanWait(ok, x); };

  const fp = (fileName, size) => norm(fileName) + '|' + (+size || 0);
  const firstArtist = (a) => norm(String(a || '').split(/\s*(?:[;\/,&]|feat\.|ft\.)\s*/i)[0]);
  const tkey = (title, artist) => (norm(title) + '|' + firstArtist(artist)).replace(/[^\p{L}\p{N}|]+/gu, '');
  const near = (a, b) => !a || !b || Math.abs(a - b) < 3.5;

  function fields(r) {
    const g = L.guessFromName(r.fn || '');
    let album = String(r.al || '').trim();
    if (album && (GENERIC.test(album) || (r.fd && norm(album) === norm(r.fd) && GENERIC.test(r.fd)))) album = '';
    const t = String(r.t || '').trim();
    /* untagged files: MediaStore's title is the file name, so split "Artist - Title" */
    const titleFromName = !t || norm(t) === norm(String(r.fn || '').replace(/\.[^.]+$/, ''));
    return {
      title: (titleFromName ? g.title : t) || t || r.fn || 'Unknown song',
      artist: String(r.ar || '').trim() || g.artist || 'Unknown artist',
      album,
      albumArtist: String(r.aa || '').trim(),
      year: r.y ? String(r.y).slice(0, 4) : '',
      track: (+r.tr || 0) % 1000, /* MediaStore: disc*1000 + track (native already strips it) */
      genre: String(r.g || '').trim()
    };
  }
  const TAG_KEYS = ['title', 'artist', 'album', 'albumArtist', 'year', 'track', 'genre'];

  function makeSong(r, id) {
    const f = fields(r);
    return Object.assign({
      id, source: 'phone', mediaId: r.id, albumId: r.alid || 0,
      duration: (+r.d || 0) / 1000, size: +r.sz || 0, type: r.mt || 'audio/mpeg', fileName: r.fn || '',
      addedAt: r.da ? r.da * 1000 : Date.now(), modifiedAt: +r.dm || 0,
      plays: 0, msPlayed: 0, lastPlayed: 0, coverId: '', embeddedLyrics: '', scan: Object.assign({}, f)
    }, f);
  }
  /* refresh a known song from a new scan row, keeping what the user edited (a field differing from the last scan) */
  function applyRow(s, r) {
    const f = fields(r), prev = s.scan || {};
    let changed = false;
    for (const k of TAG_KEYS) {
      if (s[k] === prev[k] && s[k] !== f[k]) { s[k] = f[k]; changed = true; }
    }
    const extra = { mediaId: r.id, albumId: r.alid || 0, size: +r.sz || 0, type: r.mt || s.type, fileName: r.fn || s.fileName, modifiedAt: +r.dm || 0 };
    if ((+r.d || 0) > 0 && Math.abs(s.duration - r.d / 1000) > 1) extra.duration = r.d / 1000;
    for (const [k, v] of Object.entries(extra)) if (s[k] !== v) { s[k] = v; changed = true; }
    if (JSON.stringify(prev) !== JSON.stringify(f)) { s.scan = f; changed = true; }
    return changed;
  }

  /* move stats, favorite and playlist places from a phone song to the imported copy that replaces it */
  async function mergeInto(from, to) {
    to.plays = (to.plays || 0) + (from.plays || 0);
    to.msPlayed = (to.msPlayed || 0) + (from.msPlayed || 0);
    to.lastPlayed = Math.max(to.lastPlayed || 0, from.lastPlayed || 0);
    await DB.put('songs', to);
    if (L.favorites.has(from.id)) { L.favorites.delete(from.id); L.favorites.add(to.id); await DB.kvSet('favorites', Array.from(L.favorites)); }
    for (const p of L.playlists.values()) {
      if (!p.songIds.includes(from.id)) continue;
      p.songIds = p.songIds.map(x => (x === from.id ? to.id : x)).filter((x, i, a) => a.indexOf(x) === i);
      await DB.put('playlists', p);
    }
    const hist = (await DB.all('history')).filter(h => h.songId === from.id);
    if (hist.length) await DB.putMany('history', hist.map(h => Object.assign(h, { songId: to.id })));
  }

  /* imported songs win over the same song on the phone */
  function importIndex() {
    const imp = L.list().filter(s => s.source !== 'phone');
    const byFp = new Map(), byKey = new Map();
    imp.forEach(s => { byFp.set(fp(s.fileName, s.size), s); const k = tkey(s.title, s.artist); if (!byKey.has(k)) byKey.set(k, []); byKey.get(k).push(s); });
    return (fn, size, title, artist, dur) => byFp.get(fp(fn, size)) || (byKey.get(tkey(title, artist)) || []).find(s => near(s.duration, dur)) || null;
  }

  /* drop phone songs from the library; playlist places and favorites stay, so a song that comes back
     (SD card re-mounted, permission given again) shows up in them again */
  async function dropPhone(list, keepStored) {
    if (!list.length) return;
    const ids = list.map(s => s.id);
    if (window.TempoPlayer) window.TempoPlayer.dropSongs(ids);
    if (!keepStored) await DB.delMany('songs', ids);
    ids.forEach(id => L.songs.delete(id));
  }

  async function reconcile(rows) {
    const hidden = new Set(await DB.kvGet('phoneHidden', []));
    const dupOf = importIndex();
    const phone = L.list().filter(s => s.source === 'phone');
    /* phone songs restored from a backup that this browser hid are in the DB but not in memory */
    const stored = (await DB.all('songs')).filter(s => s.source === 'phone' && !L.songs.has(s.id));
    stored.forEach(s => { L.songs.set(s.id, s); phone.push(s); });
    const byMid = new Map(phone.map(s => [String(s.mediaId), s]));
    const seen = new Set(), put = [], added = [], later = [];
    let skippedDup = 0;
    for (const r of rows) {
      if (!r || r.id === undefined) continue;
      if (hidden.has(fp(r.fn, r.sz))) continue;
      const f = fields(r);
      if (dupOf(r.fn, r.sz, f.title, f.artist, (+r.d || 0) / 1000)) { skippedDup++; continue; }
      const s = byMid.get(String(r.id));
      if (s && !seen.has(s.id)) { seen.add(s.id); if (applyRow(s, r)) put.push(s); }
      else later.push(r);
    }
    /* a song whose MediaStore id changed (re-index, new phone, restored backup): match by file name + size, then tags */
    const left = phone.filter(s => !seen.has(s.id));
    const leftFp = new Map(left.map(s => [fp(s.fileName, s.size), s]));
    for (const r of later) {
      let s = leftFp.get(fp(r.fn, r.sz));
      if (!s) { const f = fields(r); s = left.find(x => !seen.has(x.id) && tkey(x.title, x.artist) === tkey(f.title, f.artist) && near(x.duration, (+r.d || 0) / 1000)); }
      if (s && !seen.has(s.id)) { seen.add(s.id); leftFp.delete(fp(s.fileName, s.size)); applyRow(s, r); put.push(s); continue; }
      let id = 'ph_' + r.id;
      while (L.songs.has(id)) id = 'ph_' + r.id + '_' + Math.random().toString(36).slice(2, 6);
      const ns = makeSong(r, id);
      L.songs.set(id, ns); put.push(ns); added.push(ns); seen.add(id);
    }
    /* songs no longer on the phone, or now duplicated by an import */
    const gone = phone.filter(s => !seen.has(s.id));
    for (const s of gone) { const twin = dupOf(s.fileName, s.size, s.title, s.artist, s.duration); if (twin) await mergeInto(s, twin); }
    if (put.length) await DB.putMany('songs', put);
    await dropPhone(gone);
    return { added: added.length, removed: gone.length, updated: put.length - added.length, duplicates: skippedDup, total: L.list().filter(s => s.source === 'phone').length };
  }

  Ph.scan = function () {
    if (!Ph.supported()) return Promise.resolve(null);
    if (scanP) return scanP;
    Ph.scanning = true; Ph.emit('scan');
    scanP = (async () => {
      try {
        if (Ph.permission() !== 'granted') throw new Error('permission');
        await nativeScan();
        let rows = [];
        try { rows = JSON.parse(N().deviceSongs() || '[]'); } catch (e) { rows = []; }
        if (!Array.isArray(rows)) rows = [];
        const res = await reconcile(rows);
        Ph.lastScan = Date.now(); Ph.lastResult = res;
        await DB.kvSet('phoneScan', { at: Ph.lastScan, total: res.total });
        L.emit('songs');
        return res;
      } finally {
        Ph.scanning = false; scanP = null; Ph.emit('scanned');
      }
    })();
    return scanP;
  };

  /* access taken away: phone songs can't play, so they leave the library for now. Their records
     (stats, favorites, playlist places) stay stored and come back with the next scan once access returns. */
  Ph.forget = async function () {
    const phone = L.list().filter(s => s.source === 'phone');
    if (!phone.length) return;
    await dropPhone(phone, true);
    L.emit('songs');
  };

  /* after importing files: an import replaces the same song on the phone */
  Ph.dedupe = async function () {
    if (!Ph.supported()) return 0;
    const dupOf = importIndex();
    const gone = [];
    for (const s of L.list().filter(x => x.source === 'phone')) {
      const twin = dupOf(s.fileName, s.size, s.title, s.artist, s.duration);
      if (twin) { await mergeInto(s, twin); gone.push(s); }
    }
    await dropPhone(gone);
    if (gone.length) L.emit('songs');
    return gone.length;
  };

  /* "delete" a phone song = hide it from the app; the file stays on the phone */
  Ph.hide = async function (ids) {
    const list = [].concat(ids).map(id => L.songs.get(id)).filter(s => s && s.source === 'phone');
    if (!list.length) return 0;
    const hidden = new Set(await DB.kvGet('phoneHidden', []));
    list.forEach(s => hidden.add(fp(s.fileName, s.size)));
    await DB.kvSet('phoneHidden', Array.from(hidden));
    await L.remove(list.map(s => s.id));
    return list.length;
  };
  Ph.hiddenCount = async () => (await DB.kvGet('phoneHidden', [])).length;
  Ph.unhideAll = async function () { await DB.kvSet('phoneHidden', []); return Ph.scan(); };

  Ph.count = () => { let n = 0; for (const s of L.songs.values()) if (s.source === 'phone') n++; return n; };
  Ph.watch = (on) => { try { if (Ph.supported()) N().watchMusic(!!on); } catch (e) { } };
  Ph.init = async function () { const r = await DB.kvGet('phoneScan', null); if (r) Ph.lastScan = r.at || 0; };

  window.TempoPhone = Ph;
})();
