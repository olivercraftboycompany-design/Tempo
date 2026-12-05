/* Playback engine: queue, shuffle, repeat, seek, A-B loop, sleep timer,
   10-band EQ + loudness leveling (Web Audio), Media Session, listen stats. */
(function () {
  'use strict';
  const L = window.TempoLibrary, DB = window.TempoDB;
  const au = new Audio();
  au.preload = 'auto';
  au.id = 'tempoAudio';
  au.setAttribute('playsinline', '');
  document.addEventListener('DOMContentLoaded', () => document.body.appendChild(au));

  const listeners = new Set();
  const P = {
    au, queue: [], index: -1, shuffle: false, repeat: 'off', order: null,
    current: null, ab: { a: null, b: null }, sleep: { until: 0, endOfTrack: false, timer: null },
    on(fn) { listeners.add(fn); return () => listeners.delete(fn); }
  };
  function emit(type) { listeners.forEach(fn => { try { fn(type, P); } catch (e) { console.error(e); } }); }
  P.emit = emit;

  /* ---------------- Web Audio: EQ + leveling ---------------- */
  const BANDS = [31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];
  const PRESETS = {
    Flat: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    'Bass boost': [6, 5, 4, 2, 0, 0, 0, 0, 0, 0],
    'Treble boost': [0, 0, 0, 0, 0, 1, 2, 4, 5, 6],
    Vocal: [-2, -2, -1, 1, 3, 4, 3, 1, 0, -1],
    Rock: [4, 3, 2, 0, -1, -1, 1, 2, 3, 4],
    Pop: [-1, 0, 2, 3, 4, 3, 1, 0, -1, -1],
    Jazz: [3, 2, 1, 2, -1, -1, 0, 1, 2, 3],
    Classical: [4, 3, 2, 1, -1, -1, 0, 2, 3, 4],
    Electronic: [5, 4, 1, 0, -2, 1, 0, 1, 4, 5],
    'Late night': [3, 2, 1, 0, 0, 0, -1, -2, -3, -4]
  };
  const EQ = { enabled: false, gains: PRESETS.Flat.slice(), preamp: 0, preset: 'Flat', leveling: false };
  P.EQ = EQ; P.BANDS = BANDS; P.PRESETS = PRESETS;
  let ctx = null, nodes = null;

  function buildGraph() {
    if (ctx) return;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    ctx = new AC();
    const src = ctx.createMediaElementSource(au);
    const pre = ctx.createGain();
    const filters = BANDS.map((f, i) => {
      const b = ctx.createBiquadFilter();
      b.type = i === 0 ? 'lowshelf' : i === BANDS.length - 1 ? 'highshelf' : 'peaking';
      b.frequency.value = f; b.Q.value = 1.1; b.gain.value = 0;
      return b;
    });
    const comp = ctx.createDynamicsCompressor();
    const makeup = ctx.createGain();
    let last = src.connect(pre);
    filters.forEach(f => { last = last.connect(f); });
    last.connect(comp).connect(makeup).connect(ctx.destination);
    nodes = { pre, filters, comp, makeup };
    applyEQ();
  }
  function applyEQ() {
    if (!nodes) return;
    const t = ctx.currentTime;
    nodes.filters.forEach((f, i) => f.gain.setTargetAtTime(EQ.enabled ? EQ.gains[i] : 0, t, 0.02));
    nodes.pre.gain.setTargetAtTime(EQ.enabled ? Math.pow(10, EQ.preamp / 20) : 1, t, 0.02);
    const c = nodes.comp;
    if (EQ.leveling) {
      c.threshold.value = -26; c.knee.value = 12; c.ratio.value = 4; c.attack.value = 0.01; c.release.value = 0.3;
      nodes.makeup.gain.setTargetAtTime(Math.pow(10, 6 / 20), t, 0.05);
    } else {
      c.threshold.value = 0; c.knee.value = 0; c.ratio.value = 1;
      nodes.makeup.gain.setTargetAtTime(1, t, 0.05);
    }
  }
  P.setEQ = function (patch) {
    Object.assign(EQ, patch);
    if ((EQ.enabled || EQ.leveling) && !ctx) buildGraph();
    applyEQ();
    if (ctx && ctx.state === 'suspended' && !au.paused) ctx.resume();
    DB.kvSet('eq', { enabled: EQ.enabled, gains: EQ.gains, preamp: EQ.preamp, preset: EQ.preset, leveling: EQ.leveling });
    emit('eq');
  };
  P.eqActive = () => !!nodes;

  /* ---------------- queue ---------------- */
  const song = (id) => L.songs.get(id);
  let objUrl = null, loadToken = 0;

  async function loadIndex(i, autoplay, startAt) {
    if (i < 0 || i >= P.queue.length) return false;
    flushListen();
    P.index = i;
    const id = P.queue[i];
    const s = song(id);
    if (!s) { P.queue.splice(i, 1); return loadIndex(Math.min(i, P.queue.length - 1), autoplay); }
    const tok = ++loadToken;
    let src;
    if (s.source === 'phone') {
      /* music on the phone streams from the app's /media/ path (Range requests, nothing copied) */
      src = window.TempoPhone ? window.TempoPhone.urlFor(s) : '';
      if (!src) { emit('error'); return false; }
      if (objUrl) { URL.revokeObjectURL(objUrl); objUrl = null; }
    } else {
      const blob = await L.getAudioBlob(id);
      if (tok !== loadToken) return false;
      if (!blob) { emit('error'); return false; }
      if (objUrl) URL.revokeObjectURL(objUrl);
      objUrl = src = URL.createObjectURL(blob);
    }
    P.current = s;
    P.ab = { a: null, b: null };
    au.src = src;
    if (startAt) { const set = () => { au.currentTime = startAt; au.removeEventListener('loadedmetadata', set); }; au.addEventListener('loadedmetadata', set); }
    listen.id = id; listen.ms = 0;
    emit('track');
    updateMediaSession();
    if (autoplay) await P.play();
    saveSession();
    return true;
  }

  P.playList = async function (ids, startIndex, opts) {
    ids = ids.filter(id => L.songs.has(id));
    if (!ids.length) return;
    P.queue = ids.slice();
    P.order = null;
    let idx = Math.max(0, Math.min(startIndex || 0, ids.length - 1));
    if (opts && opts.shuffle) P.shuffle = true;
    if (P.shuffle) {
      const first = opts && opts.shuffle && startIndex === undefined ? ids[Math.floor(Math.random() * ids.length)] : ids[idx];
      shuffleQueue(first); idx = 0;
    }
    emit('queue');
    await loadIndex(idx, true);
  };
  function shuffleQueue(firstId) {
    P.order = P.queue.slice();
    const rest = P.queue.filter(x => x !== firstId);
    for (let i = rest.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [rest[i], rest[j]] = [rest[j], rest[i]]; }
    P.queue = [firstId, ...rest];
  }
  P.toggleShuffle = function () {
    P.shuffle = !P.shuffle;
    const curId = P.queue[P.index];
    if (P.queue.length) {
      if (P.shuffle) { shuffleQueue(curId); P.index = 0; }
      else if (P.order) { P.queue = P.order.filter(id => L.songs.has(id)); P.order = null; P.index = Math.max(0, P.queue.indexOf(curId)); }
    }
    emit('queue'); emit('mode'); saveSession();
  };
  P.cycleRepeat = function () {
    P.repeat = P.repeat === 'off' ? 'all' : P.repeat === 'all' ? 'one' : 'off';
    emit('mode'); saveSession();
  };
  P.playNext = function (ids) {
    ids = [].concat(ids);
    if (!P.queue.length) return P.playList(ids, 0);
    P.queue.splice(P.index + 1, 0, ...ids.filter(id => L.songs.has(id)));
    emit('queue'); saveSession();
  };
  P.enqueue = function (ids) {
    ids = [].concat(ids);
    if (!P.queue.length) return P.playList(ids, 0);
    P.queue.push(...ids.filter(id => L.songs.has(id)));
    emit('queue'); saveSession();
  };
  P.removeAt = function (i) {
    if (i === P.index) return;
    P.queue.splice(i, 1);
    if (i < P.index) P.index--;
    emit('queue'); saveSession();
  };
  P.move = function (from, to) {
    if (to < 0 || to >= P.queue.length) return;
    const [x] = P.queue.splice(from, 1);
    P.queue.splice(to, 0, x);
    if (P.index === from) P.index = to;
    else if (from < P.index && to >= P.index) P.index--;
    else if (from > P.index && to <= P.index) P.index++;
    emit('queue'); saveSession();
  };
  P.jump = (i) => loadIndex(i, true);
  P.clearQueue = function () {
    const cur = P.queue[P.index];
    P.queue = cur ? [cur] : []; P.index = cur ? 0 : -1; P.order = null;
    emit('queue'); saveSession();
  };
  P.dropSongs = function (ids) {
    const curId = P.queue[P.index];
    P.queue = P.queue.filter(x => !ids.includes(x));
    if (ids.includes(curId)) { au.pause(); au.removeAttribute('src'); P.current = null; P.index = -1; emit('track'); }
    else P.index = P.queue.indexOf(curId);
    emit('queue'); saveSession();
  };

  /* ---------------- transport ---------------- */
  P.play = async function () {
    if (!P.current && P.queue.length) return loadIndex(Math.max(0, P.index), true);
    if (window.TempoRadio && window.TempoRadio.stop) window.TempoRadio.stop(true);
    try {
      if (ctx && ctx.state === 'suspended') await ctx.resume();
      au.volume = 1;
      await au.play();
    } catch (e) { if (e && e.name !== 'AbortError') console.warn('play failed', e); }
  };
  P.pause = () => au.pause();
  P.toggle = () => (au.paused ? P.play() : P.pause());
  P.next = function (auto) {
    if (!P.queue.length) return;
    if (auto && P.repeat === 'one') { au.currentTime = 0; return P.play(); }
    if (P.index + 1 < P.queue.length) return loadIndex(P.index + 1, true);
    if (P.repeat === 'all' || !auto) return loadIndex(0, true);
    flushListen(); au.pause(); au.currentTime = 0; emit('state');
  };
  P.prev = function () {
    if (au.currentTime > 4 || P.index <= 0) { au.currentTime = 0; return; }
    return loadIndex(P.index - 1, true);
  };
  P.seek = (t) => { if (isFinite(au.duration)) au.currentTime = Math.max(0, Math.min(au.duration - 0.05, t)); };
  P.skip = (d) => P.seek(au.currentTime + d);
  P.duration = () => (isFinite(au.duration) && au.duration > 0 ? au.duration : (P.current && P.current.duration) || 0);

  /* ---------------- A-B loop ---------------- */
  P.cycleAB = function () {
    const t = au.currentTime;
    if (P.ab.a === null) P.ab = { a: t, b: null };
    else if (P.ab.b === null) { if (t > P.ab.a + 0.5) P.ab.b = t; else P.ab = { a: null, b: null }; }
    else P.ab = { a: null, b: null };
    emit('ab');
    return P.ab;
  };
  function checkAB() {
    if (P.ab.a !== null && P.ab.b !== null && au.currentTime >= P.ab.b) au.currentTime = P.ab.a;
  }

  /* ---------------- sleep timer ---------------- */
  P.setSleep = function (minutes, endOfTrack) {
    clearInterval(P.sleep.timer);
    P.sleep = { until: minutes ? Date.now() + minutes * 60000 : 0, endOfTrack: !!endOfTrack, timer: null };
    if (minutes) {
      P.sleep.timer = setInterval(() => {
        const left = P.sleep.until - Date.now();
        if (left <= 0) { au.pause(); au.volume = 1; if (window.TempoRadio) window.TempoRadio.stop(); P.setSleep(0); }
        else if (left < 10000) au.volume = Math.max(0.05, left / 10000);
        emit('sleep');
      }, 1000);
    }
    emit('sleep');
  };
  P.sleepLeft = () => (P.sleep.until ? Math.max(0, P.sleep.until - Date.now()) : 0);

  /* ---------------- listen stats ---------------- */
  const listen = { id: null, ms: 0, lastT: null };
  function flushListen() {
    if (!listen.id || listen.ms < 1000) { listen.ms = 0; return; }
    const s = song(listen.id);
    const dur = s ? (s.duration || P.duration()) : 0;
    const counted = listen.ms >= Math.min(30000, (dur || 60) * 500);
    L.recordListen(listen.id, listen.ms, counted);
    listen.ms = 0;
  }
  P.flushListen = flushListen;
  au.addEventListener('timeupdate', () => {
    const t = au.currentTime;
    if (!au.paused && listen.lastT !== null) {
      const d = t - listen.lastT;
      if (d > 0 && d < 2) listen.ms += d * 1000 / (au.playbackRate || 1);
    }
    listen.lastT = t;
    checkAB();
    emit('time');
  });
  au.addEventListener('seeking', () => { listen.lastT = null; });
  au.addEventListener('play', () => { listen.lastT = au.currentTime; emit('state'); updatePosition(); });
  au.addEventListener('pause', () => { emit('state'); updatePosition(); saveSession(); });
  au.addEventListener('loadedmetadata', () => {
    const s = P.current;
    if (s && (!s.duration || Math.abs(s.duration - au.duration) > 1) && isFinite(au.duration)) { s.duration = au.duration; L.update(s); }
    emit('time'); updatePosition();
  });
  au.addEventListener('ended', () => {
    flushListen();
    if (P.sleep.endOfTrack) { P.setSleep(0); emit('state'); return; }
    P.next(true);
  });
  au.addEventListener('error', () => { if (au.src) emit('error'); });
  window.addEventListener('pagehide', () => { flushListen(); saveSession(true); });
  document.addEventListener('visibilitychange', () => { if (document.hidden) saveSession(true); });

  /* ---------------- Media Session ---------------- */
  async function updateMediaSession() {
    const s = P.current;
    if (!s || !('mediaSession' in navigator)) return;
    let art = [];
    try { const u = await L.coverUrl(s); if (u) art = [{ src: u, sizes: '512x512' }]; } catch (e) { }
    try {
      navigator.mediaSession.metadata = new MediaMetadata({ title: s.title, artist: s.artist, album: s.album || '', artwork: art });
    } catch (e) { }
  }
  function updatePosition() {
    if (!('mediaSession' in navigator)) return;
    try {
      navigator.mediaSession.playbackState = au.paused ? 'paused' : 'playing';
      const d = P.duration();
      if (d && navigator.mediaSession.setPositionState) navigator.mediaSession.setPositionState({ duration: d, position: Math.min(d, au.currentTime || 0), playbackRate: au.playbackRate || 1 });
    } catch (e) { }
  }
  if ('mediaSession' in navigator) {
    const h = {
      play: () => P.play(), pause: () => P.pause(), stop: () => P.pause(),
      previoustrack: () => P.prev(), nexttrack: () => P.next(),
      seekbackward: (d) => P.skip(-((d && d.seekOffset) || 10)),
      seekforward: (d) => P.skip((d && d.seekOffset) || 10),
      seekto: (d) => { if (d && isFinite(d.seekTime)) P.seek(d.seekTime); }
    };
    Object.entries(h).forEach(([k, fn]) => { try { navigator.mediaSession.setActionHandler(k, fn); } catch (e) { } });
  }
  P.refreshMediaSession = updateMediaSession;

  /* ---------------- session persistence ---------------- */
  let saveT = 0;
  function saveSession(now) {
    const doSave = () => DB.kvSet('session', { queue: P.queue, index: P.index, shuffle: P.shuffle, repeat: P.repeat, order: P.order, t: au.currentTime || 0 });
    clearTimeout(saveT);
    if (now) doSave(); else saveT = setTimeout(doSave, 800);
  }
  P.restore = async function () {
    const eq = await DB.kvGet('eq', null);
    if (eq) Object.assign(EQ, eq);
    if (EQ.enabled || EQ.leveling) {
      /* The AudioContext needs a user gesture; build it on the first one. */
      const once = () => { buildGraph(); applyEQ(); };
      document.addEventListener('pointerdown', once, { once: true, capture: true });
    }
    const s = await DB.kvGet('session', null);
    if (s && s.queue && s.queue.length) {
      P.queue = s.queue.filter(id => L.songs.has(id));
      P.shuffle = !!s.shuffle; P.repeat = s.repeat || 'off'; P.order = s.order || null;
      const curId = s.queue[s.index];
      const i = P.queue.indexOf(curId);
      if (i >= 0) await loadIndex(i, false, s.t || 0);
      emit('queue'); emit('mode');
    }
  };
  setInterval(() => { if (!au.paused) saveSession(); }, 15000);

  window.TempoPlayer = P;
})();
