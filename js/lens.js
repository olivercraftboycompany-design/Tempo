/* Tempo Liquid Glass lenses (WebGL).
   Tempo's backdrop is its own picture: the current song's cover, large, softly blurred and zoomed under a
   gentle dark gradient (a scenic default when nothing plays). One full-screen WebGL canvas draws that picture
   and, inside the rounded rect of each glass control (cap 8), refracts it like a lens: displacement strongest
   at the rim, slight magnification, a red/blue split, frost blur, a milky tint, an inner glow, a specular rim
   lit from the top left and a soft drop shadow. Rects come from getBoundingClientRect, re-read every frame
   only while something moves (open/close, resize, animations); otherwise nothing is drawn.
   No HTML-in-canvas: the DOM stays real HTML above the canvas. Without WebGL (or with Liquid glass off) the
   CSS glass in glass.css + glass.js is used instead. Glass sits on the controls layer only, not on content. */
(function () {
  'use strict';
  const H = document.documentElement;
  const MAX = 8;
  /* change a class only when it differs: a no-op classList.toggle still fires a mutation, and this file watches <html> */
  const setCls = (n, on) => { if (H.classList.contains(n) !== !!on) H.classList.toggle(n, !!on); };
  const mqMotion = matchMedia('(prefers-reduced-motion: reduce)');

  /* glass controls that float over the backdrop, in priority order.
     ctx 'np': while Now Playing is open; 'base': while no full-screen view covers the library */
  const TARGETS = [
    { sel: '#np .np-ctl', ctx: 'np', k: 1.0, frost: 2.4, tint: 0.10 },
    { sel: '#np .np-card', ctx: 'np', k: 0.8, frost: 3.0, tint: 0.12 },
    { sel: '#np .np-tools', ctx: 'np', k: 0.9, frost: 2.4, tint: 0.09 },
    { sel: '#np .outpill', ctx: 'np', k: 0.7, frost: 2.0, tint: 0.10 },
    { sel: '#np .np-head .ib', ctx: 'np', k: 0.8, frost: 2.0, tint: 0.10 },
    { sel: '#mini', ctx: 'base', k: 1.0, frost: 3.0, tint: 0.08 },
    { sel: '#tabs', ctx: 'base', k: 1.0, frost: 3.0, tint: 0.08 },
    { sel: '.top .search', ctx: 'base', k: 0.9, frost: 2.6, tint: 0.08 },
    { sel: '.top > .ib', ctx: 'base', k: 0.8, frost: 2.2, tint: 0.09 }
  ];

  const VS = `attribute vec2 aPos; uniform vec2 uRes; varying vec2 vP;
    void main() { vP = vec2((aPos.x * 0.5 + 0.5) * uRes.x, (0.5 - aPos.y * 0.5) * uRes.y); gl_Position = vec4(aPos, 0.0, 1.0); }`;
  const FS = `
    #ifdef GL_FRAGMENT_PRECISION_HIGH
    precision highp float;
    #else
    precision mediump float;
    #endif
    uniform sampler2D uA; uniform sampler2D uB; uniform float uMix;
    uniform vec4 uCovA; uniform vec4 uCovB;
    uniform vec2 uRes; uniform float uDpr; uniform float uDim; uniform float uSolid;
    uniform int uN; uniform vec4 uRect[${MAX}]; uniform vec4 uShape[${MAX}];
    varying vec2 vP;
    vec3 photo(vec2 p) {
      vec2 q = clamp(p / uRes, 0.0, 1.0);
      vec3 a = texture2D(uA, q * uCovA.xy + uCovA.zw).rgb;
      vec3 b = texture2D(uB, q * uCovB.xy + uCovB.zw).rgb;
      return mix(a, b, uMix);
    }
    vec3 bg(vec2 p) {
      float y = clamp(p.y / uRes.y, 0.0, 1.0);
      float shade = mix(0.66, 0.40, smoothstep(0.0, 1.0, y)) * (1.0 - uDim);   /* gentle dark gradient */
      return photo(p) * shade;
    }
    float sdRR(vec2 p, vec2 b, float r) { vec2 q = abs(p) - b + r; return min(max(q.x, q.y), 0.0) + length(max(q, 0.0)) - r; }
    void main() {
      vec2 p = vP;
      vec3 col = bg(p);
      float shadow = 0.0;
      for (int i = 0; i < ${MAX}; i++) {
        if (i >= uN) break;
        vec4 R = uRect[i]; vec4 S = uShape[i];
        vec2 c = R.xy; vec2 h = R.zw; float r = min(S.x, min(h.x, h.y));
        vec2 lp = p - c;
        float d = sdRR(lp, h, r);
        float ds = sdRR(lp - vec2(0.0, 7.0 * uDpr), h, r);
        shadow = max(shadow, (1.0 - smoothstep(-6.0 * uDpr, 20.0 * uDpr, ds)) * step(0.0, d) * 0.30);
        if (d < 0.0) {
          float depth = -d;
          float band = min(min(h.x, h.y) * 0.9, 34.0 * uDpr);
          vec2 n = vec2(sdRR(lp + vec2(1.0, 0.0), h, r) - sdRR(lp - vec2(1.0, 0.0), h, r),
                        sdRR(lp + vec2(0.0, 1.0), h, r) - sdRR(lp - vec2(0.0, 1.0), h, r));
          n = normalize(n + vec2(1e-5));
          float t = clamp(depth / band, 0.0, 1.0);
          float u = 1.0 - t;
          float bend = u * u * (3.0 - 2.0 * u) * u;                    /* rim-heavy, zero in the middle */
          vec2 off = -n * bend * band * 0.6 * S.y;                       /* sample from further inside, like a thick lens edge */
          vec2 base = c + lp * 0.93 + off;                               /* slight magnification */
          float fr = S.z;
          vec3 acc = vec3(0.0);
          for (int k = 0; k < 9; k++) {
            float fx = float(k - (k / 3) * 3) - 1.0; float fy = float(k / 3) - 1.0;
            vec2 o = vec2(fx, fy) * fr;
            acc.r += bg(base + off * 0.12 + o).r;                        /* red bends a little more ... */
            acc.g += bg(base + o).g;
            acc.b += bg(base - off * 0.12 + o).b;                        /* ... blue a little less */
          }
          vec3 g = acc / 9.0;
          g = mix(g, vec3(1.0), S.w + uSolid * 0.12);                    /* milky fill */
          g = g * (1.04 - uSolid * 0.25) + 0.015;
          float glow = exp(-depth / (band * 0.55)) * 0.09;               /* soft inner glow */
          vec2 L = normalize(vec2(-0.6, -0.8));
          float f = dot(n, L);
          float lit = pow(max(f, 0.0), 1.5) * 0.95 + pow(max(-f, 0.0), 2.0) * 0.30 + 0.07;
          float line = exp(-depth / (1.15 * uDpr));                      /* thin bright rim, top-left */
          float aa = smoothstep(0.0, 1.3 * uDpr, depth);
          col = mix(col, g + vec3(glow) + vec3(line * lit * 0.85), aa);
        }
      }
      col *= 1.0 - shadow;
      gl_FragColor = vec4(col, 1.0);
    }`;

  let canvas = null, gl = null, prog = null, U = {}, ok = false, failed = '';
  let texA = null, texB = null, covA = [1, 1, 0, 0], covB = [1, 1, 0, 0], aspA = 1, aspB = 1, mix = 1, fadeFrom = 0;
  let sceneKey = '', sceneUrl = '', solid = false, active = false, draws = 0;
  let lenses = [], lastSig = '', raf = 0, stable = 0, pumpUntil = 0, dpr = 1;

  /* ---------- scene: the picture behind the glass ---------- */
  function defaultScene(w, h) {
    /* a scenic default: dusky sky, warm horizon, rolling dark-green hills, softened */
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const g = c.getContext('2d');
    const sky = g.createLinearGradient(0, 0, 0, h);
    sky.addColorStop(0, '#2c3a55'); sky.addColorStop(0.38, '#6d7488'); sky.addColorStop(0.55, '#c9a26e'); sky.addColorStop(0.62, '#8f8a62'); sky.addColorStop(1, '#27321c');
    g.fillStyle = sky; g.fillRect(0, 0, w, h);
    const sun = g.createRadialGradient(w * 0.62, h * 0.5, 0, w * 0.62, h * 0.5, w * 0.7);
    sun.addColorStop(0, 'rgba(255,214,150,.55)'); sun.addColorStop(1, 'rgba(255,214,150,0)');
    g.fillStyle = sun; g.fillRect(0, 0, w, h);
    const hill = (y0, amp, col) => {
      g.beginPath(); g.moveTo(0, h);
      for (let x = 0; x <= w; x += 4) g.lineTo(x, y0 + Math.sin(x / w * 3.1 + amp) * h * 0.05 + Math.sin(x / w * 7.3) * h * 0.012);
      g.lineTo(w, h); g.closePath(); g.fillStyle = col; g.fill();
    };
    hill(h * 0.6, 0.4, 'rgba(78,92,52,.85)'); hill(h * 0.7, 2.1, 'rgba(52,66,34,.95)'); hill(h * 0.84, 4.0, 'rgba(34,44,24,1)');
    return soften(c, Math.max(2, w / 90));
  }
  function soften(src, px) {
    const c = document.createElement('canvas'); c.width = src.width; c.height = src.height;
    const g = c.getContext('2d');
    if ('filter' in g) { g.filter = `blur(${px}px)`; g.drawImage(src, 0, 0); g.filter = 'none'; }
    else { /* no canvas filter: a down/up scale softens it enough */
      const t = document.createElement('canvas'); t.width = Math.max(8, src.width >> 3); t.height = Math.max(8, src.height >> 3);
      t.getContext('2d').drawImage(src, 0, 0, t.width, t.height); g.imageSmoothingQuality = 'high'; g.drawImage(t, 0, 0, c.width, c.height);
    }
    return c;
  }
  function coverScene(img) {
    const S = 320, c = document.createElement('canvas'); c.width = c.height = S;
    const g = c.getContext('2d');
    const r = Math.max(S / img.naturalWidth, S / img.naturalHeight), w = img.naturalWidth * r, h = img.naturalHeight * r;
    g.drawImage(img, (S - w) / 2, (S - h) / 2, w, h);
    g.getImageData(0, 0, 1, 1); /* throws if the image taints the canvas (cross-origin without CORS) */
    return soften(c, 5);
  }
  function upload(tex, src) {
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  }
  /* cover-fit a w/h texture to the screen, zoomed a little */
  function cover(asp) {
    const W = canvas.width || 1, Hh = canvas.height || 1, sa = W / Hh, zoom = 1.12;
    let sx = 1, sy = 1;
    if (sa > asp) sy = asp / sa; else sx = sa / asp;
    sx /= zoom; sy /= zoom;
    return [sx, sy, 0.5 - 0.5 * sx, 0.5 - 0.5 * sy];
  }
  function showScene(src) {
    if (!ok) return;
    /* B (current) becomes A, the new picture goes to B and fades in */
    const t = texA; texA = texB; texB = t; aspA = aspB; covA = covB;
    upload(texB, src); aspB = src.width / src.height; covB = cover(aspB);
    if (mqMotion.matches || !draws) { mix = 1; fadeFrom = 0; } else { mix = 0; fadeFrom = performance.now(); }
    pump(700);
  }
  let sceneTok = 0;
  function setScene(url, key) {
    key = key || url || '';
    if (key === sceneKey) return;
    sceneKey = key; sceneUrl = url || '';
    H.style.setProperty('--scene-url', url ? `url("${String(url).replace(/"/g, '%22')}")` : 'none');   /* CSS fallback scene */
    const tok = ++sceneTok;
    if (!ok) return;
    if (!url) { showScene(defaultScene(240, 480)); return; }
    const img = new Image();
    if (/^https?:/i.test(url) && !url.startsWith(location.origin)) img.crossOrigin = 'anonymous';
    img.onload = () => { if (tok !== sceneTok) return; try { showScene(coverScene(img)); } catch (e) { showScene(defaultScene(240, 480)); } };
    img.onerror = () => { if (tok === sceneTok) showScene(defaultScene(240, 480)); };
    img.src = url;
  }

  /* ---------- GL setup ---------- */
  function compile(type, src) {
    const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) || 'shader');
    return s;
  }
  function init() {
    if (canvas) return ok;
    canvas = document.createElement('canvas');
    canvas.id = 'lensbg'; canvas.setAttribute('aria-hidden', 'true');
    document.body.insertBefore(canvas, document.body.firstChild);
    try {
      const opts = { alpha: false, antialias: false, depth: false, stencil: false, premultipliedAlpha: false, preserveDrawingBuffer: false, powerPreference: 'low-power' };
      gl = canvas.getContext('webgl', opts) || canvas.getContext('experimental-webgl', opts);
      if (!gl) throw new Error('no WebGL');
      prog = gl.createProgram();
      gl.attachShader(prog, compile(gl.VERTEX_SHADER, VS)); gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, FS));
      gl.linkProgram(prog);
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog) || 'link');
      gl.useProgram(prog);
      const buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
      const loc = gl.getAttribLocation(prog, 'aPos'); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
      ['uA', 'uB', 'uMix', 'uCovA', 'uCovB', 'uRes', 'uDpr', 'uDim', 'uSolid', 'uN', 'uRect', 'uShape'].forEach(n => { U[n] = gl.getUniformLocation(prog, n); });
      texA = gl.createTexture(); texB = gl.createTexture();
      gl.uniform1i(U.uA, 0); gl.uniform1i(U.uB, 1);
      canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); ok = false; failed = 'context lost'; sync(); });
      ok = true;
      resize();
      const d = defaultScene(240, 480); upload(texA, d); upload(texB, d); aspA = aspB = d.width / d.height; covA = covB = cover(aspB);
      if (sceneKey) { const k = sceneKey, u = sceneUrl; sceneKey = ''; setScene(u, k); }
    } catch (e) {
      ok = false; failed = String(e && e.message || e);
      gl = null; canvas.remove(); canvas = null;
    }
    return ok;
  }
  function resize() {
    if (!ok) return;
    dpr = Math.min(window.devicePixelRatio || 1, 1.5);   /* the picture is soft; 1.5x keeps the rim crisp and the cost low */
    const w = Math.max(1, Math.round(innerWidth * dpr)), h = Math.max(1, Math.round(innerHeight * dpr));
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; covA = cover(aspA); covB = cover(aspB); lastSig = ''; }
  }

  /* ---------- lenses ---------- */
  const isOpen = (sel) => { const e = document.querySelector(sel); return !!e && !e.hidden; };
  function measure() {
    const np = isOpen('#np'), full = np || isOpen('#wrapped'), out = [];
    for (const t of TARGETS) {
      if (t.ctx === 'np' && !np) continue;
      if (t.ctx === 'base' && full) continue;
      for (const e of document.querySelectorAll(t.sel)) {
        if (out.length >= MAX) break;
        if (e.closest('[hidden]')) continue;
        const r = e.getBoundingClientRect();
        if (r.width < 8 || r.height < 8 || r.bottom <= 0 || r.top >= innerHeight) continue;
        const cs = getComputedStyle(e);
        if (cs.display === 'none' || cs.visibility === 'hidden' || +cs.opacity < 0.05) continue;
        const rad = Math.min(parseFloat(cs.borderTopLeftRadius) || 0, r.width / 2, r.height / 2);
        out.push({ e, t, x: r.left, y: r.top, w: r.width, h: r.height, r: rad });
      }
    }
    setCls('lens-np', np);
    return out;
  }
  function draw() {
    if (!ok) return;
    resize();
    const now = performance.now();
    if (fadeFrom) { mix = Math.min(1, (now - fadeFrom) / 600); if (mix >= 1) fadeFrom = 0; }
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, texA);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, texB);
    gl.uniform1f(U.uMix, mix);
    gl.uniform4fv(U.uCovA, covA); gl.uniform4fv(U.uCovB, covB);
    gl.uniform2f(U.uRes, canvas.width, canvas.height);
    gl.uniform1f(U.uDpr, dpr);
    gl.uniform1f(U.uDim, solid ? 0.35 : 0);
    gl.uniform1f(U.uSolid, solid ? 1 : 0);
    const rect = new Float32Array(MAX * 4), shape = new Float32Array(MAX * 4);
    lenses.forEach((l, i) => {
      rect.set([(l.x + l.w / 2) * dpr, (l.y + l.h / 2) * dpr, l.w / 2 * dpr, l.h / 2 * dpr], i * 4);
      shape.set([l.r * dpr, l.t.k, l.t.frost * dpr, l.t.tint], i * 4);
    });
    gl.uniform1i(U.uN, lenses.length);
    gl.uniform4fv(U.uRect, rect); gl.uniform4fv(U.uShape, shape);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    draws++;
  }
  /* one frame: re-read rects; draw only if something changed (or a fade runs) */
  function frame() {
    raf = 0;
    if (!active) return;
    lenses = measure();
    const sig = [canvas.width, canvas.height, solid, mix].concat(lenses.map(l => [l.x, l.y, l.w, l.h, l.r].map(v => Math.round(v * 2)).join(','))).join('|');
    if (sig !== lastSig || fadeFrom) { lastSig = sig; draw(); stable = 0; } else stable++;
    if (performance.now() < pumpUntil || stable < 12 || fadeFrom) raf = requestAnimationFrame(frame);
  }
  function pump(ms) {
    if (!active) return;
    pumpUntil = Math.max(pumpUntil, performance.now() + (ms || 0));
    stable = 0;
    if (!raf) raf = requestAnimationFrame(frame);
  }

  /* ---------- on / off ---------- */
  function sync() {
    const want = H.classList.contains('lg-on') && !H.classList.contains('lg-nolens');
    if (want && !canvas && !failed) init();
    active = want && ok;
    setCls('lg-lens', active);
    solid = H.classList.contains('lg-solid');
    if (canvas) canvas.style.display = active ? '' : 'none';
    if (active) { lastSig = ''; pump(300); } else setCls('lens-np', false);
  }

  function start() {
    sync();
    new MutationObserver(() => { const was = active, s = solid; sync(); if (was === active && s === solid) pump(0); })
      .observe(H, { attributes: true, attributeFilter: ['class'] });
    const mo = new MutationObserver(() => pump(450));
    ['#np', '#mini', '#wrapped', '#tabs', '#layer'].forEach(sel => {
      const e = document.querySelector(sel);
      if (!e) return;
      if (sel === '#layer') mo.observe(e, { childList: true, subtree: true });
      else mo.observe(e, { attributes: true, attributeFilter: ['hidden', 'class'], subtree: sel === '#np' });
    });
    const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(() => pump(200)) : null;
    if (ro) ['#tabs', '#mini', '.top', '#np'].forEach(sel => { const e = document.querySelector(sel); if (e) ro.observe(e); });
    addEventListener('resize', () => pump(400));
    document.addEventListener('animationstart', () => pump(700), true);
    document.addEventListener('transitionrun', () => pump(600), true);
    document.addEventListener('pointerdown', () => pump(600), { capture: true, passive: true });   /* jelly squish on the bars */
    window.addEventListener('tempo-ready', () => pump(500));
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();

  window.TempoLens = {
    max: MAX,
    setScene,
    refresh: () => pump(300),
    refreshNow() { if (!active) return; lenses = measure(); lastSig = ''; draw(); },
    active: () => active,
    state: () => ({
      active, webgl: ok, failed, draws, scene: sceneKey, solid, mix,
      canvas: canvas ? { w: canvas.width, h: canvas.height, dpr } : null,
      lenses: lenses.map(l => ({ el: l.e.id || l.e.className.split(' ')[0], x: l.x, y: l.y, w: l.w, h: l.h, r: l.r }))
    }),
    /* test hook: the colour the canvas drew at a css-pixel point */
    pixel(x, y) {
      if (!ok) return null;
      draw();
      const px = new Uint8Array(4);
      gl.readPixels(Math.round(x * dpr), canvas.height - 1 - Math.round(y * dpr), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
      return Array.from(px);
    }
  };
})();
