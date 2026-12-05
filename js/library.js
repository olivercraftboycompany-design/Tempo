/* In-memory view of the library, backed by TempoDB. Adding files, tags, covers,
   favorites, playlists, smart playlists and listening stats. */
(function () {
  'use strict';
  const DB = window.TempoDB;
  const listeners = new Set();
  const L = {
    songs: new Map(), playlists: new Map(), favorites: new Set(),
    coverUrls: new Map(), ready: false,
    on(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    emit(what) { listeners.forEach(fn => { try { fn(what); } catch (e) { console.error(e); } }); }
  };

  const uid = (p) => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  L.uid = uid;
  const norm = (s) => String(s || '').trim().toLowerCase();
  L.albumKey = (s) => norm(s.albumArtist || s.artist) + '\u0001' + norm(s.album);

  L.load = async function () {
    const [songs, pls, favs] = await Promise.all([DB.all('songs'), DB.all('playlists'), DB.kvGet('favorites', [])]);
    /* phone songs (source 'phone') only exist inside the Android app; elsewhere they stay stored but hidden */
    const phoneOK = !!(window.TempoPhone && window.TempoPhone.supported());
    L.songs = new Map(songs.filter(s => phoneOK || s.source !== 'phone').map(s => [s.id, s]));
    L.playlists = new Map(pls.map(p => [p.id, p]));
    L.favorites = new Set(favs);
    L.coverUrls.forEach(u => { if (u.startsWith('blob:')) URL.revokeObjectURL(u); });
    L.coverUrls.clear();
    L.ready = true;
    L.emit('load');
  };

  L.list = () => Array.from(L.songs.values());
  L.sorted = (arr) => arr.slice().sort((a, b) => (a.title || '').localeCompare(b.title || '', undefined, { sensitivity: 'base' }));

  /* ---------- tags ---------- */
  function readTags(file) {
    return new Promise((resolve) => {
      if (!window.jsmediatags) return resolve({});
      try {
        window.jsmediatags.read(file, {
          onSuccess: (r) => resolve(r.tags || {}),
          onError: () => resolve({})
        });
      } catch (e) { resolve({}); }
    });
  }

  function readDuration(blob) {
    return new Promise((resolve) => {
      const a = document.createElement('audio');
      const url = URL.createObjectURL(blob);
      let done = false;
      const fin = (d) => { if (done) return; done = true; URL.revokeObjectURL(url); a.removeAttribute('src'); resolve(isFinite(d) ? d : 0); };
      a.preload = 'metadata';
      a.onloadedmetadata = () => fin(a.duration);
      a.onerror = () => fin(0);
      setTimeout(() => fin(0), 8000);
      a.src = url;
    });
  }

  function guessFromName(name) {
    const base = name.replace(/\.[^.]+$/, '').replace(/_/g, ' ').trim();
    const m = base.match(/^(?:\d{1,3}[\s.\-]+)?(.+?)\s+-\s+(.+)$/);
    return m ? { artist: m[1].trim(), title: m[2].trim() } : { title: base.replace(/^\d{1,3}[\s.\-]+/, '') };
  }
  L.guessFromName = guessFromName;

  function lyricText(lyr) {
    if (!lyr) return '';
    if (typeof lyr === 'string') return lyr;
    return lyr.lyrics || (lyr.data && lyr.data.lyrics) || '';
  }

  const AUDIO_EXT = /\.(mp3|m4a|aac|flac|ogg|oga|opus|wav|weba|webm|mp4|wma|aiff?)$/i;

  /* files: FileList|File[] ; onProgress(done,total,name) */
  L.addFiles = async function (files, onProgress) {
    const arr = Array.from(files).filter(f => (f.type && f.type.startsWith('audio/')) || AUDIO_EXT.test(f.name) || f.type === 'video/mp4');
    const existing = new Set(L.list().map(s => s.fileName + '|' + s.size));
    const added = [], skipped = [];
    const coverAssigned = new Map();
    for (let i = 0; i < arr.length; i++) {
      const f = arr[i];
      if (onProgress) onProgress(i, arr.length, f.name);
      if (existing.has(f.name + '|' + f.size)) { skipped.push(f.name); continue; }
      const tags = await readTags(f);
      const guess = guessFromName(f.name);
      const id = uid('s_');
      const song = {
        id,
        title: (tags.title || guess.title || f.name).trim(),
        artist: (tags.artist || guess.artist || 'Unknown artist').trim(),
        album: (tags.album || '').trim(),
        albumArtist: (tags.TPE2 && tags.TPE2.data) ? String(tags.TPE2.data).trim() : '',
        year: tags.year ? String(tags.year).slice(0, 4) : '',
        track: tags.track ? parseInt(String(tags.track), 10) || 0 : 0,
        genre: tags.genre ? String(tags.genre) : '',
        duration: await readDuration(f),
        size: f.size, type: f.type || 'audio/mpeg', fileName: f.name,
        addedAt: Date.now() + i, plays: 0, msPlayed: 0, lastPlayed: 0,
        coverId: '', embeddedLyrics: lyricText(tags.lyrics).slice(0, 20000)
      };
      const ak = L.albumKey(song);
      if (tags.picture && tags.picture.data && tags.picture.data.length) {
        const cid = song.album ? 'c_' + hash(ak) : 'c_' + id;
        if (!coverAssigned.has(cid)) {
          const blob = new Blob([new Uint8Array(tags.picture.data)], { type: tags.picture.format || 'image/jpeg' });
          await DB.put('covers', { id: cid, blob, src: 'embedded' });
          coverAssigned.set(cid, true);
          L.coverUrls.delete(cid);
        }
        song.coverId = cid;
      } else if (song.album) {
        const sib = L.list().find(s => s.coverId && L.albumKey(s) === ak);
        if (sib) song.coverId = sib.coverId;
      }
      await DB.put('audio', { id, blob: f });
      await DB.put('songs', song);
      L.songs.set(id, song);
      existing.add(f.name + '|' + f.size);
      added.push(song);
    }
    if (onProgress) onProgress(arr.length, arr.length, '');
    if (added.length) L.emit('songs');
    return { added, skipped, ignored: files.length - arr.length };
  };

  function hash(str) {
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
    return (h >>> 0).toString(36);
  }
  L.hash = hash;

  L.isPhone = (s) => !!(s && s.source === 'phone');
  L.getAudioBlob = async (id) => { const r = await DB.get('audio', id); return r ? r.blob : null; };

  /* ---------- covers ---------- */
  L.coverUrl = async function (song) {
    if (!song) return '';
    if (!song.coverId) return song.source === 'phone' && window.TempoPhone ? window.TempoPhone.artUrl(song) : '';
    const cid = song.coverId;
    if (L.coverUrls.has(cid)) return L.coverUrls.get(cid);
    const r = await DB.get('covers', cid);
    let url = '';
    if (r && r.blob) url = URL.createObjectURL(r.blob);
    else if (r && r.url) url = r.url;
    L.coverUrls.set(cid, url);
    return url;
  };
  L.coverBlob = async (song) => {
    if (!song || !song.coverId) return null;
    const r = await DB.get('covers', song.coverId);
    return r ? r : null;
  };
  L.setAlbumCover = async function (refSong, rec) {
    const ak = L.albumKey(refSong);
    const cid = refSong.album ? 'c_' + hash(ak) : 'c_' + refSong.id;
    await DB.put('covers', Object.assign({ id: cid }, rec));
    L.coverUrls.delete(cid);
    const changed = L.list().filter(s => (s.id === refSong.id || (refSong.album && L.albumKey(s) === ak)) && !s.coverId);
    changed.forEach(s => { s.coverId = cid; });
    if (changed.length) await DB.putMany('songs', changed);
    L.emit('covers');
    return cid;
  };

  /* ---------- update / delete ---------- */
  L.update = async (song) => { L.songs.set(song.id, song); await DB.put('songs', song); };
  L.remove = async function (ids) {
    ids = [].concat(ids);
    await DB.delMany('songs', ids); await DB.delMany('audio', ids); await DB.delMany('lyrics', ids);
    ids.forEach(id => { L.songs.delete(id); L.favorites.delete(id); });
    for (const p of L.playlists.values()) {
      const n = p.songIds.filter(x => !ids.includes(x));
      if (n.length !== p.songIds.length) { p.songIds = n; await DB.put('playlists', p); }
    }
    await DB.kvSet('favorites', Array.from(L.favorites));
    L.emit('songs');
  };

  /* ---------- favorites ---------- */
  L.isFav = (id) => L.favorites.has(id);
  L.toggleFav = async function (id) {
    if (L.favorites.has(id)) L.favorites.delete(id); else L.favorites.add(id);
    await DB.kvSet('favorites', Array.from(L.favorites));
    L.emit('favorites');
    return L.favorites.has(id);
  };

  /* ---------- groups ---------- */
  L.albums = function () {
    const m = new Map();
    for (const s of L.songs.values()) {
      if (!s.album) continue;
      const k = L.albumKey(s);
      if (!m.has(k)) m.set(k, { key: k, name: s.album, artist: s.albumArtist || s.artist, year: s.year, songs: [], cover: null });
      const a = m.get(k);
      a.songs.push(s);
      if (!a.cover && s.coverId) a.cover = s;
      if (!a.year && s.year) a.year = s.year;
    }
    const arr = Array.from(m.values());
    arr.forEach(a => { a.songs.sort((x, y) => (x.track || 999) - (y.track || 999) || x.title.localeCompare(y.title)); if (!a.cover) a.cover = a.songs[0]; });
    return arr.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
  };
  L.artists = function () {
    const m = new Map();
    for (const s of L.songs.values()) {
      const k = norm(s.artist);
      if (!m.has(k)) m.set(k, { key: k, name: s.artist, songs: [], albums: new Set(), cover: null });
      const a = m.get(k);
      a.songs.push(s);
      if (s.album) a.albums.add(s.album);
      if (!a.cover && s.coverId) a.cover = s;
    }
    return Array.from(m.values()).map(a => Object.assign(a, { cover: a.cover || a.songs[0] }))
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
  };

  /* ---------- playlists ---------- */
  L.createPlaylist = async function (name, songIds) {
    const p = { id: uid('p_'), name: name || 'New playlist', songIds: songIds || [], createdAt: Date.now() };
    L.playlists.set(p.id, p); await DB.put('playlists', p); L.emit('playlists'); return p;
  };
  L.savePlaylist = async (p) => { L.playlists.set(p.id, p); await DB.put('playlists', p); L.emit('playlists'); };
  L.deletePlaylist = async (id) => { L.playlists.delete(id); await DB.del('playlists', id); L.emit('playlists'); };
  L.addToPlaylist = async function (pid, ids) {
    const p = L.playlists.get(pid); if (!p) return 0;
    const before = p.songIds.length;
    [].concat(ids).forEach(id => { if (!p.songIds.includes(id)) p.songIds.push(id); });
    await L.savePlaylist(p);
    return p.songIds.length - before;
  };

  const SMART = {
    favorites: { name: 'Favorites', icon: 'favorite', get: () => L.sorted(L.list().filter(s => L.favorites.has(s.id))) },
    most: { name: 'Most played', icon: 'trending', get: () => L.list().filter(s => s.plays > 0).sort((a, b) => b.plays - a.plays || b.lastPlayed - a.lastPlayed).slice(0, 50) },
    recentAdd: { name: 'Recently added', icon: 'addbox', get: () => L.list().sort((a, b) => b.addedAt - a.addedAt).slice(0, 50) },
    recentPlay: { name: 'Recently played', icon: 'history', get: () => L.list().filter(s => s.lastPlayed).sort((a, b) => b.lastPlayed - a.lastPlayed).slice(0, 50) }
  };
  L.SMART = SMART;
  L.playlistSongs = function (id) {
    if (SMART[id]) return SMART[id].get();
    const p = L.playlists.get(id);
    return p ? p.songIds.map(x => L.songs.get(x)).filter(Boolean) : [];
  };

  /* Match "Artist - Title" lines (or "Title by Artist") against the library */
  L.matchLines = function (text) {
    const lines = String(text || '').split(/\r?\n/).map(x => x.trim()).filter(Boolean);
    const songs = L.list();
    const clean = (s) => norm(s).replace(/\(.*?\)|\[.*?\]/g, '').replace(/feat\..*$|ft\..*$/, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
    const found = [], missing = [];
    for (const line of lines) {
      let artist = '', title = line;
      let m = line.match(/^(.+?)\s+[-–—]\s+(.+)$/);
      if (m) { artist = m[1]; title = m[2]; }
      else if ((m = line.match(/^(.+?)\s+by\s+(.+)$/i))) { title = m[1]; artist = m[2]; }
      const ct = clean(title), ca = clean(artist);
      let hit = songs.find(s => clean(s.title) === ct && (!ca || clean(s.artist).includes(ca) || ca.includes(clean(s.artist))));
      if (!hit && ca) hit = songs.find(s => clean(s.title) === ca && clean(s.artist).includes(ct)); /* "Title - Artist" order */
      if (!hit) hit = songs.find(s => ct.length > 3 && clean(s.title).startsWith(ct) && (!ca || clean(s.artist).includes(ca)));
      if (hit) { if (!found.includes(hit)) found.push(hit); } else missing.push(line);
    }
    return { found, missing };
  };

  /* ---------- stats ---------- */
  L.recordListen = async function (songId, ms, counted) {
    const s = L.songs.get(songId);
    if (!s || ms < 1000) return;
    s.msPlayed = (s.msPlayed || 0) + ms;
    if (counted) { s.plays = (s.plays || 0) + 1; s.lastPlayed = Date.now(); }
    await DB.put('songs', s);
    await DB.put('history', { songId, at: Date.now() - ms, ms: Math.round(ms), counted: !!counted, title: s.title, artist: s.artist, album: s.album });
    L.emit('stats');
  };

  L.wrapped = async function (since) {
    const hist = (await DB.all('history')).filter(h => h.at >= since);
    const bySong = new Map(), byArtist = new Map(), byAlbum = new Map(), hours = new Array(24).fill(0);
    let ms = 0, plays = 0;
    for (const h of hist) {
      ms += h.ms; if (h.counted) plays++;
      const s = L.songs.get(h.songId);
      const title = s ? s.title : h.title, artist = s ? s.artist : h.artist, album = s ? s.album : h.album;
      const bs = bySong.get(h.songId) || { id: h.songId, title, artist, plays: 0, ms: 0 };
      bs.plays += h.counted ? 1 : 0; bs.ms += h.ms; bySong.set(h.songId, bs);
      const ak = norm(artist);
      const ba = byArtist.get(ak) || { name: artist, plays: 0, ms: 0 };
      ba.plays += h.counted ? 1 : 0; ba.ms += h.ms; byArtist.set(ak, ba);
      if (album) { const k = norm(album); const b = byAlbum.get(k) || { name: album, artist, ms: 0, songId: h.songId }; b.ms += h.ms; byAlbum.set(k, b); }
      hours[new Date(h.at).getHours()] += h.ms;
    }
    const top = (m) => Array.from(m.values()).sort((a, b) => b.ms - a.ms || b.plays - a.plays);
    return { minutes: Math.round(ms / 60000), plays, unique: bySong.size, songs: top(bySong).slice(0, 5), artists: top(byArtist).slice(0, 5), albums: top(byAlbum).slice(0, 3), hours, sessions: hist.length };
  };

  window.TempoLibrary = L;
})();
