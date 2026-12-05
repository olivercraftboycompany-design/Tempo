/* Wavy seek bar on a canvas: the played part is a moving sine wave while playing,
   flattens out when paused; the rest is a flat track. Shows A-B loop markers. */
(function () {
  'use strict';
  function SeekBar(canvas, opts) {
    const g = canvas.getContext('2d');
    const st = { pos: 0, dur: 0, playing: false, amp: 0, phase: 0, drag: null, a: null, b: null, raf: 0, visible: false, last: 0 };
    let w = 0, h = 0, dpr = 1, accent = '#b8a6ff';

    function resize() {
      dpr = window.devicePixelRatio || 1;
      const r = canvas.getBoundingClientRect();
      w = r.width; h = r.height;
      canvas.width = Math.max(1, Math.round(w * dpr)); canvas.height = Math.max(1, Math.round(h * dpr));
      draw();
    }
    function frac() {
      const p = st.drag !== null ? st.drag : st.pos;
      return st.dur > 0 ? Math.max(0, Math.min(1, p / st.dur)) : 0;
    }
    function draw() {
      if (!w) return;
      accent = getComputedStyle(canvas).getPropertyValue('--accent').trim() || accent;
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, w, h);
      const pad = 10, cy = h / 2, x0 = pad, x1 = w - pad, span = x1 - x0;
      const xp = x0 + span * frac();
      g.lineCap = 'round';
      /* remaining track */
      g.strokeStyle = 'rgba(255,255,255,.18)'; g.lineWidth = 4;
      g.beginPath(); g.moveTo(Math.min(x1, xp + 8), cy); g.lineTo(x1, cy); g.stroke();
      /* played: wave */
      g.strokeStyle = accent; g.lineWidth = 4;
      g.beginPath();
      const amp = st.amp * 4, wl = 26;
      for (let x = x0; x <= xp - 6; x += 1.5) {
        const fade = Math.min(1, (x - x0) / 12, (xp - 6 - x) / 12 + 0.25);
        const y = cy + Math.sin((x - x0) / wl * Math.PI * 2 + st.phase) * amp * Math.max(0, fade);
        if (x === x0) g.moveTo(x, y); else g.lineTo(x, y);
      }
      if (xp - 6 > x0) g.stroke();
      /* A-B markers */
      if (st.dur > 0) [['a', st.a], ['b', st.b]].forEach(([k, t]) => {
        if (t === null || t === undefined) return;
        const x = x0 + span * Math.min(1, t / st.dur);
        g.fillStyle = 'rgba(255,255,255,.85)';
        g.fillRect(x - 1, cy - 11, 2, 22);
        g.font = '600 9px system-ui,sans-serif'; g.textAlign = 'center';
        g.fillText(k.toUpperCase(), x, cy - 13);
      });
      /* thumb */
      g.fillStyle = '#fff';
      const th = st.drag !== null ? 24 : 18;
      roundRect(xp - 2.5, cy - th / 2, 5, th, 2.5); g.fill();
    }
    function roundRect(x, y, ww, hh, r) {
      g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + ww, y, x + ww, y + hh, r); g.arcTo(x + ww, y + hh, x, y + hh, r);
      g.arcTo(x, y + hh, x, y, r); g.arcTo(x, y, x + ww, y, r); g.closePath();
    }
    function loop(t) {
      st.raf = 0;
      if (!st.visible) return;
      const dt = st.last ? Math.min(50, t - st.last) : 16; st.last = t;
      const target = st.playing ? 1 : 0;
      st.amp += (target - st.amp) * Math.min(1, dt / 180);
      if (st.playing) st.phase -= dt / 1000 * 4.2;
      draw();
      if (st.playing || Math.abs(st.amp - target) > 0.01 || st.drag !== null) st.raf = requestAnimationFrame(loop);
    }
    function kick() { if (st.visible && !st.raf) { st.last = 0; st.raf = requestAnimationFrame(loop); } }

    function tFromEvent(e) {
      const r = canvas.getBoundingClientRect();
      const f = Math.max(0, Math.min(1, (e.clientX - r.left - 10) / (r.width - 20)));
      return f * st.dur;
    }
    canvas.addEventListener('pointerdown', (e) => {
      if (!st.dur) return;
      canvas.setPointerCapture(e.pointerId);
      st.drag = tFromEvent(e); kick(); draw();
      if (opts.onScrub) opts.onScrub(st.drag);
    });
    canvas.addEventListener('pointermove', (e) => {
      if (st.drag === null) return;
      st.drag = tFromEvent(e); draw();
      if (opts.onScrub) opts.onScrub(st.drag);
    });
    const end = (e) => {
      if (st.drag === null) return;
      const t = st.drag; st.drag = null; st.pos = t; draw();
      if (opts.onSeek) opts.onSeek(t);
    };
    canvas.addEventListener('pointerup', end);
    canvas.addEventListener('pointercancel', () => { st.drag = null; draw(); });
    canvas.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowRight') { opts.onSeek(Math.min(st.dur, st.pos + 5)); e.preventDefault(); }
      if (e.key === 'ArrowLeft') { opts.onSeek(Math.max(0, st.pos - 5)); e.preventDefault(); }
    });
    window.addEventListener('resize', resize);

    return {
      update(pos, dur, playing) {
        st.pos = pos || 0; st.dur = dur || 0; st.playing = !!playing;
        canvas.setAttribute('aria-valuemax', String(Math.round(st.dur)));
        canvas.setAttribute('aria-valuenow', String(Math.round(st.pos)));
        if (st.playing) kick(); else if (!st.raf) draw();
        if (!st.playing) kick();
      },
      setAB(a, b) { st.a = a; st.b = b; draw(); },
      setVisible(v) { st.visible = v; if (v) { resize(); kick(); } },
      resize, isDragging: () => st.drag !== null
    };
  }
  window.TempoSeekBar = SeekBar;
})();
