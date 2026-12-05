/* Online helpers: synced lyrics (LRCLIB), album art fallback (iTunes Search),
   internet radio (radio-browser.info). All are free, keyless, CORS-enabled APIs. */
(function () {
  'use strict';
  const L = window.TempoLibrary, DB = window.TempoDB;

  async function getJSON(url, timeoutMs) {
    const ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const t = ctl ? setTimeout(() => ctl.abort(), timeoutMs || 12000) : 0;
    try {
      const r = await fetch(url, ctl ? { signal: ctl.signal } : undefined);
      if (r.status === 404) return null;
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return await r.json();
    } finally { clearTimeout(t); }
  }

  /* ================= Lyrics ================= */
  function parseLRC(text) {
    const out = [];
    let offset = 0;
    const om = String(text).match(/\[offset:\s*([+-]?\d+)\]/i);
    if (om) offset = parseInt(om[1], 10) / 1000;
    String(text).split(/\r?\n/).forEach(line => {
      const stamps = [];
      let rest = line, m;
      const re = /^\s*\[(\d{1,3}):(\d{1,2}(?:[.:]\d{1,3})?)\]/;
      while ((m = rest.match(re))) {
        stamps.push(parseInt(m[1], 10) * 60 + parseFloat(m[2].replace(':', '.')));
        rest = rest.slice(m[0].length);
      }
      rest = rest.replace(/<\d{1,2}:\d{2}(?:\.\d+)?>/g, '').trim();
      stamps.forEach(t => out.push({ t: Math.max(0, t - offset), text: rest }));
    });
    return out.sort((a, b) => a.t - b.t);
  }

  const Lyrics = {
    parseLRC,
    async get(song, force) {
      if (!song) return null;
      if (!force) {
        const c = await DB.get('lyrics', song.id);
        if (c) return c;
      }
      let rec = null;
      try {
        const q = new URLSearchParams({ artist_name: song.artist || '', track_name: song.title || '' });
        if (song.album) q.set('album_name', song.album);
        if (song.duration) q.set('duration', String(Math.round(song.duration)));
        let r = await getJSON('https://lrclib.net/api/get?' + q.toString());
        if (!r || (!r.syncedLyrics && !r.plainLyrics)) {
          const sq = new URLSearchParams({ track_name: song.title || '', artist_name: song.artist || '' });
          const list = await getJSON('https://lrclib.net/api/search?' + sq.toString());
          if (Array.isArray(list) && list.length) {
            const d = song.duration || 0;
            list.sort((a, b) => (!!b.syncedLyrics - !!a.syncedLyrics) || (Math.abs((a.duration || 0) - d) - Math.abs((b.duration || 0) - d)));
            r = list[0];
          }
        }
        if (r && (r.syncedLyrics || r.plainLyrics)) {
          rec = { id: song.id, synced: r.syncedLyrics || '', plain: r.plainLyrics || '', src: 'LRCLIB', at: Date.now(), instrumental: !!r.instrumental };
        } else if (r && r.instrumental) {
          rec = { id: song.id, synced: '', plain: '', src: 'LRCLIB', at: Date.now(), instrumental: true };
        }
      } catch (e) {
        if (song.embeddedLyrics) return { id: song.id, synced: '', plain: song.embeddedLyrics, src: 'file tags', at: Date.now(), offline: true };
        throw e;
      }
      if (!rec && song.embeddedLyrics) rec = { id: song.id, synced: '', plain: song.embeddedLyrics, src: 'file tags', at: Date.now() };
      if (!rec) rec = { id: song.id, synced: '', plain: '', src: 'none', at: Date.now(), missing: true };
      await DB.put('lyrics', rec);
      return rec;
    }
  };

  /* ================= Album art fallback ================= */
  const artTried = new Set();
  const Art = {
    async find(song) {
      if (!song || song.coverId) return false;
      const key = L.albumKey(song) + '|' + (song.album ? '' : song.title);
      if (artTried.has(key)) return false;
      artTried.add(key);
      const term = song.album ? `${song.albumArtist || song.artist} ${song.album}` : `${song.artist} ${song.title}`;
      const q = new URLSearchParams({ term: term.replace(/unknown artist/i, '').trim(), entity: song.album ? 'album' : 'song', limit: '5', media: 'music' });
      const r = await getJSON('https://itunes.apple.com/search?' + q.toString());
      const res = r && r.results || [];
      if (!res.length) return false;
      const want = (song.album || song.title || '').toLowerCase();
      const hit = res.find(x => ((x.collectionName || x.trackName || '').toLowerCase()).includes(want.slice(0, 12))) || res[0];
      const url = hit && hit.artworkUrl100 ? hit.artworkUrl100.replace(/\/\d+x\d+bb\./, '/600x600bb.') : '';
      if (!url) return false;
      let rec = { url, src: 'iTunes' };
      try {
        const ir = await fetch(url);
        if (ir.ok) { const b = await ir.blob(); if (b.size > 500) rec = { blob: b, src: 'iTunes' }; }
      } catch (e) { /* keep the url */ }
      await L.setAlbumCover(song, rec);
      return true;
    },
    async fillMissing(onProgress) {
      const todo = [];
      const seen = new Set();
      for (const s of L.list()) {
        if (s.coverId) continue;
        const k = s.album ? L.albumKey(s) : s.id;
        if (seen.has(k)) continue;
        seen.add(k); todo.push(s);
      }
      let found = 0;
      for (let i = 0; i < todo.length; i++) {
        if (onProgress) onProgress(i, todo.length);
        try { if (await Art.find(todo[i])) found++; } catch (e) { }
      }
      return { found, total: todo.length };
    }
  };

  /* ================= Radio ================= */
  const SERVERS = ['de1', 'de2', 'fi1', 'nl1'].map(s => `https://${s}.api.radio-browser.info`);
  let serverIdx = 0;
  async function rb(path) {
    let lastErr;
    for (let k = 0; k < SERVERS.length; k++) {
      const base = SERVERS[(serverIdx + k) % SERVERS.length];
      try {
        const r = await getJSON(base + path, 10000);
        serverIdx = (serverIdx + k) % SERVERS.length;
        return r || [];
      } catch (e) { lastErr = e; }
    }
    throw lastErr || new Error('Radio directory unreachable');
  }

  const rau = new Audio();
  rau.preload = 'none';
  rau.id = 'tempoRadio';
  document.addEventListener('DOMContentLoaded', () => document.body.appendChild(rau));
  const listeners = new Set();
  function slim(s) {
    return { id: s.stationuuid || s.id, name: (s.name || '').trim(), url: s.url_resolved || s.url, logo: s.favicon || s.logo || '', tags: s.tags || '', country: s.country || '', countrycode: s.countrycode || '', state: s.state || '', bitrate: s.bitrate || 0, codec: s.codec || '' };
  }
  const R = {
    audio: rau, station: null, favs: [], waiting: false,
    on(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    emit(t) { listeners.forEach(fn => { try { fn(t, R); } catch (e) { console.error(e); } }); },
    slim,
    async loadFavs() { R.favs = await DB.kvGet('radioFavs', []); },
    isFav: (id) => R.favs.some(f => f.id === id),
    async toggleFav(st) {
      if (R.isFav(st.id)) R.favs = R.favs.filter(f => f.id !== st.id); else R.favs.push(slim(st));
      await DB.kvSet('radioFavs', R.favs); R.emit('favs');
    },
    countries: () => rb('/json/countries?order=name&hidebroken=true'),
    states: (countryName) => rb('/json/states/' + encodeURIComponent(countryName) + '/?order=name&hidebroken=true'),
    async search(opts) {
      const q = new URLSearchParams({ limit: String(opts.limit || 60), hidebroken: 'true', order: 'clickcount', reverse: 'true' });
      if (opts.name) q.set('name', opts.name);
      if (opts.tag) q.set('tag', opts.tag);
      if (opts.countrycode) q.set('countrycode', opts.countrycode);
      if (opts.state) { q.set('state', opts.state); q.set('stateExact', 'true'); }
      if (opts.httpsOnly) q.set('is_https', 'true');
      const list = await rb('/json/stations/search?' + q.toString());
      return (list || []).map(slim).filter(s => s.url && (!opts.httpsOnly || /^https:/i.test(s.url)));
    },
    async play(st) {
      st = slim(st);
      if (window.TempoPlayer) window.TempoPlayer.pause();
      R.station = st; R.waiting = true; R.error = '';
      rau.src = st.url;
      R.emit('station');
      try { await rau.play(); } catch (e) { if (e.name !== 'AbortError') { R.error = 'This station would not play'; R.waiting = false; R.emit('state'); } }
      fetch(SERVERS[serverIdx] + '/json/url/' + encodeURIComponent(st.id)).catch(() => { });
      if ('mediaSession' in navigator) {
        try { navigator.mediaSession.metadata = new MediaMetadata({ title: st.name, artist: 'Live radio', album: st.country || '', artwork: st.logo && /^https:/.test(st.logo) ? [{ src: st.logo, sizes: '256x256' }] : [] }); } catch (e) { }
      }
    },
    toggle() { if (!R.station) return; if (rau.paused) { R.waiting = true; rau.play().catch(() => { }); } else rau.pause(); },
    stop(silent) {
      if (!R.station) return;
      rau.pause(); rau.removeAttribute('src'); try { rau.load(); } catch (e) { }
      R.station = null; R.waiting = false;
      if (!silent || true) R.emit('station');
      if (window.TempoPlayer && window.TempoPlayer.current) window.TempoPlayer.refreshMediaSession();
    },
    active: () => !!R.station
  };
  rau.addEventListener('playing', () => { R.waiting = false; R.emit('state'); });
  rau.addEventListener('pause', () => R.emit('state'));
  rau.addEventListener('waiting', () => { R.waiting = true; R.emit('state'); });
  rau.addEventListener('error', () => { if (R.station) { R.error = 'Station unavailable'; R.waiting = false; R.emit('state'); } });

  window.TempoLyrics = Lyrics;
  window.TempoArt = Art;
  window.TempoRadio = R;
})();
