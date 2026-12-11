/* ==========================================================================
   INKLINE engine · vanilla, no dependencies
   Inkline.init() wires everything declared in markup:
     [data-scene]           scroll progress --p (0..1) on every scene
     .scene--pin            sticky stage; --p runs across the pinned length
     [data-depth]           parallax by scene progress (+ = nearer, moves faster; - = farther, lags)
     [data-tilt]            pointer-driven 3D tilt; children use --z for depth
     [data-reveal]          fade | rise | slip | tilt | pop | wipe | slice | draw
     [data-at="a-b"]        step captions visible while a <= --p <= b
     [data-field]           canvas squiggle line field (engraving halftone)
     [data-ridge]           svg ridgeline (terrain or data)
     [data-edge]            svg cloud / torn / drip edge into the next scene
     [data-speed]           svg manga speed lines
     svg [data-engrave]     fill a shape with tone-weighted squiggle hatching
     svg.il-links           squiggle arrows between elements
     .hold                  press-and-hold badge (never gates content)
     .il-deck               slide deck with keys, counter, optional autoplay
   ========================================================================== */
(function (global) {
  'use strict';
  const doc = document, root = doc.documentElement;
  const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
  const $$ = (sel, ctx = doc) => Array.from(ctx.querySelectorAll(sel));
  const NS = 'http://www.w3.org/2000/svg';
  const svgEl = (tag, attrs = {}) => { const e = doc.createElementNS(NS, tag); for (const k in attrs) e.setAttribute(k, attrs[k]); return e; };
  let uid = 0;

  /* ---------- storage (never trusted) ---------- */
  const store = {
    get(k) { try { return localStorage.getItem('inkline:' + k); } catch (e) { return null; } },
    set(k, v) { try { localStorage.setItem('inkline:' + k, v); } catch (e) {} }
  };

  /* ---------- seeded random + value noise ---------- */
  function rng(seed) {
    let a = (seed * 2654435761) >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function makeNoise(seed) {
    const r = rng(seed), P = new Uint16Array(512), G = new Float32Array(256);
    for (let i = 0; i < 256; i++) { P[i] = i; G[i] = r(); }
    for (let i = 255; i > 0; i--) { const j = (r() * (i + 1)) | 0; const t = P[i]; P[i] = P[j]; P[j] = t; }
    for (let i = 0; i < 256; i++) P[i + 256] = P[i];
    const n2 = (x, y) => {
      const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi, X = xi & 255, Y = yi & 255;
      const a = G[P[P[X] + Y]], b = G[P[P[X + 1] + Y]], c = G[P[P[X] + Y + 1]], d = G[P[P[X + 1] + Y + 1]];
      const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
      return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
    };
    n2.fbm = (x, y, oct = 3) => { let s = 0, amp = .5, f = 1, norm = 0; for (let o = 0; o < oct; o++) { s += amp * n2(x * f, y * f); norm += amp; amp *= .5; f *= 2.03; } return s / norm; };
    return n2;
  }

  /* ---------- environment ---------- */
  const reduceMQ = matchMedia('(prefers-reduced-motion: reduce)');
  const darkMQ = matchMedia('(prefers-color-scheme: dark)');
  const motionOn = () => root.dataset.motion !== 'off';
  const cssVar = (el, v) => getComputedStyle(el).getPropertyValue(v).trim();
  const color = (el, c) => (c && c.startsWith('--')) ? (cssVar(el, c) || '#111') : (c || cssVar(el, '--fg') || cssVar(root, '--ink') || '#111');
  const paint = (c, fb = '--fg') => { c = c || fb; return c.startsWith('--') ? `var(${c})` : c; };
  const TONE_VAR = { paper: '--paper', night: '--night', red: '--red', oxblood: '--oxblood' };
  const redrawers = new Set();
  const redrawAll = () => redrawers.forEach(fn => fn());

  /* ==========================================================================
     1. FIELD · line-halftone squiggles on canvas
     tone(u, v, t, p) -> 0..1 decides line thickness. 0 = paper, 1 = solid ink.
     ========================================================================== */
  const TONES = {
    'fade-down': (o, N) => (u, v, t) => Math.pow(v, 1.35) * 1.18 + (N.fbm(u * o.scale, v * o.scale + t) - .5) * o.noise,
    'fade-up':   (o, N) => (u, v, t) => Math.pow(1 - v, 1.35) * 1.18 + (N.fbm(u * o.scale, v * o.scale + t) - .5) * o.noise,
    'mist':      (o, N) => (u, v, t) => (N.fbm(u * o.scale + t * .6, v * o.scale * 1.4, 4) - .5) * 2.6 * o.noise + o.level,
    'flat':      (o, N) => (u, v, t) => o.level + (N.fbm(u * o.scale, v * o.scale + t) - .5) * o.noise,
    'radial':    (o, N) => (u, v, t) => Math.hypot(u - .5, (v - .5) * .8) * 2.1 + (N.fbm(u * o.scale, v * o.scale + t) - .5) * o.noise - .25,
    'grain':     (o, N) => (u, v, t) => smooth(.56, .7, N.fbm(u * o.scale * 7, v * o.scale * .35 + t, 3)) * .42,
    'curtain':   (o, N) => (u, v, t, p) => smooth(-.12, .12, v - (1.05 - p * 1.35) + (N.fbm(u * o.scale, v * o.scale + t) - .5) * o.noise * .9),
    'band':      (o, N) => (u, v, t) => 1 - Math.abs(v - .5) * 2.6 + (N.fbm(u * o.scale, v * o.scale + t) - .5) * o.noise
  };
  function field(el, opts = {}) {
    const d = el.dataset;
    const o = Object.assign({
      tone: d.field || 'fade-down', dir: d.dir || 'v', gap: +d.gap || 7, amp: d.amp != null ? +d.amp : 2.2,
      wave: +d.wave || 130, noise: d.noise != null ? +d.noise : .55, scale: +d.scale || 2.4, level: d.level != null ? +d.level : .5,
      color: d.color || '--fg', seed: +d.seed || 7, min: .5, max: d.max != null ? +d.max : .94, animate: d.animate != null, speed: +d.speed || .04,
      progress: d.progress || null, step: 3
    }, opts);
    const host = el.tagName === 'CANVAS' ? el.parentElement : el;
    const cv = el.tagName === 'CANVAS' ? el : el.appendChild(doc.createElement('canvas'));
    cv.classList.add('il-field'); cv.setAttribute('aria-hidden', 'true');
    const ctx = cv.getContext('2d');
    const N = makeNoise(o.seed);
    const toneFn = typeof o.tone === 'function' ? o.tone : (TONES[o.tone] || TONES['fade-down'])(o, N);
    let W = 0, H = 0, t = 0, p = 0, visible = true, last = 0, raf = 0;
    function size() {
      const r = cv.getBoundingClientRect(); const dpr = Math.min(2, devicePixelRatio || 1);
      W = Math.max(1, r.width); H = Math.max(1, r.height);
      cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
    function draw() {
      ctx.clearRect(0, 0, W, H);
      ctx.fillStyle = color(host, o.color);
      const vert = o.dir !== 'h', span = vert ? W : H, len = vert ? H : W;
      const lines = Math.ceil(span / o.gap) + 1, step = o.step, TAU = Math.PI * 2;
      const L = [], R = [];
      const flush = () => {
        if (L.length > 1) {
          ctx.beginPath(); ctx.moveTo(L[0][0], L[0][1]);
          for (let k = 1; k < L.length; k++) ctx.lineTo(L[k][0], L[k][1]);
          for (let k = R.length - 1; k >= 0; k--) ctx.lineTo(R[k][0], R[k][1]);
          ctx.closePath(); ctx.fill();
        }
        L.length = 0; R.length = 0;
      };
      for (let i = 0; i < lines; i++) {
        const base = i * o.gap + o.gap / 2, phase = i * .37 + o.seed;
        for (let s = -step; s <= len + step; s += step) {
          const u = vert ? base / W : s / W, v = vert ? s / H : base / H;
          const tone = clamp(toneFn(clamp(u), clamp(v), t, p));
          const w = tone * o.gap * o.max;
          const off = o.amp * Math.sin(s / o.wave * TAU + phase + t * 2) + o.amp * 1.4 * (N(i * .23, s / 64 + t) - .5);
          if (w < o.min) { flush(); continue; }
          const c = base + off;
          if (vert) { L.push([c - w / 2, s]); R.push([c + w / 2, s]); }
          else { L.push([s, c - w / 2]); R.push([s, c + w / 2]); }
        }
        flush();
      }
    }
    function loop(ts) {
      raf = 0;
      if (!visible) return;
      if (o.animate && motionOn()) {
        if (ts - last > 90) { t += o.speed; last = ts; draw(); }
        raf = requestAnimationFrame(loop);
      }
    }
    const api = {
      el: cv,
      setProgress(v) { if (Math.abs(v - p) > .002) { p = v; draw(); } },
      redraw() { size(); draw(); },
      start() { if (!raf && o.animate) raf = requestAnimationFrame(loop); }
    };
    size(); draw();
    new ResizeObserver(() => api.redraw()).observe(cv);
    new IntersectionObserver(es => { visible = es[0].isIntersecting; if (visible) api.start(); }).observe(cv);
    redrawers.add(() => api.redraw());
    if (o.progress === 'scroll') host.__ilField = api;
    api.start();
    return api;
  }

  /* ==========================================================================
     2. RIDGE · stacked squiggle lines that occlude each other (terrain or data)
     data-ridge="terrain|peaks" or pass {data:[[...],[...]]} for real series.
     ========================================================================== */
  function ridge(el, opts = {}) {
    const d = el.dataset;
    const o = Object.assign({ mode: d.ridge || 'terrain', rows: +d.rows || 16, amp: +d.amp || 70, seed: +d.seed || 3,
      stroke: d.stroke || '--fg', fill: d.fill || '--bg', width: +d.width || 1.6, data: null, labels: null, highlight: d.highlight != null ? +d.highlight : -1 }, opts);
    if (!o.data && d.data) { try { o.data = JSON.parse(d.data.replace(/(^|[\[,\s])(-?)\./g, '$1$20.')); } catch (e) { console.warn('inkline ridge: bad data-data', e); } }
    if (!o.labels && d.labels) o.labels = d.labels.split('|');
    const N = makeNoise(o.seed);
    const svg = svgEl('svg', { class: 'il-ridge', 'aria-hidden': 'true' });
    if (getComputedStyle(el).position === 'static') el.style.position = 'relative';
    svg.style.top = '0'; svg.style.height = '100%';
    el.appendChild(svg);
    function draw() {
      const r = el.getBoundingClientRect(), W = Math.max(10, r.width), H = Math.max(10, r.height);
      svg.setAttribute('viewBox', `0 0 ${W} ${H}`); svg.innerHTML = '';
      const rows = o.data ? o.data.length : o.rows;
      const gap = (H - o.amp - 10) / Math.max(1, rows - 1);
      const fg = paint(o.stroke), bg = paint(o.fill), red = 'var(--accent)';
      for (let k = 0; k < rows; k++) {
        const y0 = o.amp + 4 + k * gap; let dd = `M -4 ${H + 20} L -4 ${y0.toFixed(1)}`;
        for (let x = 0; x <= W + 6; x += 5) {
          const u = x / W; let h;
          if (o.data) {
            const s = o.data[k], fx = u * (s.length - 1), i0 = Math.floor(fx), i1 = Math.min(s.length - 1, i0 + 1);
            h = lerp(s[i0], s[i1], fx - i0) + (N(x / 9, k) - .5) * .03;
          } else if (o.mode === 'peaks') {
            const env = Math.exp(-Math.pow((u - .5) / .16, 2));
            h = env * N.fbm(u * 9, k * .7, 3) * 1.4 + (N(x / 7, k * 3) - .5) * .05;
          } else {
            h = N.fbm(u * 3.2 + k * .07, k * .19, 4) * .9 + (N(x / 6, k * 5) - .5) * .06;
          }
          dd += ` L ${x.toFixed(1)} ${(y0 - clamp(h, 0, 1.4) * o.amp).toFixed(1)}`;
        }
        dd += ` L ${W + 6} ${H + 20} Z`;
        const isHi = k === o.highlight;
        svg.appendChild(svgEl('path', { d: dd, style: `fill:${bg};stroke:${isHi ? red : fg}`, 'stroke-width': isHi ? o.width * 1.8 : o.width, 'stroke-linejoin': 'round' }));
        if (o.labels && o.labels[k]) {
          const tx = svgEl('text', { x: 6, y: (y0 - 6).toFixed(1), style: `fill:${isHi ? red : fg};font:800 10px var(--f-ui);letter-spacing:.04em` });
          tx.textContent = o.labels[k].toUpperCase(); svg.appendChild(tx);
        }
      }
    }
    draw();
    new ResizeObserver(draw).observe(el);
    return { redraw: draw };
  }

  /* ==========================================================================
     3. EDGE · organic boundary painted in the next scene's color
     data-edge="cloud|torn|drip"  data-side="bottom|top"  data-color="--paper"
     ========================================================================== */
  function edge(el, opts = {}) {
    const d = el.dataset;
    const o = Object.assign({ style: d.edge || 'cloud', side: d.side || 'bottom', color: d.color || null, h: +d.h || 150, seed: +d.seed || 11, blobs: d.blobs != null ? +d.blobs : 9 }, opts);
    const svg = svgEl('svg', { class: `il-edge il-edge--${o.side}`, 'aria-hidden': 'true', preserveAspectRatio: 'none' });
    svg.style.setProperty('--edge-h', o.h + 'px');
    if (o.side === 'top') svg.style.transform = 'scaleY(-1)';
    el.appendChild(svg);
    function fillColor() {
      if (o.color) return paint(o.color);
      const sc = el.closest('[data-scene]') || el, sib = o.side === 'top' ? sc.previousElementSibling : sc.nextElementSibling;
      if (sib && TONE_VAR[sib.dataset.tone]) return `var(${TONE_VAR[sib.dataset.tone]})`;
      return sib ? getComputedStyle(sib).backgroundColor : 'var(--paper)';
    }
    function draw() {
      const W = Math.max(10, el.getBoundingClientRect().width), H = o.h, r = rng(o.seed), N = makeNoise(o.seed);
      svg.setAttribute('viewBox', `0 0 ${W} ${H}`); svg.innerHTML = '';
      const c = fillColor(); let dd = '';
      if (o.style === 'cloud') {
        const base = H * .62; let x = -30, y = base + (r() - .5) * 18;
        dd = `M ${x} ${H + 2} L ${x} ${y.toFixed(1)}`;
        while (x < W + 30) {
          const rad = 14 + r() * 42 * (.6 + N(x / 160, 0)), nx = x + rad * (1.2 + r() * .7), ny = base + (N(nx / 220, 1) - .5) * 70 + (r() - .5) * 14;
          dd += ` A ${rad.toFixed(1)} ${rad.toFixed(1)} 0 0 1 ${nx.toFixed(1)} ${ny.toFixed(1)}`; x = nx; y = ny;
        }
        dd += ` L ${W + 30} ${H + 2} Z`;
        svg.appendChild(svgEl('path', { d: dd, style: `fill:${c};stroke:var(--edge-line, none);stroke-width:1.4` }));
        for (let b = 0; b < o.blobs; b++) {
          const bx = W * (.2 + r() * .6), by = base - 18 - r() * H * .5, br = 3 + r() * 11;
          svg.appendChild(svgEl('ellipse', { cx: bx.toFixed(1), cy: by.toFixed(1), rx: (br * (1 + r() * .4)).toFixed(1), ry: br.toFixed(1), style: `fill:${c};stroke:var(--edge-line, none);stroke-width:1.4` }));
        }
      } else {
        const base = H * (o.style === 'drip' ? .35 : .55);
        dd = `M -4 ${H + 2} L -4 ${base}`;
        for (let x = 0; x <= W + 4; x += 4) {
          let y = base + (N.fbm(x / 140, 2, 4) - .5) * H * .55 + (r() - .5) * 5;
          dd += ` L ${x} ${y.toFixed(1)}`;
        }
        dd += ` L ${W + 4} ${H + 2} Z`;
        svg.appendChild(svgEl('path', { d: dd, style: `fill:${c};stroke:var(--edge-line, none);stroke-width:1.4` }));
        if (o.style === 'drip') {
          for (let k = 0; k < W / 26; k++) {
            const x = r() * W, w = 2 + r() * 7, top = base - 10 - r() * H * .3;
            svg.appendChild(svgEl('rect', { x: x.toFixed(1), y: top.toFixed(1), width: w.toFixed(1), height: (H - top).toFixed(1), rx: w / 2, style: `fill:${c};stroke:var(--edge-line, none);stroke-width:1.4` }));
          }
        }
      }
    }
    draw(); new ResizeObserver(draw).observe(el);
    return { redraw: draw, el: svg };
  }

  /* ==========================================================================
     4. SPEED · manga radial or horizontal streaks for one emphatic beat
     ========================================================================== */
  function speed(el, opts = {}) {
    const d = el.dataset;
    const o = Object.assign({ mode: d.speed || 'radial', count: +d.count || 110, inner: d.inner != null ? +d.inner : .34, color: d.color || '--fg', seed: +d.seed || 5 }, opts);
    const svg = svgEl('svg', { class: 'il-speed', 'aria-hidden': 'true', preserveAspectRatio: 'none' });
    el.insertBefore(svg, el.firstChild);
    function draw() {
      const b = el.getBoundingClientRect(), W = Math.max(10, b.width), H = Math.max(10, b.height), r = rng(o.seed), c = paint(o.color);
      svg.setAttribute('viewBox', `0 0 ${W} ${H}`); svg.innerHTML = '';
      const g = svgEl('g', { style: `fill:${c}` }); svg.appendChild(g);
      if (o.mode === 'radial') {
        const cx = W / 2, cy = H / 2, R = Math.hypot(W, H) * .62;
        for (let k = 0; k < o.count; k++) {
          const a = r() * Math.PI * 2, r0 = R * o.inner * (.75 + r() * .7), w = (.004 + r() * .018);
          const p = (ang, rad) => `${(cx + Math.cos(ang) * rad).toFixed(1)} ${(cy + Math.sin(ang) * rad * .78).toFixed(1)}`;
          g.appendChild(svgEl('path', { d: `M ${p(a, r0)} L ${p(a - w, R)} L ${p(a + w, R)} Z` }));
        }
      } else {
        for (let k = 0; k < o.count; k++) {
          const y = r() * H, x = r() * W * 1.2 - W * .1, len = W * (.05 + r() * .3), th = .6 + r() * 2.6;
          g.appendChild(svgEl('path', { d: `M ${x.toFixed(1)} ${y.toFixed(1)} L ${(x + len).toFixed(1)} ${(y - th / 2).toFixed(1)} L ${(x + len).toFixed(1)} ${(y + th / 2).toFixed(1)} Z` }));
        }
      }
    }
    draw(); new ResizeObserver(draw).observe(el);
    return { redraw: draw };
  }

  /* ==========================================================================
     5. ENGRAVE · fill any svg shape with tone-weighted squiggle hatching
     <rect data-engrave="cylinder" data-gap="5" data-under="--pop-1" .../>
     tones: cylinder | sphere | linear | flat | cone
     ========================================================================== */
  function engrave(shape, opts = {}) {
    const svg = shape.ownerSVGElement; if (!svg) return;
    const d = shape.dataset;
    const o = Object.assign({ tone: d.engrave || 'cylinder', gap: +d.gap || 5, dir: d.dir || 'v', amp: d.amp != null ? +d.amp : .7,
      level: d.level != null ? +d.level : .45, under: d.under || null, ink: d.ink || '--fg', outline: d.outline !== 'none', seed: +d.seed || 9 }, opts);
    const bb = shape.getBBox(); if (!bb.width || !bb.height) return;
    const sc = svgScale(svg); svg.__ilScale = sc;
    const gap = o.gap / sc, amp = o.amp / sc, stp = 2 / sc, wl = 22 / sc, wmin = .35 / sc;
    const N = makeNoise(o.seed), id = 'il-clip-' + (++uid);
    let defs = svg.querySelector('defs'); if (!defs) { defs = svgEl('defs'); svg.insertBefore(defs, svg.firstChild); }
    const cp = svgEl('clipPath', { id }); cp.appendChild(shape.cloneNode(false)); cp.firstChild.removeAttribute('data-engrave'); defs.appendChild(cp);
    const g = svgEl('g', { 'clip-path': `url(#${id})`, 'data-engraved': '' });
    if (o.under) g.appendChild(svgEl('rect', { x: bb.x - 2, y: bb.y - 2, width: bb.width + 4, height: bb.height + 4, style: `fill:${paint(o.under)}` }));
    const L = { x: -.55, y: -.6, z: .58 }, Ln = Math.hypot(L.x, L.y, L.z);
    const tone = {
      cylinder: (u) => .12 + .88 * Math.pow(Math.abs(u - .3) / .7, 1.25),
      cone: (u, v) => (.12 + .88 * Math.pow(Math.abs(u - .3) / .7, 1.25)) * (.6 + .4 * v),
      sphere: (u, v) => { const nx = (u - .5) * 2, ny = (v - .5) * 2, q = 1 - nx * nx - ny * ny; if (q <= 0) return 1; const nz = Math.sqrt(q); return 1 - clamp((nx * L.x + ny * L.y + nz * L.z) / Ln) * .92; },
      linear: (u, v) => .08 + v * .92,
      flat: () => o.level
    }[o.tone] || (() => o.level);
    let path = '';
    const vert = o.dir !== 'h', span = vert ? bb.width : bb.height, len = vert ? bb.height : bb.width;
    for (let i = 0, n = Math.ceil(span / gap) + 1; i < n; i++) {
      const base = i * gap; const Ls = [], Rs = [];
      for (let s = -stp; s <= len + stp; s += stp) {
        const u = vert ? base / bb.width : s / bb.width, v = vert ? s / bb.height : base / bb.height;
        const w = clamp(tone(clamp(u), clamp(v)) + (N(u * 6, v * 6) - .5) * .18) * gap * .92;
        const off = amp * Math.sin(s / wl + i * .5) + (N(i * .3, s * sc / 30) - .5) * amp * 1.6;
        const c = base + off;
        if (w < wmin) { if (Ls.length > 1) path += seg(Ls, Rs); Ls.length = 0; Rs.length = 0; continue; }
        if (vert) { Ls.push([bb.x + c - w / 2, bb.y + s]); Rs.push([bb.x + c + w / 2, bb.y + s]); }
        else { Ls.push([bb.x + s, bb.y + c - w / 2]); Rs.push([bb.x + s, bb.y + c + w / 2]); }
      }
      if (Ls.length > 1) path += seg(Ls, Rs);
    }
    function seg(A, B) { let s = `M${A[0][0].toFixed(1)} ${A[0][1].toFixed(1)}`; for (let k = 1; k < A.length; k++) s += `L${A[k][0].toFixed(1)} ${A[k][1].toFixed(1)}`; for (let k = B.length - 1; k >= 0; k--) s += `L${B[k][0].toFixed(1)} ${B[k][1].toFixed(1)}`; return s + 'Z'; }
    g.appendChild(svgEl('path', { d: path, style: `fill:${paint(o.ink)}` }));
    shape.parentNode.insertBefore(g, shape);
    shape.style.fill = 'none';
    if (o.outline) { shape.style.stroke = paint(o.ink); if (!shape.getAttribute('stroke-width')) shape.setAttribute('stroke-width', '2'); }
    shape.__ilEngraved = g; shape.__ilClip = cp;
    return g;
  }
  function svgScale(svg) {
    const vb = svg.viewBox && svg.viewBox.baseVal; if (!vb || !vb.width) return 1;
    let w = svg.clientWidth, h = svg.clientHeight;
    if (!w || !h) { const r = svg.getBoundingClientRect(); w = r.width; h = r.height; }
    if (!w || !h) return 1;
    const par = svg.getAttribute('preserveAspectRatio') || '';
    return par.includes('none') ? Math.sqrt((w / vb.width) * (h / vb.height)) : (par.includes('slice') ? Math.max(w / vb.width, h / vb.height) : Math.min(w / vb.width, h / vb.height));
  }
  function engraveAll(ctx = doc) {
    $$('svg [data-engrave]', ctx).forEach(s => { if (!s.__ilEngraved) engrave(s); });
    $$('svg', ctx).filter(s => s.querySelector('[data-engrave]') && !s.__ilRO).forEach(s => {
      s.__ilRO = new ResizeObserver(() => { const k = svgScale(s); if (s.__ilScale && Math.abs(k / s.__ilScale - 1) > .12) reEngrave(s); });
      s.__ilRO.observe(s);
    });
  }
  function reEngrave(ctx = doc) { $$('svg [data-engrave]', ctx).forEach(s => { if (s.__ilEngraved) { s.__ilEngraved.remove(); s.__ilClip.remove(); s.__ilEngraved = null; } engrave(s); }); }

  /* ==========================================================================
     6. LINKS · squiggle arrows between elements
     <svg class="il-links" data-links="#a>#b, #b>#c" data-amp="5" data-waves="3"></svg>
     ========================================================================== */
  function wavyPath(x1, y1, x2, y2, amp = 5, waves = 3) {
    const dx = x2 - x1, dy = y2 - y1, len = Math.hypot(dx, dy) || 1, nx = -dy / len, ny = dx / len;
    const steps = Math.max(12, Math.round(len / 6)); let d = '';
    for (let k = 0; k <= steps; k++) {
      const t = k / steps, taper = Math.sin(Math.PI * t), off = amp * taper * Math.sin(t * Math.PI * 2 * waves);
      const x = x1 + dx * t + nx * off, y = y1 + dy * t + ny * off;
      d += (k ? ' L ' : 'M ') + x.toFixed(1) + ' ' + y.toFixed(1);
    }
    const a = Math.atan2(dy, dx), h = 10, sp = .5;
    d += ` M ${(x2 - h * Math.cos(a - sp)).toFixed(1)} ${(y2 - h * Math.sin(a - sp)).toFixed(1)} L ${x2.toFixed(1)} ${y2.toFixed(1)} L ${(x2 - h * Math.cos(a + sp)).toFixed(1)} ${(y2 - h * Math.sin(a + sp)).toFixed(1)}`;
    return { d, len: len * 1.15 + 30 };
  }
  function links(svg) {
    const d = svg.dataset, host = svg.parentElement, amp = d.amp != null ? +d.amp : 5, waves = +d.waves || 3, pad = d.pad != null ? +d.pad : 12;
    function ends(ra, rb) {
      const cya = ra.top + ra.height / 2, cxa = ra.left + ra.width / 2;
      if (!(ra.left < rb.right && rb.left < ra.right)) {            // side by side: leave from the facing sides
        const right = ra.right <= rb.left;
        const p1 = { x: right ? ra.right + pad : ra.left - pad, y: cya };
        return [p1, { x: right ? rb.left - pad : rb.right + pad, y: clamp(cya, rb.top + 8, rb.bottom - 8) }];
      }
      const below = ra.bottom <= rb.top;                            // stacked: leave from top or bottom
      const p1 = { x: cxa, y: below ? ra.bottom + pad : ra.top - pad };
      return [p1, { x: clamp(cxa, rb.left + 8, rb.right - 8), y: below ? rb.top - pad : rb.bottom + pad }];
    }
    // layout boxes relative to host, ignoring transforms, so arrows land where elements settle
    function box(el) {
      let x = 0, y = 0, e = el;
      while (e && e !== host) {
        x += e.offsetLeft; y += e.offsetTop;
        const op = e.offsetParent;
        if (!op || !(op === host || host.contains(op))) { e = null; break; }
        e = op;
      }
      if (e !== host) { const hr = host.getBoundingClientRect(), r = el.getBoundingClientRect(); return { left: r.left - hr.left, top: r.top - hr.top, right: r.right - hr.left, bottom: r.bottom - hr.top, width: r.width, height: r.height }; }
      return { left: x, top: y, right: x + el.offsetWidth, bottom: y + el.offsetHeight, width: el.offsetWidth, height: el.offsetHeight };
    }
    function draw() {
      const hr = { width: host.clientWidth, height: host.clientHeight }; svg.setAttribute('viewBox', `0 0 ${hr.width} ${hr.height}`); svg.innerHTML = '';
      (d.links || '').split(',').map(s => s.trim()).filter(Boolean).forEach((pair, i) => {
        const [a, b] = pair.split('>').map(s => host.querySelector(s.trim()));
        if (!a || !b) return;
        const [p1, p2] = ends(box(a), box(b));
        const w = wavyPath(p1.x, p1.y, p2.x, p2.y, amp, waves);
        const path = svgEl('path', { d: w.d }); path.style.setProperty('--len', Math.round(w.len)); svg.style.setProperty('--i', i);
        svg.appendChild(path);
      });
    }
    draw(); new ResizeObserver(draw).observe(host); redrawers.add(draw);
    let tq = 0; host.addEventListener('transitionend', e => { if (/transform|translate|scale|rotate/.test(e.propertyName)) { clearTimeout(tq); tq = setTimeout(draw, 40); } });
    return { redraw: draw };
  }

  /* ==========================================================================
     7. HOLD · press and hold. Fills a red ring, then adds .is-done to target.
     Never gates content: scrolling past completes it.
     ========================================================================== */
  function hold(btn) {
    const dur = +btn.dataset.dur || 1100;
    const target = (btn.dataset.hold && doc.querySelector(btn.dataset.hold)) || btn.closest('[data-scene]') || btn.parentElement;
    const C = 2 * Math.PI * 46;
    const ring = svgEl('svg', { viewBox: '0 0 100 100', 'aria-hidden': 'true' });
    const circ = svgEl('circle', { cx: 50, cy: 50, r: 46, 'stroke-dasharray': C.toFixed(1), 'stroke-dashoffset': C.toFixed(1) });
    ring.appendChild(circ); btn.appendChild(ring);
    if (!btn.getAttribute('aria-label')) btn.setAttribute('aria-label', btn.textContent.trim() + ' (press and hold)');
    let k = 0, dir = 0, raf = 0, lastT = 0, done = false;
    const set = () => { circ.setAttribute('stroke-dashoffset', (C * (1 - k)).toFixed(1)); btn.style.setProperty('--k', k.toFixed(3)); target.style.setProperty('--hold', k.toFixed(3)); };
    const finish = () => { if (done) return; done = true; k = 1; set(); btn.classList.add('is-done'); btn.setAttribute('aria-pressed', 'true'); target.classList.add('is-done'); target.dispatchEvent(new CustomEvent('inkline:hold', { bubbles: true })); };
    function tick(ts) {
      const dt = lastT ? ts - lastT : 16; lastT = ts;
      k = clamp(k + dir * dt / (dir > 0 ? dur : dur * .45)); set();
      if (k >= 1) { finish(); raf = 0; return; }
      if ((dir < 0 && k <= 0) || dir === 0) { raf = 0; return; }
      raf = requestAnimationFrame(tick);
    }
    const go = (v) => { if (done) return; dir = v; btn.classList.toggle('is-holding', v > 0); if (!motionOn() && v > 0) { finish(); return; } if (!raf) { lastT = 0; raf = requestAnimationFrame(tick); } };
    btn.addEventListener('pointerdown', e => { e.preventDefault(); btn.setPointerCapture && btn.setPointerCapture(e.pointerId); go(1); });
    ['pointerup', 'pointercancel', 'lostpointercapture'].forEach(ev => btn.addEventListener(ev, () => go(-1)));
    btn.addEventListener('keydown', e => { if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) { e.preventDefault(); go(1); } });
    btn.addEventListener('keyup', e => { if (e.key === ' ' || e.key === 'Enter') go(-1); });
    btn.addEventListener('contextmenu', e => e.preventDefault());
    new IntersectionObserver(es => es.forEach(en => { if (!en.isIntersecting && en.boundingClientRect.bottom < 0) finish(); })).observe(target);
    if (btn.hasAttribute('data-follow') && matchMedia('(pointer:fine)').matches) {
      let tx = 0, ty = 0, x = 0, y = 0, on = false, fr = 0;
      const loop = () => { x = lerp(x, tx, .14); y = lerp(y, ty, .14); btn.style.setProperty('--hx', x.toFixed(1) + 'px'); btn.style.setProperty('--hy', y.toFixed(1) + 'px'); fr = (on && Math.hypot(tx - x, ty - y) > .3) ? requestAnimationFrame(loop) : 0; };
      const box = btn.offsetParent || target, r0 = () => box.getBoundingClientRect();
      const st = (btn.dataset.start || '.8,.76').split(',').map(Number);
      const init = () => { const r = r0(); tx = x = r.width * st[0]; ty = y = Math.min(r.height, innerHeight) * st[1]; on = true; loop(); on = false; };
      init();
      box.addEventListener('pointermove', e => { if (btn.classList.contains('is-holding')) return; const r = r0(); tx = e.clientX - r.left; ty = e.clientY - r.top; on = true; if (!fr) fr = requestAnimationFrame(loop); });
    }
    return { finish };
  }

  /* ==========================================================================
     8. SCROLL · progress, parallax, step captions, curtains, page rail
     ========================================================================== */
  let scenes = [], depthEls = [], ticking = false;
  function measure() {
    const vh = innerHeight, on = motionOn();
    for (const s of scenes) {
      let p;
      if (!on) p = s.dataset.rest != null ? +s.dataset.rest : 1;
      else {
        const r = s.getBoundingClientRect();
        p = s.classList.contains('scene--pin') ? clamp(-r.top / Math.max(1, r.height - vh)) : clamp((vh - r.top) / (vh + r.height));
      }
      if (s.__p === p) continue; s.__p = p;
      s.style.setProperty('--p', p.toFixed(4));
      if (s.__steps) for (const el of s.__steps) { el.classList.toggle('is-on', p >= el.__a && p <= el.__b); }
      if (s.__ilField) s.__ilField.setProgress(p);
      if (s.__fields) for (const f of s.__fields) f.__ilField && f.__ilField.setProgress(p);
      if (s.__layers) for (const L of s.__layers) L.style.zIndex = String(Math.round(10000 + L.__z0 + L.__dz * p));
    }
    for (const el of depthEls) {
      const sc = el.__scene; const p = sc ? (sc.__p ?? .5) : .5;
      const dpt = +el.dataset.depth; el.style.translate = on ? `0 ${((.5 - p) * dpt * vh * .9).toFixed(1)}px` : '0 0';
    }
    chromeProbe(vh); navSync(vh);
    const max = Math.max(1, doc.documentElement.scrollHeight - vh);
    const deck = doc.querySelector('.il-deck');
    const pp = deck ? deck.scrollTop / Math.max(1, deck.scrollHeight - deck.clientHeight) : scrollY / max;
    root.style.setProperty('--page-p', clamp(pp).toFixed(4));
    ticking = false;
  }
  const onScroll = () => { if (!ticking) { ticking = true; requestAnimationFrame(measure); } };

  /* ---------- nav: aria-current follows the section in view ---------- */
  let navLinks = [];
  function navSync(vh) {
    if (!navLinks.length) return;
    let cur = navLinks[0];
    for (const l of navLinks) { if (l.__t && l.__t.getBoundingClientRect().top <= vh * .5) cur = l; }
    for (const l of navLinks) { if (l === cur) l.setAttribute('aria-current', 'true'); else l.removeAttribute('aria-current'); }
  }

  /* ---------- chrome color follows whatever scene sits under it ---------- */
  let zones = [], chromeCache = {};
  function chromeProbe(vh) {
    const probes = [['--chrome-top', 34], ['--chrome-mid', vh / 2], ['--chrome-bot', vh - 34]];
    for (const [name, y] of probes) {
      let hit = null;
      for (const z of zones) {
        const r = z.getBoundingClientRect(); let t = r.top, b = r.bottom;
        if (z.dataset.edge != null && !z.dataset.scene) { if (z.dataset.side === 'top') b = t + r.height * .4; else t = b - r.height * .55; }
        if (t <= y && b > y) hit = z;
      }
      if (!hit) continue;
      if (hit.dataset.edge != null && !hit.dataset.scene) {
        const sc = hit.closest('[data-scene]') || hit, sib = (hit.dataset.side === 'top' ? sc.previousElementSibling : sc.nextElementSibling);
        if (sib) hit = sib; else continue;
      }
      const flip = hit.dataset.chromeFlip != null && (hit.__p ?? 0) > +hit.dataset.chromeFlip;
      const key = (hit.__zid || (hit.__zid = ++uid)) + (flip ? 'b' : 'f') + root.dataset.theme;
      if (chromeCache[name] === key) continue; chromeCache[name] = key;
      root.style.setProperty(name, getComputedStyle(hit).getPropertyValue(flip ? '--bg' : '--fg').trim() || 'currentColor');
    }
  }

  /* ---------- pointer tilt (3D) ---------- */
  function tilt(stage) {
    const max = +stage.dataset.tilt || 5; let rx = 0, ry = 0, tx = 0, ty = 0, raf = 0;
    stage.style.transformStyle = 'preserve-3d';
    $$('[data-z]', stage).forEach(c => { c.style.transform = `translateZ(${c.dataset.z}px)`; });
    const loop = () => { rx = lerp(rx, tx, .08); ry = lerp(ry, ty, .08); stage.style.transform = `perspective(1200px) rotateX(${rx.toFixed(2)}deg) rotateY(${ry.toFixed(2)}deg)`; raf = (Math.abs(rx - tx) + Math.abs(ry - ty) > .01) ? requestAnimationFrame(loop) : 0; };
    const host = stage.closest('[data-scene]') || stage.parentElement;
    host.addEventListener('pointermove', e => { if (!motionOn() || e.pointerType !== 'mouse') return; const r = host.getBoundingClientRect(); ty = ((e.clientX - r.left) / r.width - .5) * 2 * max; tx = -((e.clientY - r.top) / r.height - .5) * 2 * max; if (!raf) raf = requestAnimationFrame(loop); });
    host.addEventListener('pointerleave', () => { tx = ty = 0; if (!raf) raf = requestAnimationFrame(loop); });
  }

  /* ---------- reveals ---------- */
  function reveals(ctx = doc) {
    const els = $$('[data-reveal]', ctx);
    const groups = new Map();
    els.forEach(el => { const k = el.parentElement; const n = groups.get(k) || 0; if (el.style.getPropertyValue('--i') === '') el.style.setProperty('--i', n); groups.set(k, n + 1); });
    const io = new IntersectionObserver(es => es.forEach(en => { if (en.isIntersecting) { en.target.classList.add('is-in'); io.unobserve(en.target); } }), { threshold: .18, rootMargin: '0px 0px -6% 0px' });
    // first frame is complete: whatever is on screen at load shows instantly, no animation
    root.classList.add('il-instant');
    const vh = innerHeight;
    els.forEach(el => {
      if (el.dataset.reveal === 'draw') $$('path', el).forEach(p => { try { p.style.setProperty('--len', Math.ceil(p.getTotalLength()) + 2); } catch (e) {} });
      const r = el.getBoundingClientRect();
      if (r.top < vh && r.bottom > 0) el.classList.add('is-in'); else io.observe(el);
    });
    requestAnimationFrame(() => requestAnimationFrame(() => root.classList.remove('il-instant')));
  }

  /* ---------- boil: hand-drawn shimmer at 8fps ---------- */
  function boil() {
    const s = svgEl('svg', { width: 0, height: 0, 'aria-hidden': 'true', style: 'position:absolute;width:0;height:0' });
    s.innerHTML = '<filter id="il-boil"><feTurbulence type="fractalNoise" baseFrequency="0.035" numOctaves="2" seed="1"/><feDisplacementMap in="SourceGraphic" scale="2.4" xChannelSelector="R" yChannelSelector="G"/></filter>';
    doc.body.appendChild(s);
    const tb = s.querySelector('feTurbulence'); let seed = 1;
    setInterval(() => { if (motionOn() && !doc.hidden) { seed = (seed % 6) + 1; tb.setAttribute('seed', seed); } }, 125);
  }

  /* ---------- theme + motion toggles ---------- */
  function setTheme(t) { root.dataset.theme = t; store.set('theme', t); chromeCache = {}; requestAnimationFrame(() => { redrawAll(); measure(); }); }
  function setMotion(m) { root.dataset.motion = m; store.set('motion', m); scenes.forEach(s => s.__p = null); measure(); $$('[data-reveal]').forEach(el => el.classList.add('is-in')); }
  function chrome() {
    $$('[data-il="theme"]').forEach(b => {
      b.setAttribute('aria-label', 'Switch light or dark');
      if (!b.innerHTML.trim()) b.innerHTML = '<svg width="18" height="18" viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="8" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M10 2a8 8 0 0 1 0 16z" fill="currentColor"/></svg>';
      b.addEventListener('click', () => setTheme(root.dataset.theme === 'dark' ? 'light' : 'dark'));
    });
    $$('[data-il="motion"]').forEach(b => {
      b.setAttribute('aria-label', 'Pause or play motion');
      if (!b.innerHTML.trim()) b.innerHTML = '<span class="il-bars" aria-hidden="true"><i></i><i></i><i></i><i></i></span>';
      b.addEventListener('click', () => setMotion(motionOn() ? 'off' : 'on'));
    });
  }

  /* ---------- slides ---------- */
  function deck(dk) {
    const slides = $$(':scope > .slide', dk); if (!slides.length) return;
    const counter = doc.querySelector('.il-count'); let idx = 0, timer = 0;
    const pad = n => String(n).padStart(2, '0');
    const go = (i) => { idx = clamp(i, 0, slides.length - 1); slides[idx].scrollIntoView({ behavior: motionOn() ? 'smooth' : 'auto' }); };
    const io = new IntersectionObserver(es => es.forEach(en => { if (en.isIntersecting) { idx = slides.indexOf(en.target); if (counter) counter.textContent = `${pad(idx + 1)} / ${pad(slides.length)}`; } }), { root: dk, threshold: .6 });
    slides.forEach(s => io.observe(s));
    const stopAuto = () => { if (timer) { clearInterval(timer); timer = 0; } };
    doc.addEventListener('keydown', e => {
      const k = e.key;
      if (e.target.closest('input,textarea,select,[contenteditable]') || (e.target.closest('button,a') && (k === ' ' || k === 'Enter'))) return;
      if (['ArrowRight', 'ArrowDown', 'PageDown', ' '].includes(k)) { e.preventDefault(); stopAuto(); go(idx + 1); }
      else if (['ArrowLeft', 'ArrowUp', 'PageUp'].includes(k)) { e.preventDefault(); stopAuto(); go(idx - 1); }
      else if (k === 'Home') { e.preventDefault(); stopAuto(); go(0); }
      else if (k === 'End') { e.preventDefault(); stopAuto(); go(slides.length - 1); }
    });
    ['wheel', 'touchstart', 'pointerdown'].forEach(ev => dk.addEventListener(ev, stopAuto, { passive: true }));
    const auto = +dk.dataset.autoplay;
    if (auto && motionOn()) timer = setInterval(() => { if (idx >= slides.length - 1) stopAuto(); else go(idx + 1); }, auto * 1000);
    dk.addEventListener('scroll', onScroll, { passive: true });
  }

  /* ---------- toast: a caption slip that confirms one action ---------- */
  let toastEl = null, toastT = 0;
  function toast(html, ms = 2200) {
    if (!toastEl) { toastEl = doc.createElement('p'); toastEl.className = 'cap toast'; toastEl.setAttribute('role', 'status'); doc.body.appendChild(toastEl); }
    toastEl.innerHTML = html; toastEl.classList.remove('is-on'); void toastEl.offsetWidth; toastEl.classList.add('is-on');
    clearTimeout(toastT); toastT = setTimeout(() => toastEl.classList.remove('is-on'), ms);
  }

  /* ==========================================================================
     INIT
     ========================================================================== */
  function init() {
    root.classList.add('il-js');
    const st = store.get('theme'); if (st === 'light' || st === 'dark') root.dataset.theme = st; else if (!root.dataset.theme) root.dataset.theme = darkMQ.matches ? 'dark' : 'light';
    const sm = store.get('motion'); root.dataset.motion = sm || (reduceMQ.matches ? 'off' : 'on');
    scenes = $$('[data-scene]');
    scenes.forEach(s => {
      const steps = $$('[data-at]', s); steps.forEach(el => { const [a, b] = el.dataset.at.split('-').map(Number); el.__a = a; el.__b = isNaN(b) ? 1 : b; }); s.__steps = steps;
      s.__fields = $$('[data-progress="scroll"]', s).filter(f => f !== s);
      const layers = $$('.layer', s);
      if (layers.length) { layers.forEach(L => { const cs = getComputedStyle(L); L.__z0 = parseFloat(cs.getPropertyValue('--z0')) || 0; L.__dz = parseFloat(cs.getPropertyValue('--dz')) || 0; }); s.__layers = layers; }
    });
    zones = $$('[data-scene], footer[data-tone], [data-chrome-zone], [data-edge]');
    navLinks = $$('.il-nav a[href^="#"]').filter(l => { const id = l.getAttribute('href').slice(1); l.__t = id && doc.getElementById(id); return !!l.__t; });
    depthEls = $$('[data-depth]'); depthEls.forEach(el => el.__scene = el.closest('[data-scene]'));
    $$('[data-field]').forEach(el => field(el));
    $$('[data-ridge]').forEach(el => ridge(el));
    $$('[data-edge]').forEach(el => edge(el));
    $$('[data-speed]').forEach(el => speed(el));
    engraveAll();
    $$('svg.il-links').forEach(links);
    $$('.hold').forEach(hold);
    $$('[data-tilt]').forEach(tilt);
    $$('.il-deck').forEach(deck);
    reveals(); boil(); chrome();
    addEventListener('scroll', onScroll, { passive: true });
    addEventListener('resize', onScroll);
    darkMQ.addEventListener && darkMQ.addEventListener('change', e => { if (!store.get('theme')) setTheme(e.matches ? 'dark' : 'light'); });
    if (doc.fonts && doc.fonts.ready) doc.fonts.ready.then(() => { redrawAll(); onScroll(); });
    measure();
    if (!motionOn()) $$('[data-reveal]').forEach(el => el.classList.add('is-in'));
  }

  global.Inkline = { init, field, ridge, edge, speed, engrave, engraveAll, reEngrave, links, toast, hold, wavyPath, makeNoise, rng, setTheme, setMotion, redrawAll, TONES };
  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', init); else init();
})(window);
