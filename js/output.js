/* Which output the music plays on: "Galaxy Buds2 Pro", "Wired headphones", "Phone speaker".
   In the Android app the native side pushes changes live (TempoAndroid.onOutput). In a browser it
   only uses an audio-output label the page is already allowed to see (enumerateDevices gives
   labels only after a media permission); otherwise it shows nothing. */
(function () {
  'use strict';
  const listeners = new Set();
  const TYPES = ['bluetooth', 'hearing_aid', 'wired', 'usb', 'hdmi', 'speaker', 'other'];
  const ICON = { bluetooth: 'bluetooth', hearing_aid: 'hearing', wired: 'headphones', usb: 'usb', hdmi: 'tv', speaker: 'speaker', other: 'speaker' };
  const O = {
    current: null, native: false,
    on(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    icon: (o) => ICON[(o || O.current || {}).type] || 'speaker',
    /* "Playing on Galaxy Buds2 Pro" / "Phone speaker" */
    label(o) {
      o = o || O.current;
      if (!o) return '';
      return o.type === 'speaker' ? (O.native ? 'Phone speaker' : 'Playing on ' + o.name) : 'Playing on ' + o.name;
    },
    canSwitch: () => O.native
  };

  function clean(o) {
    if (!o || typeof o !== 'object') return null;
    const type = TYPES.includes(o.type) ? o.type : 'other';
    const name = String(o.name || '').trim() || { bluetooth: 'Bluetooth device', hearing_aid: 'Hearing aid', wired: 'Wired headphones', usb: 'USB audio', hdmi: 'HDMI', speaker: 'Phone speaker' }[type] || 'Speaker';
    return { type, name, generic: !!o.generic };
  }

  O.set = function (o, fromNative) {
    if (fromNative) O.native = true;
    const prev = O.current, next = clean(o);
    O.current = next;
    const changed = JSON.stringify(prev) !== JSON.stringify(next);
    if (changed) listeners.forEach(fn => { try { fn(next, prev); } catch (e) { console.error(e); } });
  };

  O.openSwitcher = function () {
    const N = window.TempoNative;
    if (!O.native || !N) return false;
    try { N.openOutputSwitcher(); return true; } catch (e) { return false; }
  };

  /* ---------- Android: first value straight from the bridge ---------- */
  function initNative() {
    const N = window.TempoNative;
    if (!N || typeof N.outputDevice !== 'function') return false;
    let raw;
    try { raw = N.outputDevice(); } catch (e) { return false; }
    if (typeof raw !== 'string') return false; /* an older wrapper without the output feature */
    O.native = true;
    try { const o = JSON.parse(raw); if (o && o.type) O.set(o, true); } catch (e) { }
    return true;
  }

  /* ---------- browser: only an already-visible output label ---------- */
  function guessType(label) {
    if (/bluetooth|airpods|buds|beats|wh-|wf-|jabra|bose|sony|headset/i.test(label)) return 'bluetooth';
    if (/headphone|headset|earphone/i.test(label)) return 'wired';
    if (/usb/i.test(label)) return 'usb';
    if (/hdmi|display|tv/i.test(label)) return 'hdmi';
    return 'other';
  }
  async function readWeb() {
    try {
      const devs = await navigator.mediaDevices.enumerateDevices();
      const outs = devs.filter(d => d.kind === 'audiooutput' && d.label);
      if (!outs.length) { O.set(null); return; }
      const def = outs.find(d => d.deviceId === 'default') || outs[0];
      const name = def.label.replace(/^(default|communications)\s*-\s*/i, '').replace(/\s*\([0-9a-f]{4}:[0-9a-f]{4}\)\s*$/i, '').trim();
      if (!name) { O.set(null); return; }
      O.set({ type: guessType(name), name });
    } catch (e) { O.set(null); }
  }
  function initWeb() {
    const md = navigator.mediaDevices;
    if (!md || typeof md.enumerateDevices !== 'function') return;
    readWeb();
    try { md.addEventListener('devicechange', readWeb); } catch (e) { }
  }

  O.init = function () { if (!initNative()) initWeb(); };
  window.TempoOutput = O;
})();
