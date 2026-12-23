/* Fluid effects, the arithmetic (public/animations/fluid.js draws with it; test/unit/fluid-core.test.js checks it).
   No DOM in here: springs, the keyframes of a stretching "goo" thumb, and the displacement map of a glass rim.
   Ideas after fluid-goo (MIT, https://fluid-goo.oopsiedoopsie.dev): springs written as CSS linear(), selectors that
   stretch like a drop, a refracting glass rim. Written from scratch, no code copied. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.BFFluidCore = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const r3 = v => Math.round(v * 1000) / 1000;

  /** A damped spring from 0 to 1, stepped until it rests. Returns the positions, one per `dt` seconds, and the time it took. */
  function spring({ stiffness = 170, damping = 20, mass = 1, dt = 1 / 120, max = 3 } = {}) {
    let x = 0, v = 0, t = 0; const pts = [0];
    while (t < max) {
      // semi-implicit Euler: stable for these stiffnesses at 120 steps a second
      const a = (-stiffness * (x - 1) - damping * v) / mass;
      v += a * dt; x += v * dt; t += dt; pts.push(x);
      if (Math.abs(x - 1) < 0.0015 && Math.abs(v) < 0.01) break;
    }
    pts[pts.length - 1] = 1;
    return { pts, duration: Math.round(t * 1000) };
  }

  /** The spring as a CSS easing: linear(0, 0.08 2%, …, 1), with at most `points` stops. */
  function springEasing(opts = {}, points = 36) {
    const { pts, duration } = spring(opts);
    const n = pts.length - 1, step = Math.max(1, Math.ceil(n / points)), out = [];
    for (let i = 0; i <= n; i += step) out.push(`${r3(pts[i])} ${r3(i / n * 100)}%`);
    if (!out[out.length - 1].endsWith(' 100%')) out.push('1 100%');
    out[0] = '0';
    return { easing: `linear(${out.join(', ')})`, duration };
  }

  /** The value of a spring at progress p (0..1 of its duration), from its sampled positions. */
  function at(pts, p) {
    const f = clamp(p, 0, 1) * (pts.length - 1), i = Math.floor(f);
    return i >= pts.length - 1 ? pts[pts.length - 1] : lerp(pts[i], pts[i + 1], f - i);
  }

  /** Keyframes for a thumb that flows from one rect to another like a drop: the edge in front is pulled by a stiff spring,
   *  the edge behind follows on a softer one, so it stretches on the way and settles; while it is long it gets a little
   *  thinner (its volume stays about the same). Rects are { x, y, w, h } in px. Returns { frames, duration }. */
  function gooFrames(from, to, { lead = { stiffness: 340, damping: 26 }, trail = { stiffness: 210, damping: 22 }, steps = 28, squash = 0.12 } = {}) {
    const L = spring(lead), T = spring(trail), duration = Math.max(L.duration, T.duration);
    const right = to.x + to.w / 2 >= from.x + from.w / 2;
    const frames = [];
    for (let i = 0; i <= steps; i++) {
      const tt = i / steps * duration;
      const pl = at(L.pts, tt / L.duration), pt = at(T.pts, tt / T.duration);
      // the front edge uses the lead spring, the back edge the trailing one
      const l = lerp(from.x, to.x, right ? pt : pl), r = lerp(from.x + from.w, to.x + to.w, right ? pl : pt);
      const plain = lerp(from.w, to.w, (pl + pt) / 2);
      const w = Math.max(r - l, Math.min(from.w, to.w) * 0.6);
      const stretch = plain > 0 ? clamp(w / plain - 1, 0, 1.5) : 0;
      const hh = lerp(from.h, to.h, pl), h = hh * clamp(1 - squash * stretch, 0.78, 1);
      const y = lerp(from.y, to.y, pl) + (hh - h) / 2;
      frames.push({ transform: `translate(${r3(l)}px,${r3(y)}px)`, width: `${r3(w)}px`, height: `${r3(h)}px` });
    }
    frames[frames.length - 1] = { transform: `translate(${to.x}px,${to.y}px)`, width: `${to.w}px`, height: `${to.h}px` };
    return { frames, duration };
  }

  /** Signed distance from point (px, py) to a rounded rect of w×h with corner radius r: negative inside. Also the outward normal. */
  function roundRect(px, py, w, h, r) {
    const hx = w / 2 - r, hy = h / 2 - r;
    const qx = Math.abs(px - w / 2) - hx, qy = Math.abs(py - h / 2) - hy;
    const sx = Math.sign(px - w / 2) || 1, sy = Math.sign(py - h / 2) || 1;
    if (qx > 0 && qy > 0) { const d = Math.hypot(qx, qy); return { d: d - r, nx: sx * qx / d, ny: sy * qy / d }; }
    if (qx > qy) return { d: qx - r, nx: sx, ny: 0 };
    return { d: qy - r, nx: 0, ny: sy };
  }

  /** The displacement map of a glass slab with a rounded rim, as RGBA bytes (w×h). Red and green carry the x and y shift
   *  (128 = none): inside the bezel the backdrop is pulled inwards, the most at the very edge, like light bent by a curved
   *  rim. The flat middle stays 128/128, so the text under the glass does not swim. */
  function refractMap(w, h, radius, bezel = 16) {
    w = Math.max(1, Math.round(w)); h = Math.max(1, Math.round(h));
    const r = clamp(radius, 0, Math.min(w, h) / 2), b = Math.max(1, Math.min(bezel, Math.min(w, h) / 2));
    const px = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      // the flat middle (away from the edges and outside the corner squares) needs no geometry
      if (x >= b && x < w - b && y >= b && y < h - b && !((x < r || x >= w - r) && (y < r || y >= h - r))) { px[i] = px[i + 1] = px[i + 2] = 128; px[i + 3] = 255; continue; }
      const s = roundRect(x + 0.5, y + 0.5, w, h, r);
      let dx = 0, dy = 0; const inside = -s.d;
      if (inside >= 0 && inside < b) {
        const t = 1 - inside / b, m = t * t * (3 - 2 * t); // smooth: strongest at the rim, none where the bezel ends
        dx = -s.nx * m; dy = -s.ny * m;
      }
      px[i] = Math.round(128 + dx * 127); px[i + 1] = Math.round(128 + dy * 127); px[i + 2] = 128; px[i + 3] = 255;
    }
    return { w, h, data: px };
  }

  return { clamp, lerp, spring, springEasing, at, gooFrames, roundRect, refractMap };
});
