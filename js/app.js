/* Tempo UI: views, now playing, sheets, settings, wrapped, radio. */
(function () {
  'use strict';
  const L = window.TempoLibrary, P = window.TempoPlayer, DB = window.TempoDB, I = window.TempoIcons;
  const R = window.TempoRadio, Lyr = window.TempoLyrics, Art = window.TempoArt, B = window.TempoBackup;
  const Ph = window.TempoPhone, Out = window.TempoOutput;
  const cfg = window.TEMPO_CONFIG;
  const $ = (s, r) => (r || document).querySelector(s);
  const $$ = (s, r) => Array.from((r || document).querySelectorAll(s));
  const esc = (s) => String(s === undefined || s === null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const svg = I.svg;
  const isAndroid = !!window.TempoNative;
  function fmt(sec) {
    sec = Math.max(0, Math.floor(sec || 0));
    const h = Math.floor(sec / 3600), m = Math.floor(sec / 60) % 60, s = sec % 60;
    return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(s).padStart(2, '0');
  }
  const hue = (str) => parseInt(L.hash(String(str || '?')), 36) % 360;
  const initial = (s) => (String(s || '?').trim()[0] || '?').toUpperCase();
  const plural = (n, w) => n + ' ' + w + (n === 1 ? '' : 's');
  function ago(t) {
    const m = Math.round((Date.now() - t) / 60000);
    if (m < 1) return 'just now';
    if (m < 60) return m + ' min ago';
    const h = Math.round(m / 60);
    return h < 24 ? h + ' h ago' : new Date(t).toLocaleDateString();
  }

  const view = $('#view');
  /* settings.glass: Liquid glass look (js/glass.js), on by default; saved with the other settings, so it's in backups.
     settings.phoneAutoScan: rescan the phone's music on launch / when it changes (Android app, once access is given) */
  /* settings.reduceTransparency: more solid panels + darker backdrop (defaults to the system's Reduce transparency) */
  const prefersSolid = () => { try { return matchMedia('(prefers-reduced-transparency: reduce)').matches; } catch (e) { return false; } };
  const defaultSettings = () => ({ autoArt: true, autoLyrics: true, httpsOnly: !isAndroid, glass: true, phoneAutoScan: true, reduceTransparency: prefersSolid() });
  const applyGlass = () => {
    const H = document.documentElement, solid = !!S.settings.reduceTransparency;
    if (H.classList.contains('lg-solid') !== solid) H.classList.toggle('lg-solid', solid);
    if (window.TempoGlass) window.TempoGlass.setEnabled(S.settings.glass !== false);
  };
  /* the picture behind the glass: the current cover (or station logo), a scenic default when nothing plays */
  const setScene = (url, key) => { if (window.TempoLens) window.TempoLens.setScene(url || '', key || url || ''); else document.documentElement.style.setProperty('--scene-url', url ? `url("${url}")` : 'none'); };
  const S = {
    tab: 'songs', stack: [], q: '', songFilter: 'all', songSort: 'title', listIds: [], listName: '',
    settings: defaultSettings(),
    radio: { mode: 'top', results: null, country: '', countryName: '', state: '', countries: null, states: null, query: '', loading: false, error: '' },
    lyricsOn: false, from: 'Your library', overlays: [], installEvt: null, renderLimit: 150
  };

  /* ============ helpers: toast, sheets, dialogs ============ */
  let toastT = 0;
  function toast(msg, ms) {
    const t = $('#toast');
    t.textContent = msg; t.classList.add('on');
    clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('on'), ms || 2600);
  }

  function overlay(build, opts) {
    const layer = $('#layer');
    const wrap = document.createElement('div');
    wrap.style.cssText = 'position:absolute;inset:0;pointer-events:none';
    const scrim = document.createElement('div'); scrim.className = 'scrim';
    wrap.appendChild(scrim);
    const box = build();
    wrap.appendChild(box);
    layer.appendChild(wrap);
    I.hydrate(box);
    let closed = false;
    const rec = {
      close(val) {
        if (closed) return; closed = true;
        wrap.remove();
        S.overlays = S.overlays.filter(x => x !== rec);
        if (opts && opts.onClose) opts.onClose(val);
      }, el: box
    };
    scrim.addEventListener('click', () => rec.close());
    S.overlays.push(rec);
    return rec;
  }

  function sheet(title, html, onMount, extraHead) {
    const rec = overlay(() => {
      const el = document.createElement('div'); el.className = 'sheet'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-label', title || 'Menu');
      el.innerHTML = `<div class="grab"></div>${title !== null ? `<div class="sh"><h3>${esc(title)}</h3>${extraHead || ''}<button class="ib sm" data-x aria-label="Close">${svg('close')}</button></div>` : ''}<div class="sb">${html}</div>`;
      return el;
    });
    const x = $('[data-x]', rec.el); if (x) x.addEventListener('click', () => rec.close());
    if (onMount) onMount(rec.el, rec);
    return rec;
  }

  function menuSheet(title, items) {
    /* items: [{icon,label,sub,danger,fn}] or 'sep' */
    const html = '<div class="menu">' + items.map((it, i) => it === 'sep' ? '<div class="sep"></div>' :
      `<button data-i="${i}" class="${it.danger ? 'danger' : ''}">${svg(it.icon || 'next2')}<span>${esc(it.label)}${it.sub ? `<small>${esc(it.sub)}</small>` : ''}</span></button>`).join('') + '</div>';
    return sheet(title, html, (el, rec) => {
      el.addEventListener('click', (e) => {
        const b = e.target.closest('button[data-i]'); if (!b) return;
        const it = items[+b.dataset.i]; rec.close(); if (it && it.fn) it.fn();
      });
    });
  }

  function dialog(title, bodyHtml, buttons) {
    return new Promise((resolve) => {
      const rec = overlay(() => {
        const el = document.createElement('div'); el.className = 'dialog'; el.setAttribute('role', 'dialog');
        el.innerHTML = `<h3>${esc(title)}</h3>${bodyHtml}<div class="btns">${buttons.map((b, i) => `<button class="btn ${b.cls || ''}" data-b="${i}">${esc(b.label)}</button>`).join('')}</div>`;
        return el;
      }, { onClose: (v) => resolve(v === undefined ? null : v) });
      rec.el.addEventListener('click', (e) => {
        const b = e.target.closest('[data-b]'); if (!b) return;
        const def = buttons[+b.dataset.b];
        rec.close(def.value === 'input' ? ($('.field', rec.el) || {}).value : def.value);
      });
      const f = $('.field', rec.el);
      if (f) {
        setTimeout(() => { f.focus(); if (f.select) f.select(); }, 60);
        if (f.tagName === 'INPUT') f.addEventListener('keydown', (e) => { if (e.key === 'Enter') rec.close(f.value); });
      }
    });
  }
  const confirmDlg = (title, text, ok, danger) => dialog(title, `<p>${esc(text)}</p>`, [{ label: 'Cancel', value: false }, { label: ok || 'OK', value: true, cls: danger ? 'pri danger' : 'pri' }]);
  const promptDlg = (title, value, ph) => dialog(title, `<input class="field" value="${esc(value || '')}" placeholder="${esc(ph || '')}">`, [{ label: 'Cancel', value: null }, { label: 'Save', value: 'input', cls: 'pri' }]);

  function progressDlg(title) {
    const rec = overlay(() => {
      const el = document.createElement('div'); el.className = 'dialog';
      el.innerHTML = `<h3>${esc(title)}</h3><p class="pmsg">Starting…</p><div class="prog"><i></i></div>`;
      return el;
    });
    $('.scrim', rec.el.parentNode).style.pointerEvents = 'auto';
    return {
      set(done, total, msg) { $('.prog i', rec.el).style.width = (total ? Math.round(done / total * 100) : 0) + '%'; $('.pmsg', rec.el).textContent = msg || `${done} of ${total}`; },
      close: () => rec.close()
    };
  }

  /* ============ covers ============ */
  function artHTML(s, cls, label) {
    const key = s ? (s.album || s.title) : label;
    return `<div class="art ${cls || ''}" ${s ? `data-cover="${s.id}"` : ''} style="--h:${hue(key)}"><span>${esc(initial(label || (s && (s.album || s.title))))}</span></div>`;
  }
  const artQueue = []; let artBusy = false;
  function queueArt(s) {
    if (!S.settings.autoArt || !navigator.onLine || !s || s.coverId) return;
    if (artQueue.some(x => x.id === s.id || (s.album && x.album && L.albumKey(x) === L.albumKey(s)))) return;
    artQueue.push(s); pumpArt();
  }
  async function pumpArt() {
    if (artBusy) return; artBusy = true;
    while (artQueue.length) {
      const s = artQueue.shift();
      try { await Art.find(s); } catch (e) { }
      await new Promise(r => setTimeout(r, 350));
    }
    artBusy = false;
  }
  async function paintCover(el) {
    const s = L.songs.get(el.dataset.cover);
    if (!s) return;
    const url = await L.coverUrl(s);
    if (url) { el.style.backgroundImage = `url("${url}")`; el.classList.add('has'); }
    else queueArt(s);
  }
  const io = 'IntersectionObserver' in window ? new IntersectionObserver((ents) => {
    ents.forEach(en => { if (en.isIntersecting) { io.unobserve(en.target); paintCover(en.target); } });
  }, { rootMargin: '300px' }) : null;
  function observeCovers(root) {
    $$('[data-cover]', root).forEach(el => { if (el.dataset.watched) return; el.dataset.watched = '1'; if (io) io.observe(el); else paintCover(el); });
  }
  L.on((what) => {
    if (what === 'covers') { $$('[data-cover]').forEach(el => { if (!el.classList.contains('has')) paintCover(el); }); updateNP(); syncMini(); }
  });

  /* ============ song rows ============ */
  function songRow(s, opts) {
    opts = opts || {};
    const cur = P.current && P.current.id === s.id && !R.active();
    const eqb = cur ? '<span class="eqbars"><i></i><i></i><i></i></span>' : '';
    const lead = opts.num ? `<span class="num">${s.track || '–'}</span>` : artHTML(s);
    const fav = L.isFav(s.id) ? svg('heart', 'fav') : '';
    const src = s.source === 'phone' ? svg('phone', 'src') : '';
    return `<div class="row${cur ? ' cur' : ''}${cur && P.au.paused ? ' paused' : ''}" data-song="${s.id}" data-pos="${opts.pos}"${s.source === 'phone' ? ' data-src="phone"' : ''}>${lead}
      <div class="tx"><div class="t1">${eqb}${esc(s.title)}</div><div class="t2">${src}${opts.sub !== undefined ? esc(opts.sub) : esc(s.artist) + (s.album && !opts.noAlbum ? ' · ' + esc(s.album) : '')}</div></div>
      ${fav}<span class="dur">${fmt(s.duration)}</span>
      <button class="ib sm" data-act="songMenu" data-id="${s.id}" aria-label="More options">${svg('more')}</button></div>`;
  }

  function songList(songs, name, opts) {
    S.listIds = songs.map(s => s.id); S.listName = name;
    const lim = S.renderLimit;
    const rows = songs.slice(0, lim).map((s, i) => songRow(s, Object.assign({ pos: i }, opts))).join('');
    const more = songs.length > lim ? `<button class="btn more" data-act="moreRows">Show ${Math.min(500, songs.length - lim)} more</button>` : '';
    return `<div class="list">${rows}</div>${more}`;
  }

  function filterSongs(arr) {
    const q = S.q.trim().toLowerCase();
    if (!q) return arr;
    const parts = q.split(/\s+/);
    return arr.filter(s => {
      const hay = `${s.title} ${s.artist} ${s.album} ${s.genre} ${s.albumArtist}`.toLowerCase();
      return parts.every(p => hay.includes(p));
    });
  }

  /* ============ views ============ */
  function setView(html) {
    view.innerHTML = html;
    I.hydrate(view);
    observeCovers(view);
  }

  function emptyLibrary() {
    return `<div class="empty glass">
      <div class="hero">${svg('note')}</div>
      <h2>Welcome to ${esc(cfg.name)}</h2>${Ph.scanning ? '<p class="note">Looking for music on this phone…</p>' : ''}
      <p>Add songs from this device to start listening. They stay private and work offline. Tags, cover art, lyrics and stats are handled for you.</p>
      <div class="btns"><button class="btn pri" data-act="addSongs">${svg('add')}Add songs</button>
      ${Ph.supported() && Ph.permission() !== 'granted' ? `<button class="btn" data-act="phoneAllow">${svg('phoneMusic')}Use music on this phone</button>` : ''}
      <button class="btn" data-act="restore">${svg('upload')}Restore backup</button>
      <button class="btn" data-act="goRadio">${svg('radio')}Try radio</button></div></div>`;
  }

  function renderSongs() {
    if (!L.songs.size) return setView(emptyLibrary());
    if (S.songFilter === 'phone' && !Ph.count()) S.songFilter = 'all';
    let arr = S.songFilter === 'fav' ? L.list().filter(s => L.isFav(s.id)) : S.songFilter === 'phone' ? L.list().filter(s => s.source === 'phone') : L.list();
    arr = filterSongs(arr);
    const by = {
      title: (a, b) => a.title.localeCompare(b.title, undefined, { sensitivity: 'base' }),
      added: (a, b) => b.addedAt - a.addedAt,
      artist: (a, b) => a.artist.localeCompare(b.artist, undefined, { sensitivity: 'base' }) || a.album.localeCompare(b.album) || (a.track - b.track),
      plays: (a, b) => (b.plays || 0) - (a.plays || 0) || a.title.localeCompare(b.title)
    }[S.songSort];
    arr.sort(by);
    const chip = (k, v, label) => `<button class="chip${S[k] === v ? ' on' : ''}" data-act="set" data-k="${k}" data-v="${v}">${label}</button>`;
    const total = arr.reduce((a, s) => a + (s.duration || 0), 0);
    setView(`<div class="hrow"><h1>${S.q ? 'Results' : 'Songs'}</h1><span class="count">${plural(arr.length, 'song')} · ${fmt(total)}</span></div>
      <div class="chips">${chip('songFilter', 'all', 'All')}${chip('songFilter', 'fav', svg('heart') + 'Favorites')}${Ph.count() ? chip('songFilter', 'phone', svg('phone') + 'On this phone') : ''}<span style="width:8px;flex:none"></span>
      ${chip('songSort', 'title', 'A–Z')}${chip('songSort', 'artist', 'Artist')}${chip('songSort', 'added', 'Recently added')}${chip('songSort', 'plays', 'Most played')}</div>
      ${arr.length ? `<div class="btns" style="margin:0 2px 10px"><button class="btn pri" data-act="playAll">${svg('play')}Play</button><button class="btn" data-act="shuffleAll">${svg('shuffle')}Shuffle</button></div>` : ''}
      ${arr.length ? songList(arr, S.songFilter === 'fav' ? 'Favorites' : S.songFilter === 'phone' ? 'On this phone' : 'Songs') : `<p class="muted" style="padding:20px 6px">${S.songFilter === 'fav' ? 'No favorites yet. Tap the heart on a song you love.' : 'Nothing matches “' + esc(S.q) + '”.'}</p>`}`);
  }

  function renderAlbums() {
    if (!L.songs.size) return setView(emptyLibrary());
    const q = S.q.trim().toLowerCase();
    const albums = L.albums().filter(a => !q || (a.name + ' ' + a.artist).toLowerCase().includes(q));
    setView(`<div class="hrow"><h1>Albums</h1><span class="count">${albums.length}</span></div>
      ${albums.length ? `<div class="grid">${albums.map(a => `<div class="card" data-act="openAlbum" data-key="${esc(a.key)}">${artHTML(a.cover, 'card', a.name)}<div class="t1">${esc(a.name)}</div><div class="t2">${esc(a.artist)}${a.year ? ' · ' + esc(a.year) : ''}</div></div>`).join('')}</div>`
        : '<p class="muted">No albums found. Songs without an album tag show under Songs and Artists.</p>'}`);
  }

  function renderArtists() {
    if (!L.songs.size) return setView(emptyLibrary());
    const q = S.q.trim().toLowerCase();
    const arts = L.artists().filter(a => !q || a.name.toLowerCase().includes(q));
    setView(`<div class="hrow"><h1>Artists</h1><span class="count">${arts.length}</span></div>
      <div class="list">${arts.map(a => `<div class="row" data-act="openArtist" data-key="${esc(a.key)}">${artHTML(a.cover, 'round', a.name)}
        <div class="tx"><div class="t1">${esc(a.name)}</div><div class="t2">${plural(a.songs.length, 'song')}${a.albums.size ? ' · ' + plural(a.albums.size, 'album') : ''}</div></div>${svg('next2')}</div>`).join('')}</div>`);
  }

  function renderPlaylists() {
    const q = S.q.trim().toLowerCase();
    const smart = Object.entries(L.SMART).map(([id, d]) => {
      const n = d.get().length;
      return `<div class="row" data-act="openPlaylist" data-id="${id}"><div class="art" style="--h:${hue(id)}">${svg(d.icon)}</div><div class="tx"><div class="t1">${esc(d.name)}</div><div class="t2">Smart · ${plural(n, 'song')}</div></div>${svg('next2')}</div>`;
    }).join('');
    const mine = Array.from(L.playlists.values()).filter(p => !q || p.name.toLowerCase().includes(q)).sort((a, b) => b.createdAt - a.createdAt);
    setView(`<div class="hrow"><h1>Playlists</h1></div>
      <div class="btns" style="margin:0 2px 12px"><button class="btn pri" data-act="newPlaylist">${svg('add')}New playlist</button><button class="btn" data-act="importList">${svg('paste')}Import list</button></div>
      <div class="list">${smart}</div>
      <div class="hrow"><h1 style="font-size:18px">Your playlists</h1><span class="count">${mine.length}</span></div>
      ${mine.length ? `<div class="list">${mine.map(p => {
        const first = L.songs.get(p.songIds.find(id => L.songs.get(id) && L.songs.get(id).coverId) || p.songIds[0]);
        return `<div class="row" data-act="openPlaylist" data-id="${p.id}">${first ? artHTML(first, '', p.name) : `<div class="art" style="--h:${hue(p.name)}">${svg('queue')}</div>`}<div class="tx"><div class="t1">${esc(p.name)}</div><div class="t2">${plural(p.songIds.filter(id => L.songs.has(id)).length, 'song')}</div></div>${svg('next2')}</div>`;
      }).join('')}</div>` : '<p class="muted small" style="padding:0 4px">Make a playlist, or add songs to one from any song’s ⋮ menu.</p>'}`);
  }

  function detailHead(kind, title, sub, art, extra) {
    return `<div class="backbar"><button class="ib" data-act="back" aria-label="Back">${svg('back')}</button></div>
      <div class="dhead">${art}<div class="meta"><div class="kind">${esc(kind)}</div><h1>${esc(title)}</h1><p>${sub}</p></div></div>
      <div class="btns" style="margin-bottom:12px"><button class="btn pri" data-act="playAll">${svg('play')}Play</button><button class="btn" data-act="shuffleAll">${svg('shuffle')}Shuffle</button>${extra || ''}</div>`;
  }

  function renderAlbum(key) {
    const a = L.albums().find(x => x.key === key);
    if (!a) { S.stack.pop(); return render(); }
    const dur = a.songs.reduce((t, s) => t + (s.duration || 0), 0);
    setView(detailHead('Album', a.name, `${esc(a.artist)}${a.year ? ' · ' + esc(a.year) : ''} · ${plural(a.songs.length, 'song')} · ${fmt(dur)}`, artHTML(a.cover, '', a.name)) +
      songList(a.songs, a.name, { num: true, noAlbum: true, sub: undefined }));
  }

  function renderArtist(key) {
    const a = L.artists().find(x => x.key === key);
    if (!a) { S.stack.pop(); return render(); }
    const albums = L.albums().filter(al => al.songs.some(s => s.artist && s.artist.toLowerCase().trim() === key));
    const songs = L.sorted(a.songs).sort((x, y) => (y.plays || 0) - (x.plays || 0));
    setView(detailHead('Artist', a.name, `${plural(a.songs.length, 'song')}${albums.length ? ' · ' + plural(albums.length, 'album') : ''}`, artHTML(a.cover, 'round', a.name)) +
      (albums.length ? `<div class="grid" style="margin-bottom:16px">${albums.map(al => `<div class="card" data-act="openAlbum" data-key="${esc(al.key)}">${artHTML(al.cover, 'card', al.name)}<div class="t1">${esc(al.name)}</div><div class="t2">${al.year || plural(al.songs.length, 'song')}</div></div>`).join('')}</div>` : '') +
      `<div class="hrow"><h1 style="font-size:18px">Songs</h1></div>` + songList(songs, a.name));
  }

  function renderPlaylist(id) {
    const smart = L.SMART[id];
    const p = smart ? { name: smart.name } : L.playlists.get(id);
    if (!p) { S.stack.pop(); return render(); }
    const songs = L.playlistSongs(id);
    const dur = songs.reduce((t, s) => t + (s.duration || 0), 0);
    const first = songs.find(s => s.coverId) || songs[0];
    const art = smart ? `<div class="art" style="--h:${hue(id)}">${svg(smart.icon)}</div>` : (first ? artHTML(first, '', p.name) : `<div class="art" style="--h:${hue(p.name)}">${svg('queue')}</div>`);
    const extra = smart ? '' : `<button class="ib" data-act="playlistMenu" data-id="${id}" aria-label="Playlist options">${svg('more')}</button>`;
    S.openPlaylist = smart ? null : id;
    setView(detailHead(smart ? 'Smart playlist' : 'Playlist', p.name, `${plural(songs.length, 'song')} · ${fmt(dur)}`, art, extra) +
      (songs.length ? songList(songs, p.name, smart && id === 'most' ? { subFn: true } : {}) : `<p class="muted" style="padding:10px 4px">${smart ? 'Nothing here yet. Keep listening.' : 'Empty playlist. Add songs from any song’s ⋮ menu.'}</p>`));
    if (smart && id === 'most') $$('.row[data-song]', view).forEach(r => { const s = L.songs.get(r.dataset.song); $('.t2', r).textContent = `${s.artist} · ${plural(s.plays, 'play')}`; });
  }

  /* ---------- radio ---------- */
  function stationRow(st) {
    const cur = R.station && R.station.id === st.id;
    const logo = st.logo && /^https:/i.test(st.logo) ? st.logo : '';
    const sub = [st.state, st.country].filter(Boolean).join(', ') + (st.bitrate ? ` · ${st.bitrate} kbps` : '') + (st.tags ? ' · ' + st.tags.split(',').slice(0, 3).join(', ') : '');
    return `<div class="row station${cur ? ' cur' : ''}" data-station="${esc(st.id)}">
      <div class="art${logo ? ' logo has' : ''}" style="--h:${hue(st.name)}${logo ? `;background-image:url('${esc(logo)}')` : ''}"><span>${esc(initial(st.name))}</span></div>
      <div class="tx"><div class="t1">${cur ? '<span class="eqbars"><i></i><i></i><i></i></span>' : ''}${esc(st.name)}</div><div class="t2">${esc(sub)}</div></div>
      <button class="ib sm${R.isFav(st.id) ? ' on' : ''}" data-act="radioFav" data-id="${esc(st.id)}" aria-label="Favorite station">${svg(R.isFav(st.id) ? 'star' : 'starO')}</button></div>`;
  }
  let stationIndex = new Map();
  function renderRadio() {
    const r = S.radio;
    const chip = (v, label) => `<button class="chip${r.mode === v ? ' on' : ''}" data-act="radioMode" data-v="${v}">${label}</button>`;
    let list = [];
    if (r.mode === 'favs') list = R.favs;
    else list = r.results || [];
    stationIndex = new Map(list.map(s => [s.id, s]));
    if (R.station) stationIndex.set(R.station.id, R.station);
    const countries = r.countries ? r.countries.map(c => `<option value="${esc(c.iso_3166_1)}" ${c.iso_3166_1 === r.country ? 'selected' : ''}>${esc(c.name)} (${c.stationcount})</option>`).join('') : '';
    const states = r.states ? r.states.map(s => `<option ${s.name === r.state ? 'selected' : ''}>${esc(s.name)}</option>`).join('') : '';
    let body;
    if (r.loading) body = '<p class="muted" style="padding:16px 6px">Loading stations…</p>';
    else if (r.error) body = `<div class="note">${esc(r.error)} <button class="chip" data-act="radioReload">Retry</button></div>`;
    else if (!list.length) body = `<p class="muted" style="padding:16px 6px">${r.mode === 'favs' ? 'No favorite stations yet. Tap ☆ on a station to keep it here.' : 'No stations found.'}</p>`;
    else body = `<div class="list">${list.map(stationRow).join('')}</div>`;
    setView(`<div class="hrow"><h1>Radio</h1>${R.station ? `<button class="chip" data-act="radioStop">${svg('stop')}Stop</button>` : ''}</div>
      <div class="chips">${chip('top', 'Popular')}${chip('local', svg('globe') + 'By country')}${chip('search', svg('search') + 'Search')}${chip('favs', svg('star') + 'Favorites')}</div>
      ${r.mode === 'search' ? `<form class="rsearch" data-form="radioSearch"><input class="field" id="rq" placeholder="Station name or genre (jazz, news…)" value="${esc(r.query)}" enterkeyhint="search"><button class="btn pri" type="submit">Search</button></form>` : ''}
      ${r.mode === 'local' ? `<div class="rfilters"><select class="field" id="rCountry"><option value="">Choose a country…</option>${countries}</select>
        <select class="field" id="rState" ${r.states && r.states.length ? '' : 'disabled'}><option value="">All states / regions</option>${states}</select></div>` : ''}
      ${S.settings.httpsOnly ? '<div class="note">Showing secure (https) streams only, since browsers block http audio on secure pages. You can change this in Settings.</div>' : ''}
      ${body}<p class="muted small" style="padding:10px 4px">Station directory by radio-browser.info, a free community project.</p>`);
  }
  async function radioLoad() {
    const r = S.radio;
    if (r.mode === 'favs') { r.error = ''; return render(); }
    if (r.mode === 'search' && !r.query) { r.results = []; return render(); }
    if (r.mode === 'local' && !r.countries) {
      r.loading = true; render();
      try { r.countries = (await R.countries()).filter(c => c.stationcount > 0); } catch (e) { r.error = 'Couldn’t reach the radio directory.'; r.loading = false; return render(); }
      r.loading = false;
      if (!r.country) { r.results = []; return render(); }
    }
    if (r.mode === 'local' && !r.country) { r.results = []; return render(); }
    r.loading = true; r.error = ''; render();
    try {
      const opts = { httpsOnly: S.settings.httpsOnly, limit: 80 };
      if (r.mode === 'search') { opts.name = r.query; }
      if (r.mode === 'local') { opts.countrycode = r.country; if (r.state) opts.state = r.state; }
      let res = await R.search(opts);
      if (r.mode === 'search' && res.length < 5) {
        const byTag = await R.search(Object.assign({}, opts, { name: '', tag: r.query.toLowerCase() }));
        const seen = new Set(res.map(x => x.id)); res = res.concat(byTag.filter(x => !seen.has(x.id)));
      }
      r.results = res;
    } catch (e) { r.error = 'Couldn’t reach the radio directory. Check your connection.'; }
    r.loading = false; render();
  }

  /* ---------- render dispatcher ---------- */
  function render() {
    const top = S.stack[S.stack.length - 1];
    $$('#tabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === S.tab));
    document.body.classList.toggle('fab-off', S.tab === 'radio' || !!top || !L.songs.size);
    if (top) {
      if (top.type === 'album') return renderAlbum(top.key);
      if (top.type === 'artist') return renderArtist(top.key);
      if (top.type === 'playlist') return renderPlaylist(top.id);
    }
    ({ songs: renderSongs, albums: renderAlbums, artists: renderArtists, playlists: renderPlaylists, radio: renderRadio }[S.tab] || renderSongs)();
  }
  function go(tab) {
    if (tab === S.tab && !S.stack.length) { view.scrollTop = 0; return; }
    S.tab = tab; S.stack = []; S.renderLimit = 150;
    render(); view.scrollTop = 0;
    if (tab === 'radio' && S.radio.results === null) radioLoad();
  }
  function push(entry) { S.stack.push(Object.assign({ scroll: view.scrollTop }, entry)); S.renderLimit = 150; render(); view.scrollTop = 0; }
  function pop() { const e = S.stack.pop(); render(); if (e) view.scrollTop = e.scroll || 0; }

  /* ============ actions ============ */
  async function addSongs(files) {
    if (!files || !files.length) return;
    const pd = progressDlg('Adding songs');
    let res;
    try {
      res = await L.addFiles(files, (d, t, name) => pd.set(d, t, name ? `Reading ${d + 1} of ${t}: ${name}` : 'Done'));
    } catch (e) { pd.close(); toast('Couldn’t add songs: ' + (e.message || e)); return; }
    pd.close();
    if (res.added.length && Ph.supported()) { try { await Ph.dedupe(); } catch (e) { } }
    const parts = [];
    if (res.added.length) parts.push(`Added ${plural(res.added.length, 'song')}`);
    if (res.skipped.length) parts.push(`${res.skipped.length} already in library`);
    if (res.ignored) parts.push(`${res.ignored} not audio`);
    toast(parts.join(' · ') || 'No songs added');
    render();
    res.added.forEach(s => { if (!s.coverId) queueArt(s); });
  }

  function songMenu(id) {
    const s = L.songs.get(id); if (!s) return;
    const inPl = S.stack.length && S.stack[S.stack.length - 1].type === 'playlist' && L.playlists.has(S.stack[S.stack.length - 1].id) ? S.stack[S.stack.length - 1].id : null;
    const items = [
      { icon: 'next', label: 'Play next', fn: () => { P.playNext(id); toast('Plays next'); } },
      { icon: 'queue', label: 'Add to queue', fn: () => { P.enqueue(id); toast('Added to queue'); } },
      { icon: 'plAdd', label: 'Add to playlist…', fn: () => pickPlaylist([id]) },
      { icon: L.isFav(id) ? 'heart' : 'heartO', label: L.isFav(id) ? 'Remove from favorites' : 'Add to favorites', fn: () => toggleFav(id) },
      'sep'
    ];
    if (s.album) items.push({ icon: 'album', label: 'Go to album', sub: s.album, fn: () => { closeNP(); push({ type: 'album', key: L.albumKey(s) }); } });
    items.push({ icon: 'person', label: 'Go to artist', sub: s.artist, fn: () => { closeNP(); push({ type: 'artist', key: s.artist.toLowerCase().trim() }); } });
    if (!s.coverId) items.push({ icon: 'image', label: 'Find album art online', fn: async () => { toast('Looking for art…'); try { toast(await Art.find(Object.assign({}, s)) ? 'Album art added' : 'No art found'); } catch (e) { toast('Couldn’t reach iTunes'); } } });
    items.push({ icon: 'edit', label: 'Edit info', fn: () => editSong(id) });
    items.push({ icon: 'info', label: 'Details', fn: () => songInfo(id) });
    if (inPl) items.push({ icon: 'close', label: 'Remove from this playlist', fn: async () => { const p = L.playlists.get(inPl); p.songIds = p.songIds.filter(x => x !== id); await L.savePlaylist(p); render(); } });
    if (inPl) {
      const p = L.playlists.get(inPl), i = p.songIds.indexOf(id);
      if (i > 0) items.push({ icon: 'up', label: 'Move up', fn: async () => { p.songIds.splice(i, 1); p.songIds.splice(i - 1, 0, id); await L.savePlaylist(p); render(); } });
      if (i < p.songIds.length - 1) items.push({ icon: 'dn', label: 'Move down', fn: async () => { p.songIds.splice(i, 1); p.songIds.splice(i + 1, 0, id); await L.savePlaylist(p); render(); } });
    }
    if (s.source === 'phone') items.push({ icon: 'trash', label: 'Hide from library', sub: 'The file stays on your phone', danger: true, fn: async () => {
      if (await confirmDlg('Hide song?', `“${s.title}” won’t show in ${cfg.name}. The file stays on your phone, and you can bring it back from Settings.`, 'Hide', true)) {
        P.dropSongs([id]); await Ph.hide([id]); toast('Hidden from your library'); render(); syncMini(); updateNP();
      }
    } });
    else items.push({ icon: 'trash', label: 'Delete from library', danger: true, fn: async () => {
      if (await confirmDlg('Delete song?', `“${s.title}” will be removed from ${cfg.name} on this device.`, 'Delete', true)) {
        P.dropSongs([id]); await L.remove([id]); toast('Deleted'); render(); syncMini(); updateNP();
      }
    } });
    menuSheet(s.title, items);
  }

  async function editSong(id) {
    const s = L.songs.get(id); if (!s) return;
    const f = (k, label) => `<label class="small muted">${label}</label><input class="field" data-k="${k}" value="${esc(s[k] || '')}" style="margin:4px 0 10px">`;
    const v = await dialog('Edit info', f('title', 'Title') + f('artist', 'Artist') + f('album', 'Album') + f('year', 'Year'),
      [{ label: 'Cancel', value: null }, { label: 'Save', value: 'save', cls: 'pri' }]);
    /* values are read before the dialog closes via a capture listener below */
    if (v === 'save' && editVals) {
      Object.assign(s, editVals); editVals = null;
      await L.update(s); toast('Saved'); render(); updateNP(); syncMini();
    }
  }
  let editVals = null;
  document.addEventListener('click', (e) => {
    const b = e.target.closest('.dialog [data-b]'); if (!b) return;
    const d = b.closest('.dialog'); const fields = $$('[data-k]', d);
    if (fields.length) { editVals = {}; fields.forEach(f => { editVals[f.dataset.k] = f.value.trim(); }); }
  }, true);

  function songInfo(id) {
    const s = L.songs.get(id); if (!s) return;
    const rows = [['Title', s.title], ['Artist', s.artist], ['Album', s.album || '—'], ['Year', s.year || '—'], ['Genre', s.genre || '—'], ['Track', s.track || '—'], ['Length', fmt(s.duration)],
      ['Source', s.source === 'phone' ? 'Music on this phone (plays from the phone, not copied)' : 'Imported into ' + cfg.name],
      ['File', s.fileName], ['Size', s.size ? (s.size / 1048576).toFixed(1) + ' MB' : '—'], ['Type', s.type], ['Plays', s.plays || 0], ['Listened', Math.round((s.msPlayed || 0) / 60000) + ' min'],
      ['Added', new Date(s.addedAt).toLocaleDateString()], ['Last played', s.lastPlayed ? new Date(s.lastPlayed).toLocaleString() : '—']];
    sheet('Details', `<div style="padding:0 4px 12px">${rows.map(([k, v]) => `<div class="srow" style="min-height:36px"><span class="muted" style="width:96px">${k}</span><span class="tx" style="overflow-wrap:anywhere">${esc(v)}</span></div>`).join('')}</div>`);
  }

  async function toggleFav(id) {
    const on = await L.toggleFav(id);
    toast(on ? 'Added to favorites' : 'Removed from favorites');
    updateNP(); if (!$('#np').hidden) return; render();
  }

  function pickPlaylist(ids) {
    const pls = Array.from(L.playlists.values()).sort((a, b) => b.createdAt - a.createdAt);
    menuSheet('Add to playlist', [
      { icon: 'add', label: 'New playlist…', fn: async () => {
        const name = await promptDlg('New playlist', '', 'Playlist name');
        if (name && name.trim()) { await L.createPlaylist(name.trim(), ids); toast(`Added to ${name.trim()}`); render(); }
      } },
      ...pls.map(p => ({ icon: 'queue', label: p.name, sub: plural(p.songIds.length, 'song'), fn: async () => { const n = await L.addToPlaylist(p.id, ids); toast(n ? `Added to ${p.name}` : `Already in ${p.name}`); render(); } }))
    ]);
  }

  function playlistMenu(id) {
    const p = L.playlists.get(id); if (!p) return;
    menuSheet(p.name, [
      { icon: 'edit', label: 'Rename', fn: async () => { const n = await promptDlg('Rename playlist', p.name); if (n && n.trim()) { p.name = n.trim(); await L.savePlaylist(p); render(); } } },
      { icon: 'queue', label: 'Add all to queue', fn: () => { P.enqueue(p.songIds); toast('Added to queue'); } },
      { icon: 'trash', label: 'Delete playlist', danger: true, fn: async () => { if (await confirmDlg('Delete playlist?', `“${p.name}” will be deleted. The songs stay in your library.`, 'Delete', true)) { await L.deletePlaylist(id); pop(); } } }
    ]);
  }

  async function importList() {
    const v = await dialog('Import a playlist', `<p>Paste a track list, one song per line, like <b>Artist - Title</b>. Songs already in your library are matched and saved as a new playlist; nothing is downloaded.</p>
      <input class="field" data-k="name" placeholder="Playlist name" style="margin-bottom:10px"><textarea class="field" data-k="text" placeholder="Daft Punk - One More Time&#10;Get Lucky by Daft Punk"></textarea>`,
      [{ label: 'Cancel', value: null }, { label: 'Match songs', value: 'go', cls: 'pri' }]);
    if (v !== 'go' || !editVals) return;
    const { name, text } = editVals; editVals = null;
    const { found, missing } = L.matchLines(text);
    if (!found.length) { toast('None of those songs are in your library yet'); return; }
    const p = await L.createPlaylist((name || 'Imported playlist').trim(), found.map(s => s.id));
    await dialog('Playlist created', `<p>Matched <b>${found.length}</b> of ${found.length + missing.length} lines into “${esc(p.name)}”.</p>${missing.length ? `<p class="small">Not in your library:<br>${missing.slice(0, 12).map(esc).join('<br>')}${missing.length > 12 ? '<br>…' : ''}</p>` : ''}`, [{ label: 'Done', value: true, cls: 'pri' }]);
    S.tab = 'playlists'; S.stack = []; push({ type: 'playlist', id: p.id });
  }

  /* ============ now playing ============ */
  const np = $('#np');
  const seek = window.TempoSeekBar($('#seek'), {
    onSeek: (t) => P.seek(t),
    onScrub: (t) => { $('#tCur').textContent = fmt(t); }
  });
  function openNP() {
    if (!P.current && !R.active()) return;
    np.hidden = false; seek.setVisible(true); updateNP(); onTime();
    if (S.lyricsOn) showLyrics(true);
  }
  function closeNP() { if (np.hidden) return; np.hidden = true; seek.setVisible(false); }

  let lastNPId = null;
  async function updateNP() {
    const radio = R.active();
    np.classList.toggle('radio', radio);
    if (radio) {
      const st = R.station;
      $('#npTitle').textContent = st.name; $('#npArtist').textContent = [st.state, st.country].filter(Boolean).join(', ') || 'Live radio';
      $('#npFrom').textContent = 'Live radio';
      const a = $('#npArt'); a.style.setProperty('--h', hue(st.name)); a.innerHTML = `<span>${esc(initial(st.name))}</span>`;
      const logo = st.logo && /^https:/i.test(st.logo) ? st.logo : '';
      a.style.backgroundImage = logo ? `url("${logo}")` : ''; a.classList.toggle('has', !!logo); a.style.backgroundSize = logo ? 'contain' : '';
      a.style.backgroundRepeat = 'no-repeat';
      $('.np-bg').style.backgroundImage = logo ? `url("${logo}")` : '';
      np.classList.toggle('paused', R.audio.paused);
      I.set($('#npPlay svg'), R.audio.paused ? 'play' : 'stop');
      lastNPId = 'radio';
      if (S.lyricsOn) showLyrics(false);
      return;
    }
    const s = P.current;
    if (!s) return;
    $('#npTitle').textContent = s.title;
    $('#npArtist').textContent = s.artist + (s.album ? ' · ' + s.album : '');
    $('#npFrom').textContent = S.from || 'Your library';
    paintTiles(s);
    const fav = L.isFav(s.id);
    $('#npFav').classList.toggle('on', fav); I.set($('#npFav svg'), fav ? 'heart' : 'heartO');
    const a = $('#npArt'); a.style.backgroundSize = ''; a.style.setProperty('--h', hue(s.album || s.title));
    a.innerHTML = `<span>${esc(initial(s.album || s.title))}</span>`;
    const url = await L.coverUrl(s);
    if (P.current !== s) return;
    a.style.backgroundImage = url ? `url("${url}")` : ''; a.classList.toggle('has', !!url);
    $('.np-bg').style.backgroundImage = url ? `url("${url}")` : '';
    if (!url) queueArt(s);
    if (lastNPId !== s.id) { lastNPId = s.id; tintFrom(url); if (S.lyricsOn && !np.hidden) loadLyrics(s); }
    syncModes(); syncPlayIcons();
  }

  function paintTiles(s) {
    $('#npTAlbum').textContent = s.album || (s.source === 'phone' ? 'On this phone' : 'Single');
    const min = Math.round((s.msPlayed || 0) / 60000);
    $('#npTPlays').textContent = (s.plays || 0) + (min ? ` · ${min} min` : '');
  }
  L.on((w) => { if (w === 'stats' && P.current && !np.hidden) paintTiles(P.current); });

  function tintFrom(url) {
    const root = document.documentElement;
    if (!url) { root.style.removeProperty('--accent'); root.style.removeProperty('--accent2'); return; }
    const img = new Image();
    img.onload = () => {
      try {
        const c = document.createElement('canvas'); c.width = c.height = 12;
        const g = c.getContext('2d'); g.drawImage(img, 0, 0, 12, 12);
        const d = g.getImageData(0, 0, 12, 12).data;
        let best = null, bestScore = -1;
        for (let i = 0; i < d.length; i += 4) {
          const [h, sat, l] = rgbToHsl(d[i], d[i + 1], d[i + 2]);
          const score = sat * (1 - Math.abs(l - 0.5));
          if (score > bestScore) { bestScore = score; best = [h, sat, l]; }
        }
        if (!best || best[1] < 0.12) { root.style.removeProperty('--accent'); root.style.removeProperty('--accent2'); return; }
        const h = Math.round(best[0] * 360);
        root.style.setProperty('--accent', `hsl(${h} 85% 78%)`);
        root.style.setProperty('--accent2', `hsl(${(h + 40) % 360} 60% 60%)`);
      } catch (e) { /* cross-origin image without CORS: keep default colors */ }
    };
    img.src = url;
  }
  function rgbToHsl(r, g, b) {
    r /= 255; g /= 255; b /= 255;
    const max = Math.max(r, g, b), min = Math.min(r, g, b);
    let h = 0, s = 0; const l = (max + min) / 2;
    if (max !== min) {
      const d = max - min; s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
      h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4; h /= 6;
    }
    return [h, s, l];
  }

  function syncPlayIcons() {
    const radio = R.active();
    const paused = radio ? R.audio.paused : P.au.paused;
    np.classList.toggle('paused', paused);
    I.set($('#npPlay svg'), radio ? (paused ? 'play' : 'stop') : (paused ? 'play' : 'pause'));
    $('#npPlay').setAttribute('aria-label', paused ? 'Play' : 'Pause');
    I.set($('#mPlay svg'), paused ? 'play' : (radio ? 'stop' : 'pause'));
    $('#mPlay').setAttribute('aria-label', paused ? 'Play' : 'Pause');
    $$('.row.cur').forEach(r => r.classList.toggle('paused', paused));
  }
  function syncModes() {
    $('#tShuffle').classList.toggle('on', P.shuffle);
    const rp = $('#tRepeat'); rp.classList.toggle('on', P.repeat !== 'off'); I.set($('svg', rp), P.repeat === 'one' ? 'repeat1' : 'repeat');
    rp.setAttribute('aria-label', 'Repeat: ' + P.repeat);
    $('#tSleep').classList.toggle('on', !!(P.sleep.until || P.sleep.endOfTrack));
    $('#tEq').classList.toggle('on', P.EQ.enabled || P.EQ.leveling);
    $('#tAB').classList.toggle('on', P.ab.a !== null);
    $('#tLyrics').classList.toggle('on', S.lyricsOn);
    const ab = P.ab;
    $('#abInd').textContent = ab.a !== null ? (ab.b !== null ? `Loop ${fmt(ab.a)}–${fmt(ab.b)}` : `A ${fmt(ab.a)} · tap again for B`) : (P.sleep.until ? `Sleep in ${fmt(P.sleepLeft() / 1000)}` : (P.sleep.endOfTrack ? 'Sleep after this song' : ''));
    seek.setAB(ab.a, ab.b);
  }

  function onTime() {
    if (R.active()) return;
    const t = P.au.currentTime || 0, d = P.duration();
    $('.mprog i').style.width = d ? (t / d * 100) + '%' : '0';
    if (np.hidden) return;
    if (!seek.isDragging()) $('#tCur').textContent = fmt(t);
    $('#tDur').textContent = fmt(d);
    seek.update(t, d, !P.au.paused);
    if (S.lyricsOn) tickLyrics(t);
  }

  /* ---------- lyrics ---------- */
  let lyr = { id: null, lines: [], idx: -1, userScroll: 0 };
  function showLyrics(on) {
    S.lyricsOn = on;
    $('.np-stage').classList.toggle('lyr', on);
    $('#npLyrics').hidden = !on;
    if (on && P.current) loadLyrics(P.current);
    syncModes();
  }
  async function loadLyrics(s) {
    const box = $('#npLyrics');
    if (lyr.id === s.id && box.dataset.for === s.id) return;
    lyr = { id: s.id, lines: [], idx: -1, userScroll: 0 };
    box.dataset.for = s.id; box.className = 'np-lyrics';
    box.innerHTML = '<p class="lmsg">Looking for lyrics…</p>';
    let rec;
    try { rec = await Lyr.get(s); } catch (e) { rec = null; }
    if (lyr.id !== s.id) return;
    if (!rec) { box.innerHTML = `<p class="lmsg">Couldn’t load lyrics. You might be offline.<br><br><button class="chip" data-act="lyricsRetry">Try again</button></p>`; return; }
    if (rec.synced) {
      lyr.lines = Lyr.parseLRC(rec.synced);
      box.innerHTML = lyr.lines.map((l, i) => `<p class="ln" data-i="${i}" data-t="${l.t}">${esc(l.text) || '♪'}</p>`).join('') + `<p class="lsrc">Synced lyrics · ${esc(rec.src)}</p>`;
      tickLyrics(P.au.currentTime || 0, true);
    } else if (rec.plain) {
      box.classList.add('plain');
      box.innerHTML = rec.plain.split(/\r?\n/).map(l => `<p class="ln">${esc(l) || '&nbsp;'}</p>`).join('') + `<p class="lsrc">Lyrics · ${esc(rec.src)}</p>`;
      box.scrollTop = 0;
    } else {
      box.innerHTML = `<p class="lmsg">${rec.instrumental ? 'Instrumental ♪' : 'No lyrics found for this song.'}<br><br><button class="chip" data-act="lyricsRetry">Search again</button></p>`;
    }
  }
  function tickLyrics(t, force) {
    if (!lyr.lines.length) return;
    let lo = 0, hi = lyr.lines.length - 1, idx = -1;
    while (lo <= hi) { const mid = (lo + hi) >> 1; if (lyr.lines[mid].t <= t + 0.15) { idx = mid; lo = mid + 1; } else hi = mid - 1; }
    if (idx === lyr.idx && !force) return;
    lyr.idx = idx;
    const box = $('#npLyrics');
    $$('.ln', box).forEach((el, i) => { el.classList.toggle('on', i === idx); el.classList.toggle('past', i < idx); });
    if (idx >= 0 && Date.now() - lyr.userScroll > 4000) {
      const el = box.children[idx];
      if (el) box.scrollTop = el.offsetTop - box.clientHeight * 0.38;
    }
  }
  $('#npLyrics').addEventListener('touchmove', () => { lyr.userScroll = Date.now(); }, { passive: true });
  $('#npLyrics').addEventListener('wheel', () => { lyr.userScroll = Date.now(); }, { passive: true });

  /* ---------- queue ---------- */
  function queueSheet() {
    const draw = (el) => {
      const start = Math.max(0, P.index - 20), items = P.queue.slice(start, start + 300);
      $('.sb', el).innerHTML = P.queue.length ? `<div class="list">${items.map((id, k) => {
        const i = start + k, s = L.songs.get(id); if (!s) return '';
        const cur = i === P.index;
        return `<div class="row qrow${cur ? ' cur' : ''}" data-q="${i}">${artHTML(s)}<div class="tx"><div class="t1">${cur ? '<span class="eqbars"><i></i><i></i><i></i></span>' : ''}${esc(s.title)}</div><div class="t2">${esc(s.artist)}</div></div>
          <div class="acts"><button class="ib sm" data-qa="up" aria-label="Move up">${svg('up')}</button><button class="ib sm" data-qa="dn" aria-label="Move down">${svg('dn')}</button>${cur ? '' : `<button class="ib sm" data-qa="rm" aria-label="Remove">${svg('close')}</button>`}</div></div>`;
      }).join('')}</div>` : '<p class="muted">The queue is empty.</p>';
      observeCovers(el);
      const c = $('.row.cur', el); if (c) c.scrollIntoView({ block: 'center' });
    };
    sheet('Queue · ' + P.queue.length, '', (el, rec) => {
      draw(el);
      el.addEventListener('click', (e) => {
        const row = e.target.closest('[data-q]'); if (!row) return;
        const i = +row.dataset.q, b = e.target.closest('[data-qa]');
        if (!b) { P.jump(i); return; }
        if (b.dataset.qa === 'up') P.move(i, i - 1);
        if (b.dataset.qa === 'dn') P.move(i, i + 1);
        if (b.dataset.qa === 'rm') P.removeAt(i);
        draw(el);
      });
      const off = P.on((t) => { if (t === 'track' || t === 'queue') { if (!el.isConnected) off(); else draw(el); } });
    }, `<button class="chip" data-act="clearQueue">Clear</button>`);
  }

  /* ---------- EQ ---------- */
  function eqSheet() {
    const E = P.EQ;
    const label = (f) => f >= 1000 ? (f / 1000) + 'k' : String(f);
    const pct = (v, min, max) => ((v - min) / (max - min) * 100) + '%';
    const html = `<div class="srow"><div class="tx"><b>Equalizer</b><small>10 bands, applied live</small></div><label class="sw"><input type="checkbox" id="eqOn" ${E.enabled ? 'checked' : ''}><i></i></label></div>
      <div class="chips" id="eqPresets">${Object.keys(P.PRESETS).map(n => `<button class="chip${E.preset === n ? ' on' : ''}" data-p="${esc(n)}">${esc(n)}</button>`).join('')}${E.preset === 'Custom' ? '<button class="chip on">Custom</button>' : ''}</div>
      <div class="eqbody${E.enabled ? '' : ' off'}">
      <div class="band"><label>Preamp</label><input type="range" min="-12" max="12" step="0.5" value="${E.preamp}" data-pre style="--p:${pct(E.preamp, -12, 12)}"><output>${E.preamp > 0 ? '+' : ''}${E.preamp} dB</output></div>
      ${P.BANDS.map((f, i) => `<div class="band"><label>${label(f)}</label><input type="range" min="-12" max="12" step="0.5" value="${E.gains[i]}" data-band="${i}" style="--p:${pct(E.gains[i], -12, 12)}"><output>${E.gains[i] > 0 ? '+' : ''}${E.gains[i]} dB</output></div>`).join('')}
      </div><div class="sep"></div>
      <div class="srow"><div class="tx"><b>Loudness leveling</b><small>Evens out loud and quiet songs with a gentle compressor</small></div><label class="sw"><input type="checkbox" id="lvOn" ${E.leveling ? 'checked' : ''}><i></i></label></div>
      <p class="muted small">The equalizer works on songs from your library. Radio streams play as-is.</p>`;
    sheet('Sound', html, (el) => {
      $('#eqOn', el).addEventListener('change', (e) => { P.setEQ({ enabled: e.target.checked }); $('.eqbody', el).classList.toggle('off', !e.target.checked); syncModes(); });
      $('#lvOn', el).addEventListener('change', (e) => { P.setEQ({ leveling: e.target.checked }); syncModes(); });
      $('#eqPresets', el).addEventListener('click', (e) => {
        const b = e.target.closest('[data-p]'); if (!b) return;
        const g = P.PRESETS[b.dataset.p].slice();
        P.setEQ({ gains: g, preset: b.dataset.p, enabled: true });
        $('#eqOn', el).checked = true; $('.eqbody', el).classList.remove('off');
        $$('[data-band]', el).forEach((r, i) => { r.value = g[i]; r.style.setProperty('--p', pct(g[i], -12, 12)); r.nextElementSibling.textContent = (g[i] > 0 ? '+' : '') + g[i] + ' dB'; });
        $$('#eqPresets .chip', el).forEach(c => c.classList.toggle('on', c === b)); syncModes();
      });
      el.addEventListener('input', (e) => {
        const r = e.target; if (r.type !== 'range') return;
        const v = parseFloat(r.value);
        r.style.setProperty('--p', pct(v, -12, 12)); r.nextElementSibling.textContent = (v > 0 ? '+' : '') + v + ' dB';
        if (r.dataset.pre !== undefined) P.setEQ({ preamp: v });
        else { const g = P.EQ.gains.slice(); g[+r.dataset.band] = v; P.setEQ({ gains: g, preset: 'Custom', enabled: true }); $('#eqOn', el).checked = true; $('.eqbody', el).classList.remove('off'); $$('#eqPresets .chip', el).forEach(c => c.classList.remove('on')); }
        syncModes();
      });
    });
  }

  /* ---------- sleep timer ---------- */
  function sleepSheet() {
    const left = P.sleepLeft();
    const opts = [5, 15, 30, 45, 60, 90].map(m => ({ icon: 'timer', label: m + ' minutes', fn: () => { P.setSleep(m); toast(`Sleep timer: ${m} min`); syncModes(); } }));
    opts.push({ icon: 'stop', label: 'End of this song', fn: () => { P.setSleep(0, true); toast('Stops after this song'); syncModes(); } });
    if (left || P.sleep.endOfTrack) opts.unshift({ icon: 'close', label: 'Turn off timer', sub: left ? `${fmt(left / 1000)} left` : 'Stopping after this song', fn: () => { P.setSleep(0); toast('Sleep timer off'); syncModes(); } }, 'sep');
    menuSheet('Sleep timer', opts);
  }

  /* ---------- settings ---------- */
  async function settingsSheet() {
    let usage = '';
    try { if (navigator.storage && navigator.storage.estimate) { const e = await navigator.storage.estimate(); usage = `${(e.usage / 1048576).toFixed(0)} MB used`; } } catch (e) { }
    const nSongs = L.songs.size, missingArt = L.list().filter(s => !s.coverId).length;
    const sw = (id, on, title, sub) => `<div class="srow"><div class="tx"><b>${title}</b><small>${sub}</small></div><label class="sw"><input type="checkbox" data-set="${id}" ${on ? 'checked' : ''}><i></i></label></div>`;
    const hiddenPhone = Ph.supported() ? await Ph.hiddenCount() : 0;
    const html = `<div class="menu">
      <button data-s="add">${svg('add')}<span>Add songs<small>${plural(nSongs, 'song')} in your library${usage ? ' · ' + usage : ''}</small></span></button>
      <button data-s="art">${svg('image')}<span>Find missing album art<small>${missingArt ? plural(missingArt, 'song') + ' without art · uses iTunes Search' : 'Every song has art'}</small></span></button>
      <button data-s="eq">${svg('eq')}<span>Equalizer & loudness</span></button>
      <button data-s="wrapped">${svg('chart')}<span>Wrapped<small>Your top songs, artists and minutes</small></span></button>
      <div class="sep"></div>
      <button data-s="backup">${svg('download')}<span>Back up everything<small>Songs, playlists, favorites, stats and settings in one .zip</small></span></button>
      <button data-s="restore">${svg('upload')}<span>Restore from backup<small>Replaces the library on this device</small></span></button>
      ${S.installEvt ? `<button data-s="install">${svg('install')}<span>Install app<small>Add ${esc(cfg.name)} to your home screen</small></span></button>` : ''}
      <div class="sep"></div></div>
      <div class="phoneset">${phoneSettingsHTML(sw, hiddenPhone)}</div><div class="sep"></div>
      ${sw('glass', S.settings.glass !== false, 'Liquid glass', window.TempoGlass && window.TempoGlass.svg() ? 'Glass bars, sheets and controls that bend light at their edges' : 'Frosted glass bars, sheets and controls')}
      ${sw('reduceTransparency', !!S.settings.reduceTransparency, 'Reduce transparency', 'More solid panels and a darker background for easier reading')}
      ${sw('autoArt', S.settings.autoArt, 'Album art from the web', 'Fills in missing covers from iTunes Search')}
      ${sw('autoLyrics', S.settings.autoLyrics, 'Lyrics from LRCLIB', 'Fetches synced lyrics when you open the lyrics view')}
      ${isAndroid ? '' : sw('httpsOnly', S.settings.httpsOnly, 'Secure radio streams only', 'Browsers block http streams on https pages')}
      <div class="menu"><div class="sep"></div>
      <button data-s="wipe" class="danger">${svg('trash')}<span>Clear library<small>Deletes all songs and data from this device</small></span></button></div>
      <p class="muted small" style="padding:8px 12px 4px">${esc(cfg.name)} ${esc(cfg.version)} · No account, no tracking. Your music stays on this device.<br>Lyrics: LRCLIB · Art: iTunes Search · Radio: radio-browser.info · Tags: jsmediatags</p>`;
    sheet('Settings', html, (el, rec) => {
      el.addEventListener('change', (e) => {
        const k = e.target.dataset.set; if (!k) return;
        S.settings[k] = e.target.checked; DB.kvSet('settings', S.settings);
        if (k === 'httpsOnly') { S.radio.results = null; if (S.tab === 'radio') radioLoad(); }
        if (k === 'glass' || k === 'reduceTransparency') applyGlass();
        if (k === 'phoneAutoScan') { Ph.watch(e.target.checked); if (e.target.checked) phoneScan({ quiet: true }); }
      });
      el.addEventListener('click', async (e) => {
        const b = e.target.closest('[data-s]'); if (!b) return;
        const a = b.dataset.s; rec.close();
        if (a === 'add') pickAudio();
        if (a === 'phoneScan') phoneScan();
        if (a === 'phoneAllow') phoneAllow();
        if (a === 'phoneUnhide') { toast('Bringing hidden songs back…'); Ph.unhideAll().then(() => { render(); toast('Hidden phone songs are back'); }).catch(() => { }); }
        if (a === 'eq') eqSheet();
        if (a === 'wrapped') openWrapped();
        if (a === 'backup') doBackup();
        if (a === 'restore') $('#pickZip').click();
        if (a === 'install' && S.installEvt) { S.installEvt.prompt(); S.installEvt = null; }
        if (a === 'art') {
          const pd = progressDlg('Finding album art');
          try { const r = await Art.fillMissing((d, t) => pd.set(d, t, `Album ${d + 1} of ${t}`)); pd.close(); toast(`Found art for ${r.found} of ${r.total}`); }
          catch (err) { pd.close(); toast('Couldn’t reach iTunes'); }
          render();
        }
        if (a === 'wipe') {
          if (await confirmDlg('Clear everything?', 'All songs, playlists, favorites and stats will be deleted from this device. Make a backup first if you want to keep them.', 'Delete all', true)) {
            P.pause(); P.dropSongs(L.list().map(s => s.id)); await DB.wipe(); await L.load(); S.settings = defaultSettings(); applyGlass();
            R.favs = []; render(); syncMini(); toast('Library cleared');
          }
        }
      });
    });
  }

  async function doBackup() {
    if (!L.songs.size && !L.playlists.size) { toast('Nothing to back up yet'); return; }
    const pd = progressDlg('Creating backup');
    try {
      P.flushListen();
      const { blob, fileName } = await B.create((d, t) => pd.set(d, t, `Packing file ${d} of ${t}`));
      pd.set(1, 1, 'Saving…');
      window.__lastBackup = { size: blob.size, fileName, blob };
      if (window.TempoAndroid && window.TempoAndroid.saveBlob) {
        const ok = await window.TempoAndroid.saveBlob(blob, fileName, 'application/zip');
        pd.close(); toast(ok ? 'Backup saved' : 'Backup not saved');
      } else {
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a'); a.href = url; a.download = fileName; document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 60000);
        pd.close(); toast(`Saved ${fileName} (${(blob.size / 1048576).toFixed(1)} MB)`);
      }
    } catch (e) { pd.close(); toast('Backup failed: ' + (e.message || e), 5000); }
  }

  async function doRestore(file) {
    if (!file) return;
    if (L.songs.size && !(await confirmDlg('Restore backup?', `This replaces everything in ${cfg.name} on this device with the backup “${file.name}”.`, 'Restore', true))) return;
    const pd = progressDlg('Restoring');
    try {
      P.pause(); P.dropSongs(L.list().map(s => s.id));
      const r = await B.restore(file, (d, t) => pd.set(d, t, `Restoring ${d} of ${t}`));
      await loadSettings(); await R.loadFavs(); await P.restore();
      pd.close(); S.stack = []; render(); syncMini();
      toast(`Restored ${plural(r.songs, 'song')} and ${plural(r.playlists, 'playlist')}${r.phone ? ` · ${plural(r.phone, 'phone song')} linked` : ''}${r.missing ? ` (${r.missing} missing audio)` : ''}`, 4000);
      /* phone songs come back as references: a scan re-links them to the files on this phone */
      if (r.phone && Ph.supported() && Ph.permission() === 'granted') phoneScan({ quiet: true });
    } catch (e) { pd.close(); toast('Restore failed: ' + (e.message || e), 5000); }
  }

  /* ---------- wrapped ---------- */
  async function openWrapped(period) {
    const w = $('#wrapped');
    period = period || 'year';
    const now = new Date();
    const since = period === 'month' ? new Date(now.getFullYear(), now.getMonth(), 1).getTime() : period === 'year' ? new Date(now.getFullYear(), 0, 1).getTime() : 0;
    const d = await L.wrapped(since);
    const label = period === 'month' ? now.toLocaleString(undefined, { month: 'long' }) : period === 'year' ? String(now.getFullYear()) : 'All time';
    const peak = d.hours.indexOf(Math.max(...d.hours));
    const maxH = Math.max(1, ...d.hours);
    const chip = (v, t) => `<button class="chip${period === v ? ' on' : ''}" data-wp="${v}">${t}</button>`;
    const songLi = (x) => { const s = L.songs.get(x.id); return `<li>${s ? artHTML(s) : artHTML(null, '', x.title)}<div class="tx"><div class="t1">${esc(x.title)}</div><div class="t2">${esc(x.artist)} · ${plural(x.plays, 'play')} · ${Math.round(x.ms / 60000)} min</div></div></li>`; };
    const hourName = (h) => new Date(2000, 0, 1, h).toLocaleTimeString(undefined, { hour: 'numeric' });
    w.innerHTML = `<div class="np-head"><button class="ib" data-act="closeWrapped" aria-label="Close">${svg('down')}</button><div class="np-from"><small>${esc(cfg.name)}</small><b>Wrapped</b></div><span style="width:44px"></span></div>
      <div class="wr"><div class="chips">${chip('month', 'This month')}${chip('year', 'This year')}${chip('all', 'All time')}</div>
      ${d.sessions ? `<div class="card2"><h2>${esc(label)} in minutes</h2><div class="big">${d.minutes.toLocaleString()}</div><p class="muted" style="margin:0">minutes of music</p></div>
        <div class="card2 stat3"><div><b>${d.plays}</b><span>full plays</span></div><div><b>${d.unique}</b><span>different songs</span></div><div><b>${d.hours[peak] ? hourName(peak) : '—'}</b><span>peak hour</span></div></div>
        <div class="card2"><h2>Top songs</h2><ol>${d.songs.map(songLi).join('')}</ol></div>
        <div class="card2"><h2>Top artists</h2><ol>${d.artists.map(a => `<li>${artHTML(L.artists().find(x => x.key === a.name.toLowerCase().trim()) ? L.artists().find(x => x.key === a.name.toLowerCase().trim()).cover : null, 'round', a.name)}<div class="tx"><div class="t1">${esc(a.name)}</div><div class="t2">${Math.round(a.ms / 60000)} min · ${plural(a.plays, 'play')}</div></div></li>`).join('')}</ol></div>
        ${d.albums.length ? `<div class="card2"><h2>Top albums</h2><ol>${d.albums.map(a => `<li>${L.songs.get(a.songId) ? artHTML(L.songs.get(a.songId)) : artHTML(null, '', a.name)}<div class="tx"><div class="t1">${esc(a.name)}</div><div class="t2">${esc(a.artist)} · ${Math.round(a.ms / 60000)} min</div></div></li>`).join('')}</ol></div>` : ''}
        <div class="card2"><h2>When you listen</h2><div class="hours">${d.hours.map((v, h) => `<i style="height:${Math.max(2, v / maxH * 100)}%" title="${hourName(h)}"></i>`).join('')}</div><div class="hlab"><span>12a</span><span>6a</span><span>12p</span><span>6p</span><span>11p</span></div></div>`
        : `<div class="empty card2"><div class="hero">${svg('chart')}</div><h2>No listening yet for ${esc(label.toLowerCase() === 'all time' ? 'all time' : label)}</h2><p>Play some music and your top songs, artists and minutes will show up here.</p></div>`}
      </div>`;
    I.hydrate(w); observeCovers(w);
    w.hidden = false;
    w.onclick = (e) => { const c = e.target.closest('[data-wp]'); if (c) openWrapped(c.dataset.wp); };
  }
  const closeWrapped = () => { $('#wrapped').hidden = true; };

  /* ============ mini player ============ */
  async function syncMini() {
    const mini = $('#mini');
    const radio = R.active();
    const s = P.current;
    if (!radio && !s) { mini.hidden = true; document.body.classList.remove('has-mini'); closeNP(); setScene(''); return; }
    mini.hidden = false; document.body.classList.add('has-mini');
    const a = $('#mArt');
    if (radio) {
      const st = R.station;
      $('#mTitle').textContent = st.name;
      $('#mSub').textContent = R.error ? R.error : (R.waiting ? 'Connecting…' : 'Live radio');
      const logo = st.logo && /^https:/i.test(st.logo) ? st.logo : '';
      a.style.setProperty('--h', hue(st.name)); a.innerHTML = `<span>${esc(initial(st.name))}</span>`;
      a.style.backgroundImage = logo ? `url("${logo}")` : ''; a.classList.toggle('has', !!logo);
      setScene(logo, 'radio:' + st.id);
      $('#mPrev').hidden = true; $('#mNext').hidden = true; $('.mprog i').style.width = '0';
    } else {
      $('#mTitle').textContent = s.title; $('#mSub').textContent = s.artist;
      $('#mPrev').hidden = false; $('#mNext').hidden = false;
      a.style.setProperty('--h', hue(s.album || s.title)); a.innerHTML = `<span>${esc(initial(s.album || s.title))}</span>`;
      const url = await L.coverUrl(s);
      if (P.current !== s) return;
      a.style.backgroundImage = url ? `url("${url}")` : ''; a.classList.toggle('has', !!url);
      setScene(url, url ? 'song:' + (s.coverId || s.id) + ':' + url : '');
    }
    syncPlayIcons();
  }

  /* ============ event wiring ============ */
  function playFromList(pos) {
    S.from = S.listName || 'Your library';
    P.playList(S.listIds, pos);
  }
  const pickAudio = () => $('#pickAudio').click();

  document.addEventListener('click', (e) => {
    const row = e.target.closest('.row[data-song]');
    const actEl = e.target.closest('[data-act]');
    if (row && !actEl) { playFromList(+row.dataset.pos); return; }
    const st = e.target.closest('.row[data-station]');
    if (st && !actEl) { const s = stationIndex.get(st.dataset.station); if (s) { if (R.station && R.station.id === s.id) R.toggle(); else R.play(s); } return; }
    if (!actEl) return;
    const a = actEl.dataset.act, d = actEl.dataset;
    switch (a) {
      case 'addSongs': pickAudio(); break;
      case 'phoneAllow': phoneAllow(); break;
      case 'output': if (!Out.openSwitcher() && Out.current) toast(Out.label()); break;
      case 'restore': $('#pickZip').click(); break;
      case 'goRadio': go('radio'); break;
      case 'settings': settingsSheet(); break;
      case 'wrapped': openWrapped(); break;
      case 'closeWrapped': closeWrapped(); break;
      case 'clearSearch': $('#q').value = ''; S.q = ''; $('[data-act="clearSearch"]').hidden = true; render(); break;
      case 'set': S[d.k] = d.v; S.renderLimit = 150; render(); break;
      case 'moreRows': S.renderLimit += 500; { const y = view.scrollTop; render(); view.scrollTop = y; } break;
      case 'playAll': S.from = S.listName; P.shuffle = false; P.playList(S.listIds, 0); break;
      case 'shuffleAll': S.from = S.listName; P.playList(S.listIds, undefined, { shuffle: true }); break;
      case 'songMenu': songMenu(d.id); break;
      case 'songMenuCur': if (P.current && !R.active()) songMenu(P.current.id); else if (R.active()) menuSheet(R.station.name, [{ icon: R.isFav(R.station.id) ? 'star' : 'starO', label: R.isFav(R.station.id) ? 'Remove from favorites' : 'Add to favorites', fn: () => R.toggleFav(R.station) }, { icon: 'stop', label: 'Stop radio', fn: () => R.stop() }]); break;
      case 'openAlbum': push({ type: 'album', key: d.key }); break;
      case 'openArtist': push({ type: 'artist', key: d.key }); break;
      case 'openPlaylist': push({ type: 'playlist', id: d.id }); break;
      case 'playlistMenu': playlistMenu(d.id); break;
      case 'newPlaylist': promptDlg('New playlist', '', 'Playlist name').then(async n => { if (n && n.trim()) { const p = await L.createPlaylist(n.trim()); push({ type: 'playlist', id: p.id }); } }); break;
      case 'importList': importList(); break;
      case 'back': pop(); break;
      case 'openNP': openNP(); break;
      case 'closeNP': closeNP(); break;
      case 'toggle': if (R.active()) { if (R.audio.paused) R.toggle(); else R.stop(); } else P.toggle(); break;
      case 'next': P.next(); break;
      case 'prev': P.prev(); break;
      case 'back10': P.skip(-10); break;
      case 'fwd10': P.skip(10); break;
      case 'shuffle': P.toggleShuffle(); toast(P.shuffle ? 'Shuffle on' : 'Shuffle off'); break;
      case 'repeat': P.cycleRepeat(); toast({ off: 'Repeat off', all: 'Repeat all', one: 'Repeat this song' }[P.repeat]); break;
      case 'favCur': if (P.current) toggleFav(P.current.id); break;
      case 'lyrics': if (!S.settings.autoLyrics && !S.lyricsOn) { toast('Lyrics are turned off in Settings'); break; } showLyrics(!S.lyricsOn); break;
      case 'lyricsRetry': if (P.current) { DB.del('lyrics', P.current.id).then(() => { lyr.id = null; $('#npLyrics').dataset.for = ''; loadLyrics(P.current); }); } break;
      case 'eq': eqSheet(); break;
      case 'sleep': sleepSheet(); break;
      case 'ab': { const ab = P.cycleAB(); toast(ab.a === null ? 'A-B loop off' : ab.b === null ? 'Point A set' : 'Looping A to B'); syncModes(); } break;
      case 'queue': queueSheet(); break;
      case 'clearQueue': P.clearQueue(); toast('Queue cleared'); break;
      case 'radioMode': S.radio.mode = d.v; S.radio.results = S.radio.mode === 'favs' ? S.radio.results : null; S.radio.error = ''; radioLoad(); break;
      case 'radioReload': S.radio.error = ''; radioLoad(); break;
      case 'radioStop': R.stop(); break;
      case 'radioFav': { const s = stationIndex.get(d.id); if (s) R.toggleFav(s).then(() => { toast(R.isFav(s.id) ? 'Station saved' : 'Station removed'); render(); }); } break;
    }
  });
  $('#npArtist').addEventListener('click', () => { const s = P.current; if (s && !R.active()) { closeNP(); S.tab = 'artists'; S.stack = []; push({ type: 'artist', key: s.artist.toLowerCase().trim() }); } });
  $('#npLyrics').addEventListener('click', (e) => { const l = e.target.closest('.ln[data-t]'); if (l) { P.seek(parseFloat(l.dataset.t)); lyr.userScroll = 0; } });
  document.addEventListener('submit', (e) => {
    if (e.target.dataset.form === 'radioSearch') { e.preventDefault(); S.radio.query = $('#rq').value.trim(); radioLoad(); }
  });
  document.addEventListener('change', (e) => {
    if (e.target.id === 'rCountry') {
      const r = S.radio; r.country = e.target.value; r.state = ''; r.states = null;
      const c = (r.countries || []).find(x => x.iso_3166_1 === r.country); r.countryName = c ? c.name : '';
      DB.kvSet('radioCountry', r.country);
      if (c) R.states(c.name).then(st => { r.states = (st || []).filter(x => x.name && x.name.trim() && x.stationcount > 0).sort((a, b) => b.stationcount - a.stationcount).slice(0, 150).sort((a, b) => a.name.localeCompare(b.name)); if (S.tab === 'radio') render(); }).catch(() => { });
      radioLoad();
    }
    if (e.target.id === 'rState') { S.radio.state = e.target.value; radioLoad(); }
  });
  $$('#tabs button').forEach(b => b.addEventListener('click', () => go(b.dataset.tab)));

  let qT = 0;
  $('#q').addEventListener('input', (e) => {
    clearTimeout(qT);
    $('[data-act="clearSearch"]').hidden = !e.target.value;
    qT = setTimeout(() => {
      S.q = e.target.value; S.renderLimit = 150;
      if (S.tab === 'radio') { if (S.q.trim().length > 1) { S.radio.mode = 'search'; S.radio.query = S.q.trim(); radioLoad(); } return; }
      if (S.q && S.stack.length) S.stack = [];
      render();
    }, 180);
  });
  $('#pickAudio').addEventListener('change', (e) => { const f = Array.from(e.target.files || []); e.target.value = ''; addSongs(f); });
  $('#pickZip').addEventListener('change', (e) => { const f = e.target.files && e.target.files[0]; e.target.value = ''; doRestore(f); });

  /* drag & drop onto the window (desktop) */
  window.addEventListener('dragover', (e) => { e.preventDefault(); });
  window.addEventListener('drop', (e) => { e.preventDefault(); const f = Array.from(e.dataTransfer.files || []); if (f.length === 1 && /\.zip$/i.test(f[0].name)) doRestore(f[0]); else addSongs(f); });

  /* keyboard */
  document.addEventListener('keydown', (e) => {
    if (e.target.matches('input,textarea,select')) return;
    if (e.key === ' ') { e.preventDefault(); P.toggle(); }
    else if (e.key === 'ArrowRight' && e.shiftKey) P.next();
    else if (e.key === 'ArrowLeft' && e.shiftKey) P.prev();
    else if (e.key === 'ArrowRight') P.skip(10);
    else if (e.key === 'ArrowLeft') P.skip(-10);
    else if (e.key === 'Escape') back();
  });

  /* player / radio / library events */
  P.on((t) => {
    if (t === 'time') onTime();
    if (t === 'state') { syncPlayIcons(); onTime(); }
    if (t === 'track') { syncMini(); updateNP(); markCurrentRow(); }
    if (t === 'mode' || t === 'ab' || t === 'sleep' || t === 'eq') syncModes();
    if (t === 'error') toast('Couldn’t play this file');
  });
  R.on((t) => {
    syncMini(); if (!np.hidden) updateNP(); syncPlayIcons();
    if (S.tab === 'radio' && (t === 'station' || t === 'favs')) { const y = view.scrollTop; render(); view.scrollTop = y; }
    if (t === 'state' && R.error) toast(R.error);
  });
  L.on((w) => { if (w === 'songs' || w === 'load') render(); });
  function markCurrentRow() {
    if (S.tab === 'radio' && !S.stack.length) return;
    $$('.row[data-song]').forEach(r => {
      const cur = P.current && r.dataset.song === P.current.id;
      if (cur === r.classList.contains('cur')) return;
      const s = L.songs.get(r.dataset.song); if (!s) return;
      const tmp = document.createElement('div'); tmp.innerHTML = songRow(s, { pos: r.dataset.pos, num: !!$('.num', r), noAlbum: S.stack.length && S.stack[S.stack.length - 1].type === 'album' });
      const n = tmp.firstElementChild; r.replaceWith(n); observeCovers(n.parentNode);
    });
  }

  /* ============ back handling (Android back button / Escape) ============ */
  function back() {
    if (S.overlays.length) { S.overlays[S.overlays.length - 1].close(); return true; }
    if (!$('#wrapped').hidden) { closeWrapped(); return true; }
    if (!np.hidden) { if (S.lyricsOn) { showLyrics(false); return true; } closeNP(); return true; }
    if (S.stack.length) { pop(); return true; }
    if (S.q) { $('#q').value = ''; S.q = ''; render(); return true; }
    if (S.tab !== 'songs') { go('songs'); return true; }
    return false;
  }
  window.addEventListener('popstate', () => { if (back()) history.pushState({ t: 1 }, ''); });

  /* ============ boot ============ */
  async function loadSettings() {
    const s = await DB.kvGet('settings', null);
    S.settings = Object.assign(defaultSettings(), s || {});
    if (isAndroid) S.settings.httpsOnly = false;
    S.radio.country = await DB.kvGet('radioCountry', '');
    applyGlass();
  }
  async function boot() {
    $$('.appName').forEach(el => { el.textContent = cfg.name; });
    I.hydrate(document);
    await DB.open();
    await Promise.all([L.load(), loadSettings(), R.loadFavs()]);
    await P.restore();
    render(); syncMini(); syncModes();
    Out.init(); paintOutput();
    phoneBoot();
    if (!isAndroid) { try { history.replaceState({ t: 0 }, ''); history.pushState({ t: 1 }, ''); } catch (e) { } }
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => { });
    if ('serviceWorker' in navigator && !isAndroid && /^https?:$/.test(location.protocol)) navigator.serviceWorker.register('sw.js').catch(() => { });
    document.documentElement.classList.add('ready');
    window.dispatchEvent(new Event('tempo-ready'));
  }
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); S.installEvt = e; });

  /* ============ music on the phone (Android app) ============ */
  function phoneSettingsHTML(sw, hidden) {
    const head = (sub, btn) => `<div class="srow"><span class="sic">${svg('phoneMusic')}</span><div class="tx"><b>Phone music</b><small>${sub}</small></div>${btn || ''}</div>`;
    if (!Ph.supported()) return head('Available in the Android app');
    const st = Ph.permission();
    if (st !== 'granted') {
      return head(st === 'blocked' ? `Music access is off for ${esc(cfg.name)}` : 'Play the songs already on this phone',
        `<button class="btn sm pri" data-s="phoneAllow">${st === 'blocked' ? 'Open settings' : 'Allow'}</button>`);
    }
    const when = Ph.scanning ? 'scanning…' : Ph.lastScan ? 'scanned ' + ago(Ph.lastScan) : 'not scanned yet';
    return head(`${plural(Ph.count(), 'song')} on this phone · ${when}${hidden ? ` · ${hidden} hidden` : ''}`, `<button class="btn sm" data-s="phoneScan">${svg('refresh')}Scan now</button>`) +
      sw('phoneAutoScan', S.settings.phoneAutoScan !== false, 'Auto-scan on launch', 'Picks up songs added to or removed from this phone') +
      (hidden ? `<div class="menu"><button data-s="phoneUnhide">${svg('history')}<span>Show hidden phone songs again<small>${plural(hidden, 'song')} hidden from your library</small></span></button></div>` : '');
  }

  async function phoneScan(opts) {
    opts = opts || {};
    if (!Ph.supported()) return null;
    if (Ph.permission() !== 'granted') { if (!opts.quiet) phoneAllow(); return null; }
    if (!opts.quiet) toast('Looking for music on this phone…', 15000);
    if (!L.songs.size) render();
    try {
      const r = await Ph.scan();
      if (!r) return null;
      if (!opts.quiet || r.added || r.removed) {
        const parts = [];
        if (r.added) parts.push(`Added ${plural(r.added, 'song')} from this phone`);
        if (r.removed) parts.push(`${plural(r.removed, 'song')} no longer on the phone`);
        toast(parts.join(' · ') || `${plural(r.total, 'song')} on this phone · up to date`);
      }
      render(); syncMini();
      return r;
    } catch (e) {
      if (!opts.quiet) toast(e && e.message === 'permission' ? 'Music access is off' : 'Couldn’t read the music on this phone');
      render();
      return null;
    }
  }

  async function phoneAllow() {
    const st = Ph.permission();
    if (st === 'unsupported') return;
    if (st === 'granted') { await phoneScan(); return; }
    if (st === 'blocked') {
      if (await confirmDlg('Music access is off', `Turn on “Music and audio” for ${cfg.name} in its app settings, then come back.`, 'Open settings')) Ph.openSettings();
      return;
    }
    const res = await Ph.request();
    if (res === 'granted') {
      S.settings.phoneAutoScan = true; DB.kvSet('settings', S.settings);
      Ph.watch(true);
      await phoneScan();
    } else {
      toast(res === 'blocked' ? 'Music access is off. You can turn it on in Settings.' : 'No problem. You can turn this on in Settings anytime.', 3500);
      render();
    }
  }

  async function phoneFirstRun() {
    if (Ph.permission() !== 'prompt' || await DB.kvGet('phoneAsked', false)) return;
    await DB.kvSet('phoneAsked', true);
    const v = await dialog('Play the music on your phone?', `<div class="phero">${svg('phoneMusic')}</div>
      <p>${esc(cfg.name)} can list the songs already on this phone and play them right where they are. Nothing is copied or uploaded, and new songs show up by themselves.</p>`,
      [{ label: 'Not now', value: false }, { label: 'Allow access', value: true, cls: 'pri' }]);
    if (v) await phoneAllow();
  }

  async function phoneBoot() {
    if (!Ph.supported()) return;
    await Ph.init();
    const st = Ph.permission();
    if (st === 'granted') {
      const auto = S.settings.phoneAutoScan !== false;
      Ph.watch(auto);
      if (auto || !Ph.lastScan) phoneScan({ quiet: true });
    } else {
      if (Ph.count()) await Ph.forget();
      await phoneFirstRun();
    }
  }
  /* the phone's music changed while the app runs (MediaStore observer) */
  function phoneChanged() {
    if (Ph.permission() === 'granted' && S.settings.phoneAutoScan !== false) phoneScan({ quiet: true });
  }
  /* back from the system settings: access may have been given or taken away */
  function phoneResume(perm) {
    if (!Ph.supported()) return;
    if (perm === 'granted') { if (!Ph.scanning && S.settings.phoneAutoScan !== false && (!Ph.count() || Date.now() - Ph.lastScan > 60000)) { Ph.watch(true); phoneScan({ quiet: true }); } }
    else if (Ph.count()) Ph.forget().then(() => { render(); syncMini(); });
  }
  Ph.on((t) => { if ((t === 'scan' || t === 'scanned') && !L.songs.size && !S.stack.length && S.tab === 'songs') render(); });

  /* ============ output device pill (Now Playing + mini player) ============ */
  function paintOutput() {
    const o = Out.current, btn = $('#npOut'), mo = $('#mOut');
    if (!o) { btn.hidden = true; mo.hidden = true; return; }
    btn.hidden = false;
    I.set($('svg', btn), Out.icon(o));
    $('span', btn).textContent = Out.label(o);
    btn.classList.toggle('static', !Out.canSwitch());
    btn.setAttribute('aria-label', Out.label(o) + (Out.canSwitch() ? '. Choose where to play' : ''));
    btn.dataset.type = o.type;
    /* the mini player names only an external output; "Phone speaker" there is just noise */
    const show = o.type !== 'speaker';
    mo.hidden = !show;
    mo.innerHTML = show ? svg(Out.icon(o)) + '<em>' + esc(o.name) + '</em>' : '';
  }
  Out.on((o, prev) => {
    paintOutput();
    const playing = R.active() ? !R.audio.paused : (P.current && !P.au.paused);
    if (prev && o && playing && Out.native) toast(Out.label(o));
  });

  window.TempoApp = { S, render, go, back, openNP, closeNP, toast, openWrapped, settingsSheet, eqSheet, queueSheet, doBackup, doRestore, addSongs, isAndroid, phoneScan, phoneAllow, phoneChanged, phoneResume, paintOutput, ready: null };
  window.TempoApp.ready = boot().catch(e => { console.error(e); view.innerHTML = `<div class="empty glass"><h2>Couldn’t open your library</h2><p>${esc(e.message || e)}</p></div>`; });
})();
