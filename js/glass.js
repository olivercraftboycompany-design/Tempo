/* Tempo Liquid Glass.
   Each live glass surface gets its own SVG filter, built for that surface's exact size and corner radii:
   a displacement map that bends the backdrop inward at the rounded rim (zero bend in the middle), the red and
   blue channels bent by slightly different amounts (a faint chromatic fringe), and a specular rim highlight lit
   from the top left. The filter is used as backdrop-filter:url(#id) where the engine can draw it (Chromium,
   incl. Android WebView); elsewhere (Safari, Firefox) the CSS falls back to blur + saturate + the CSS rim.
   Looks only: the one stored value is settings.glass (on by default), handled by app.js. */
(function () {
  'use strict';
  const H = document.documentElement;
  const NS = 'http://www.w3.org/2000/svg', XL = 'http://www.w3.org/1999/xlink';
  const ua = navigator.userAgent;
  const supports = (p, v) => !!(window.CSS && CSS.supports && CSS.supports(p, v));
  /* Chromium is the only engine that draws SVG filters inside backdrop-filter; Safari/Firefox parse url() but don't. */
  const SVG_OK = supports('backdrop-filter', 'url(#a)') && /Chrome\/\d/.test(ua) && !/Firefox|FxiOS|CriOS|EdgiOS|OPiOS/.test(ua);
  const BF_OK = supports('backdrop-filter', 'blur(2px)') || supports('-webkit-backdrop-filter', 'blur(2px)');
  const ANDROID = /Android/.test(ua) || !!window.TempoNative;
  const MAX_LIVE = 6;                 /* refracting surfaces at once; the rest keep the blur fallback */
  const MAP_RES = 480;                /* longest side of a generated map, px (feImage scales it up smoothly) */

  /* Surfaces in priority order. ctx: 'ov' = sheets/dialogs (always on top), 'np' = only while Now Playing is open,
     'base' = only while Now Playing / Wrapped are closed. depth scales how far the rim bends light. */
  const SURF = [
    { sel: '#layer .sheet, #layer .dialog', ctx: 'ov', depth: 0.8, last: 2 },
    { sel: '#np .np-ctl', ctx: 'np', depth: 1 },
    { sel: '#np .np-tools', ctx: 'np', depth: 0.9 },
    { sel: '#np .np-head .ib', ctx: 'np', depth: 0.7 },
    { sel: '#mini', ctx: 'base', depth: 1 },
    { sel: '#tabs', ctx: 'base', depth: 1 },
    { sel: '.top .search', ctx: 'base', depth: 0.9 },
    { sel: '.top > .ib', ctx: 'base', depth: 0.7 }
  ];

  const mqMotion = matchMedia('(prefers-reduced-motion: reduce)');
  let enabled = true;
  try { enabled = localStorage.getItem('tempo.glass') !== '0'; } catch (e) { }
  let svg = null, defs = null, seq = 0, raf = 0, built = 0;
  const live = new Map();             /* element -> { id, key, filter } */

  /* ---------- geometry: signed distance to a rounded rect with per-corner radii (inside < 0) ---------- */
  function sdf(px, py, hw, hh, rad) {
    /* rad = [tl, tr, br, bl]; pick the radius of the quadrant the point is in */
    const r = px < 0 ? (py < 0 ? rad[0] : rad[3]) : (py < 0 ? rad[1] : rad[2]);
    const qx = Math.abs(px) - hw + r, qy = Math.abs(py) - hh + r;
    const ox = Math.max(qx, 0), oy = Math.max(qy, 0);
    return Math.min(Math.max(qx, qy), 0) + Math.hypot(ox, oy) - r;
  }

  /* Builds the two maps for a w x h surface: disp (R = x bend, G = y bend, 128 = none) and spec (white, alpha = highlight).
     The bend follows the outward normal of the rim, pointing inward so pixels at the edge sample from further inside,
     like the thick edge of a convex lens. Its strength eases from 1 at the rim to 0 at depth `band`. */
  const mapCache = new Map();
  function makeMaps(w, h, rad, band) {
    const key = [w, h, rad.join(','), band].join('|');
    if (mapCache.has(key)) return mapCache.get(key);
    const s = Math.min(1, MAP_RES / Math.max(w, h));
    const W = Math.max(4, Math.round(w * s)), Hh = Math.max(4, Math.round(h * s));
    const cd = document.createElement('canvas'), cs = document.createElement('canvas');
    cd.width = cs.width = W; cd.height = cs.height = Hh;
    const xd = cd.getContext('2d'), xs = cs.getContext('2d');
    const id = xd.createImageData(W, Hh), is = xs.createImageData(W, Hh), D = id.data, P = is.data;
    const hw = w / 2, hh = h / 2, e = 0.75;
    const lx = -0.6, ly = -0.8;                        /* light from the top left */
    const rimW = Math.max(1.1, 1.4 / s);               /* highlight line width in css px (at least ~1 map pixel) */
    for (let j = 0; j < Hh; j++) {
      const py = (j + 0.5) / s - hh;
      for (let i = 0; i < W; i++) {
        const px = (i + 0.5) / s - hw, o = (j * W + i) * 4;
        const d = -sdf(px, py, hw, hh, rad);          /* depth inside the surface, px */
        let nx = sdf(px + e, py, hw, hh, rad) - sdf(px - e, py, hw, hh, rad);
        let ny = sdf(px, py + e, hw, hh, rad) - sdf(px, py - e, hw, hh, rad);
        const nl = Math.hypot(nx, ny) || 1; nx /= nl; ny /= nl;   /* outward normal */
        const t = Math.min(1, Math.max(0, d / band));
        const u = 1 - t, m = t >= 1 || d < 0 ? 0 : u * u * (3 - 2 * u) * u;  /* smooth, rim-heavy falloff */
        D[o] = 128 - nx * m * 127; D[o + 1] = 128 - ny * m * 127; D[o + 2] = 128; D[o + 3] = 255;
        /* specular: a thin bright line along the rim, brightest where the rim faces the light, plus a faint catch light opposite */
        const facing = nx * lx + ny * ly;
        const lit = Math.max(0, facing) ** 1.5 * 0.85 + Math.max(0, -facing) ** 2 * 0.3 + 0.08;
        const line = d < 0 ? 0 : Math.exp(-d / rimW);
        const glow = d < 0 ? 0 : Math.exp(-d / (band * 0.35)) * Math.max(0, facing) * 0.12;
        P[o] = P[o + 1] = P[o + 2] = 255; P[o + 3] = Math.round(Math.min(1, line * lit + glow) * 255);
      }
    }
    xd.putImageData(id, 0, 0); xs.putImageData(is, 0, 0);
    const out = { disp: cd.toDataURL('image/png'), spec: cs.toDataURL('image/png'), W, H: Hh };
    if (mapCache.size > 40) mapCache.delete(mapCache.keys().next().value);
    mapCache.set(key, out);
    return out;
  }

  const node = (n, a) => { const x = document.createElementNS(NS, n); for (const k in a) x.setAttribute(k, a[k]); return x; };
  const image = (href, w, h, result) => { const im = node('feImage', { x: 0, y: 0, width: w, height: h, preserveAspectRatio: 'none', result }); im.setAttribute('href', href); im.setAttributeNS(XL, 'xlink:href', href); return im; };
  function ensureSvg() {
    if (svg && svg.isConnected) return;
    svg = document.createElementNS(NS, 'svg'); svg.id = 'tempo-glass';
    svg.setAttribute('aria-hidden', 'true'); svg.setAttribute('focusable', 'false');
    svg.style.cssText = 'position:absolute;width:0;height:0;overflow:hidden;pointer-events:none';
    defs = node('defs', {}); svg.appendChild(defs); document.body.appendChild(svg);
  }

  /* the filter: frost -> bend per channel (R most, B least) -> recombine -> saturate -> specular rim on top */
  function buildFilter(id, w, h, rad, depth, frost) {
    const band = Math.max(10, Math.min(Math.min(w, h) * 0.42, 40));
    const scale = band * 1.9 * depth;
    const maps = makeMaps(w, h, rad, Math.round(band));
    const f = node('filter', { id, x: 0, y: 0, width: w, height: h, filterUnits: 'userSpaceOnUse', primitiveUnits: 'userSpaceOnUse', 'color-interpolation-filters': 'sRGB' });
    f.appendChild(image(maps.disp, w, h, 'map'));
    f.appendChild(node('feGaussianBlur', { in: 'SourceGraphic', stdDeviation: frost, edgeMode: 'duplicate', result: 'frost' }));
    const ch = [['r', 1.08, '1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0'],
                ['g', 1.0, '0 0 0 0 0  0 1 0 0 0  0 0 0 0 0  0 0 0 1 0'],
                ['b', 0.9, '0 0 0 0 0  0 0 0 0 0  0 0 1 0 0  0 0 0 1 0']];
    ch.forEach(([c, k, mx]) => {
      f.appendChild(node('feDisplacementMap', { in: 'frost', in2: 'map', scale: (scale * k).toFixed(1), xChannelSelector: 'R', yChannelSelector: 'G', result: 'd' + c }));
      f.appendChild(node('feColorMatrix', { in: 'd' + c, type: 'matrix', values: mx, result: 'o' + c }));
    });
    /* the three single-channel images don't overlap, so screen adds them exactly */
    f.appendChild(node('feBlend', { in: 'or', in2: 'og', mode: 'screen', result: 'rg' }));
    f.appendChild(node('feBlend', { in: 'rg', in2: 'ob', mode: 'screen', result: 'rgb' }));
    f.appendChild(node('feColorMatrix', { in: 'rgb', type: 'saturate', values: 1.55, result: 'sat' }));
    f.appendChild(image(maps.spec, w, h, 'spec'));
    f.appendChild(node('feComposite', { in: 'spec', in2: 'sat', operator: 'over' }));
    built++;
    return f;
  }

  /* ---------- which surfaces are live ---------- */
  const isOpen = (sel) => { const e = document.querySelector(sel); return !!e && !e.hidden; };
  function visible(e) {
    if (!e.isConnected || e.closest('[hidden]')) return false;
    const r = e.getBoundingClientRect();
    if (r.width < 8 || r.height < 8 || r.bottom <= 0 || r.top >= innerHeight || r.right <= 0 || r.left >= innerWidth) return false;
    const cs = getComputedStyle(e);
    return cs.display !== 'none' && cs.visibility !== 'hidden';
  }
  function radii(e, w, h) {
    const cs = getComputedStyle(e), lim = Math.min(w, h) / 2;
    return ['borderTopLeftRadius', 'borderTopRightRadius', 'borderBottomRightRadius', 'borderBottomLeftRadius'].map(k => {
      const v = cs[k] || '0', n = parseFloat(v) || 0;   /* "28px", "50%" or "28px 28px" */
      return Math.round(Math.min(lim, /%/.test(v) ? n / 100 * w : n));
    });
  }
  function wanted() {
    const np = isOpen('#np'), cover = np || isOpen('#wrapped'), out = [];
    /* with the WebGL lenses (js/lens.js) on, the controls refract the backdrop there; SVG filters stay only for
       sheets/dialogs over content, and not at all in the Android WebView (which may not draw them) */
    const lens = H.classList.contains('lg-lens');
    if (lens && ANDROID) return out;
    for (const s of SURF) {
      if (lens && s.ctx !== 'ov') continue;
      if (s.ctx === 'np' && !np) continue;
      if (s.ctx === 'base' && cover) continue;
      let els = Array.from(document.querySelectorAll(s.sel));
      if (s.last) els = els.slice(-s.last).reverse();   /* topmost overlays first */
      for (const e of els) { if (out.length >= MAX_LIVE) return out; if (visible(e)) out.push([e, s.depth]); }
    }
    return out;
  }

  function drop(e) {
    const o = live.get(e); if (!o) return;
    o.filter.remove(); live.delete(e);
    e.classList.remove('lg-live'); e.style.removeProperty('--lg-f');
  }
  function refresh() {
    raf = 0;
    if (!enabled || !SVG_OK) { Array.from(live.keys()).forEach(drop); return; }
    ensureSvg();
    const want = wanted(), keep = new Set(want.map(x => x[0]));
    Array.from(live.keys()).forEach(e => { if (!keep.has(e)) drop(e); });
    for (const [e, depth] of want) {
      ro.observe(e);
      /* offsetWidth/Height: layout size, unaffected by press or slide-in transforms */
      const w = Math.round(e.offsetWidth), h = Math.round(e.offsetHeight), rad = radii(e, w, h);
      const frost = e.matches('.sheet, .dialog') ? 7 : 3.2;
      const key = [w, h, rad.join(','), depth, frost].join('|'), o = live.get(e);
      if (o && o.key === key) continue;
      if (o) o.filter.remove();
      const id = 'tg-' + (++seq), f = buildFilter(id, w, h, rad, depth, frost);
      defs.appendChild(f);
      live.set(e, { id, key, filter: f });
      e.style.setProperty('--lg-f', `url(#${id})`);
      e.classList.add('lg-live');
    }
  }
  const soon = () => { if (!raf) raf = requestAnimationFrame(refresh); };
  const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(soon) : { observe() { }, unobserve() { } };

  /* ---------- tab bar: a glass droplet that slides under the active tab ---------- */
  let dropEl = null;
  function placeDrop() {
    const nav = document.getElementById('tabs'); if (!nav) return;
    if (!dropEl || !nav.contains(dropEl)) { dropEl = document.createElement('i'); dropEl.className = 'lg-drop'; dropEl.setAttribute('aria-hidden', 'true'); nav.prepend(dropEl); }
    const on = nav.querySelector('button.on');
    if (!on || !enabled) { dropEl.style.opacity = '0'; return; }
    const w = Math.min(on.offsetWidth - 4, 92);
    dropEl.style.width = w + 'px';
    dropEl.style.transform = `translateX(${Math.round(on.offsetLeft + (on.offsetWidth - w) / 2)}px)`;
    dropEl.style.opacity = '1';
  }

  /* ---------- a soft jelly squish when the floating bars are pressed ---------- */
  document.addEventListener('pointerdown', (ev) => {
    if (!enabled || H.classList.contains('lg-still') || !ev.target.closest) return;
    const bar = ev.target.closest('#tabs, #mini'); if (!bar || !bar.animate) return;
    bar.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.018, .965)' }, { transform: 'scale(.995, 1.012)' }, { transform: 'scale(1)' }],
      { duration: 460, easing: 'cubic-bezier(.25,.8,.3,1)' });
  }, { passive: true });

  /* ---------- scrolling: if refraction makes scrolling drop frames on this device, use plain blur while moving ---------- */
  let slow = false, sampled = false, sampling = false, scrollT = 0;
  function sampleFrames() {
    sampling = true; const f = []; let last = 0;
    const step = (ts) => { if (last) f.push(ts - last); last = ts; if (f.length < 20) requestAnimationFrame(step); else {
      sampling = false; sampled = true; f.sort((a, b) => a - b); slow = f[Math.floor(f.length * 0.75)] > 24; H.classList.toggle('lg-slow', slow); } };
    requestAnimationFrame(step);
  }
  document.addEventListener('scroll', () => {
    if (!enabled || !live.size) return;
    if (!sampled && !sampling) sampleFrames();
    if (!slow) return;
    H.classList.add('lg-scrolling'); clearTimeout(scrollT);
    scrollT = setTimeout(() => H.classList.remove('lg-scrolling'), 180);
  }, { capture: true, passive: true });

  /* ---------- state ---------- */
  function apply() {
    H.classList.toggle('lg-on', enabled);
    H.classList.toggle('lg-svg', enabled && SVG_OK);
    H.classList.toggle('lg-nobf', !BF_OK);
    H.classList.toggle('lg-android', ANDROID);
    H.classList.toggle('lg-still', mqMotion.matches);
    soon(); requestAnimationFrame(placeDrop);
  }
  function setEnabled(on) {
    enabled = on !== false;
    try { localStorage.setItem('tempo.glass', enabled ? '1' : '0'); } catch (e) { }
    apply();
  }

  function start() {
    apply(); placeDrop(); refresh();
    const mo = new MutationObserver((ms) => {
      let tabs = false;
      for (const m of ms) if (m.target.closest && m.target.closest('#tabs')) tabs = true;
      if (tabs) requestAnimationFrame(placeDrop);
      soon();
    });
    new MutationObserver(soon).observe(H, { attributes: true, attributeFilter: ['class'] });   /* lg-lens / lg-solid */
    ['#layer', '#np', '#mini', '#wrapped', '#tabs'].forEach(sel => {
      const e = document.querySelector(sel); if (!e) return;
      mo.observe(e, sel === '#layer' ? { childList: true, subtree: true } : { attributes: true, attributeFilter: ['hidden', 'class'], subtree: sel === '#tabs' });
    });
    ['#tabs', '#mini', '.top .search'].forEach(sel => { const e = document.querySelector(sel); if (e) ro.observe(e); });
    addEventListener('resize', () => { soon(); requestAnimationFrame(placeDrop); });
    addEventListener('orientationchange', soon);
    if (mqMotion.addEventListener) mqMotion.addEventListener('change', apply);
    window.addEventListener('tempo-ready', () => { soon(); placeDrop(); });
  }
  apply();
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();

  window.TempoGlass = {
    setEnabled, refresh: soon, refreshNow: refresh,
    enabled: () => enabled, svg: () => SVG_OK, max: MAX_LIVE,
    state: () => ({
      enabled, svg: SVG_OK, backdrop: BF_OK, android: ANDROID, reducedMotion: mqMotion.matches, slow, built,
      filters: defs ? defs.querySelectorAll('filter').length : 0,
      live: Array.from(live.entries()).map(([e, o]) => ({ el: e.id || e.className.split(' ')[0], id: o.id, key: o.key,
        w: e.offsetWidth, h: e.offsetHeight, fw: +o.filter.getAttribute('width'), fh: +o.filter.getAttribute('height') }))
    }),
    /* test hook: bend (0..1) of the generated map at the center and at the middle of the left rim */
    probe(w, h, r) {
      const m = makeMaps(w, h, [r, r, r, r], Math.round(Math.max(10, Math.min(Math.min(w, h) * 0.42, 40))));
      return new Promise((res) => {
        const im = new Image(); im.onload = () => {
          const c = document.createElement('canvas'); c.width = m.W; c.height = m.H; const x = c.getContext('2d'); x.drawImage(im, 0, 0);
          const px = (i, j) => { const d = x.getImageData(i, j, 1, 1).data; return Math.hypot(d[0] - 128, d[1] - 128) / 127; };
          res({ center: px(m.W >> 1, m.H >> 1), rim: px(0, m.H >> 1), corner: px(1, 1), W: m.W, H: m.H });
        }; im.src = m.disp;
      });
    }
  };
})();
