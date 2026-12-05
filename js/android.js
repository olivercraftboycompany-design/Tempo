/* Bridge between the web player and the Android wrapper (window.TempoNative).
   Does nothing in a normal browser. Native -> web calls arrive on window.TempoAndroid. */
(function () {
  'use strict';
  const N = window.TempoNative;
  const A = {
    /* called by native */
    cmd(action, arg) {
      const P = window.TempoPlayer, R = window.TempoRadio;
      const radio = R && R.active();
      switch (action) {
        case 'play': radio ? (R.audio.paused && R.toggle()) : P.play(); break;
        case 'pause': radio ? (!R.audio.paused && R.toggle()) : P.pause(); break;
        case 'toggle': radio ? R.toggle() : P.toggle(); break;
        case 'next': if (!radio) P.next(); break;
        case 'prev': if (!radio) P.prev(); break;
        case 'stop': radio ? R.stop() : P.pause(); break;
        case 'seek': if (!radio) P.seek((+arg || 0) / 1000); break;
        case 'back10': if (!radio) P.skip(-10); break;
        case 'fwd10': if (!radio) P.skip(10); break;
      }
      return true;
    },
    back() { return window.TempoApp ? window.TempoApp.back() : false; },
    /* music on the phone */
    onMusicPermission(state) { if (window.TempoPhone) window.TempoPhone._perm(state); },
    onDeviceScan(ok, x) { if (window.TempoPhone) window.TempoPhone._scanDone(!!ok, x); },
    onMusicChanged() { if (window.TempoApp && window.TempoApp.phoneChanged) window.TempoApp.phoneChanged(); },
    onResume(perm) { if (window.TempoApp && window.TempoApp.phoneResume) window.TempoApp.phoneResume(perm); },
    /* output device: {type, name, generic} */
    onOutput(o) { if (window.TempoOutput) window.TempoOutput.set(typeof o === 'string' ? JSON.parse(o) : o, true); },
    insets(t, b, l, r) {
      const s = document.documentElement.style;
      s.setProperty('--sat', t + 'px'); s.setProperty('--sab', b + 'px');
      s.setProperty('--sal', l + 'px'); s.setProperty('--sar', r + 'px');
    },
    /* save a Blob through the system "save as" picker, in base64 chunks */
    saveBlob(blob, name, mime) {
      if (!N) return Promise.resolve(false);
      return new Promise((resolve) => {
        A._saveReady = async (ok) => {
          A._saveReady = null;
          if (!ok) return resolve(false);
          try {
            const CH = 384 * 1024; /* multiple of 3 so base64 chunks concatenate cleanly */
            for (let off = 0; off < blob.size; off += CH) {
              const buf = new Uint8Array(await blob.slice(off, off + CH).arrayBuffer());
              let bin = '';
              for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000));
              if (!N.saveChunk(btoa(bin))) throw new Error('write failed');
            }
            resolve(!!N.saveEnd());
          } catch (e) { try { N.saveEnd(); } catch (x) { } resolve(false); }
        };
        N.saveBegin(name, mime || 'application/octet-stream');
      });
    }
  };
  window.TempoAndroid = N ? A : null;
  if (!N) return;

  document.documentElement.classList.add('android');
  const P = window.TempoPlayer, R = window.TempoRadio, L = window.TempoLibrary;
  const ms = (x) => (isFinite(x) && x > 0 ? Math.round(x * 1000) : -1);

  function sendState() {
    try {
      if (R.active()) { N.setState(!R.audio.paused || R.waiting, 0, -1); return; }
      if (!P.current) { N.setState(false, 0, -1); return; }
      N.setState(!P.au.paused && !P.au.ended, Math.round((P.au.currentTime || 0) * 1000), ms(P.duration()));
    } catch (e) { }
  }
  let lastArtKey = null;
  function sendArtFromUrl(key, url, contain) {
    if (key === lastArtKey) return;
    lastArtKey = key;
    if (!url) { N.setArt(''); return; }
    const img = new Image();
    if (/^https?:/i.test(url)) img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const size = 512, c = document.createElement('canvas'); c.width = c.height = size;
        const g = c.getContext('2d');
        g.fillStyle = '#16171d'; g.fillRect(0, 0, size, size);
        const r = contain ? Math.min(size / img.naturalWidth, size / img.naturalHeight) : Math.max(size / img.naturalWidth, size / img.naturalHeight);
        const w = img.naturalWidth * r, h = img.naturalHeight * r;
        g.drawImage(img, (size - w) / 2, (size - h) / 2, w, h);
        if (lastArtKey === key) N.setArt(c.toDataURL('image/jpeg', 0.85).split(',')[1]);
      } catch (e) { N.setArt(''); }
    };
    img.onerror = () => N.setArt('');
    img.src = url;
  }
  async function sendMeta() {
    try {
      if (R.active()) {
        const st = R.station;
        N.setMetadata(st.name || 'Radio', [st.state, st.country].filter(Boolean).join(', ') || 'Live radio', window.TEMPO_CONFIG.name + ' Radio', -1);
        sendArtFromUrl('radio:' + st.id, st.logo && /^https:/i.test(st.logo) ? st.logo : '', true);
      } else if (P.current) {
        const s = P.current;
        N.setMetadata(s.title, s.artist, s.album || '', ms(P.duration()));
        const url = await L.coverUrl(s);
        sendArtFromUrl('song:' + (s.coverId || s.id), url, false);
      } else N.stop();
    } catch (e) { }
    sendState();
  }

  ['play', 'playing', 'pause', 'seeked', 'loadedmetadata', 'ended', 'emptied'].forEach(ev => P.au.addEventListener(ev, sendState));
  let lastTick = 0;
  P.au.addEventListener('timeupdate', () => { if (Date.now() - lastTick > 5000) { lastTick = Date.now(); sendState(); } });
  P.on((t) => { if (t === 'track') sendMeta(); });
  L.on((w) => { if (w === 'covers') { lastArtKey = null; sendMeta(); } });
  R.on((t) => { if (t === 'station') { if (R.active()) sendMeta(); else if (P.current) { lastArtKey = null; sendMeta(); } else N.stop(); } else sendState(); });
  ['playing', 'pause', 'waiting'].forEach(ev => R.audio.addEventListener(ev, sendState));

  window.addEventListener('tempo-ready', () => { try { N.ready(); } catch (e) { } if (P.current) sendMeta(); });
})();
