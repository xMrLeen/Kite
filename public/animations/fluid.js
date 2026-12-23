/* Fluid effects for Chorus (styles: fluid.css, arithmetic: fluid-core.js).
   1. Goo segments: the thumb under the chosen segment flows like a drop on two springs (the Studio .sx-thumb, or our own
      .fx-goo-thumb where the look has none).
   2. Springs as CSS easings (--fx-spring, --fx-spring-soft on :root) for anyone who wants them.
   3. Switches squash while the knob crosses.
   4. A soft drop where you press a button.
   5. Liquid glass: floating glass (dialogs, palette, menus, notices) bends the backdrop at its rim. Chromium only (Electron,
      Chrome, Edge): it is an SVG filter inside backdrop-filter, which other engines do not draw.
   6. BFFluid.loader(): a goo loader of three drops.
   Always on, with no switch (the animations are fixed as they are, public/motion.js). Motion needs no "reduce motion" in the
   system; the glass rim is no motion and only needs the glass look (html.glass). */
(function () {
  'use strict';
  const C = window.BFFluidCore; if (!C) return;
  const doc = document.documentElement, NS = 'http://www.w3.org/2000/svg';
  const de = /^de\b/i.test((() => { try { return localStorage.chorusLang || navigator.language || ''; } catch { return navigator.language || ''; } })());
  const t = (d, e) => de ? d : e;
  const reduce = matchMedia('(prefers-reduced-motion: reduce)');
  const ua = navigator.userAgent || '';
  const chromium = /\bChrome\/\d+/.test(ua) && !/\b(CriOS|FxiOS)\b/.test(ua) && CSS.supports('backdrop-filter', 'blur(1px) url(#a)');

  const want = { goo: true, glass: false }; // no liquid glass since 2026-12-14 (public/flat.css)
  const gooOn = () => want.goo && doc.classList.contains('fx') && !reduce.matches && !document.hidden;
  const glassOn = () => want.glass && chromium && doc.classList.contains('glass');

  /* ── springs as CSS custom properties ── */
  const SPR = { stiffness: 260, damping: 18 }, SOFT = { stiffness: 170, damping: 14 };
  { const a = C.springEasing(SPR), b = C.springEasing(SOFT);
    doc.style.setProperty('--fx-spring', a.easing); doc.style.setProperty('--fx-spring-dur', a.duration + 'ms');
    doc.style.setProperty('--fx-spring-soft', b.easing); doc.style.setProperty('--fx-spring-soft-dur', b.duration + 'ms'); }

  /* ── the SVG that holds our filters ── */
  let defs = null;
  function svgDefs() {
    if (defs && defs.isConnected) return defs;
    const svg = document.createElementNS(NS, 'svg'); svg.id = 'fxDefs'; svg.setAttribute('aria-hidden', 'true'); svg.setAttribute('focusable', 'false');
    svg.innerHTML = `<defs><filter id="fx-goo" x="-20%" y="-50%" width="140%" height="200%" color-interpolation-filters="sRGB">
      <feGaussianBlur in="SourceGraphic" stdDeviation="2.4" result="b"/>
      <feColorMatrix in="b" type="matrix" values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 16 -6" result="g"/>
      <feComposite in="SourceGraphic" in2="g" operator="atop"/></filter></defs>`;
    document.body.appendChild(svg); defs = svg.firstChild; return defs;
  }

  /* ── 1. goo thumbs ── */
  const rectOf = el => ({ x: el.offsetLeft, y: el.offsetTop, w: el.offsetWidth, h: el.offsetHeight });
  const same = (a, b) => a && b && Math.abs(a.x - b.x) < 0.5 && Math.abs(a.y - b.y) < 0.5 && Math.abs(a.w - b.w) < 0.5 && Math.abs(a.h - b.h) < 0.5;
  const running = new WeakMap();
  function flow(th, from, to) {
    const prev = running.get(th); if (prev) prev.cancel();
    if (!from || same(from, to) || !gooOn() || Math.abs(from.x - to.x) + Math.abs(from.y - to.y) < 2) return;
    const { frames, duration } = C.gooFrames(from, to);
    const a = th.animate(frames, { duration, easing: 'linear' });
    running.set(th, a); a.onfinish = a.oncancel = () => { if (running.get(th) === a) running.delete(th); };
  }
  // the Studio thumb (public/studio.js places it with inline styles): we watch its style and let it flow to the new place
  const sxSeen = new WeakSet(), sxState = new WeakMap();
  const parseRect = th => { const m = /translate\(\s*(-?[\d.]+)px\s*,\s*(-?[\d.]+)px/.exec(th.style.transform || ''); return m ? { x: +m[1], y: +m[2], w: parseFloat(th.style.width) || 0, h: parseFloat(th.style.height) || 0 } : null; };
  const activeIn = box => box.querySelector(':scope>button.active, :scope>.wstab.active');
  function watchSx(th) {
    if (sxSeen.has(th)) return; sxSeen.add(th);
    sxState.set(th, { r: parseRect(th), a: activeIn(th.parentElement) });
    new MutationObserver(() => {
      const st = sxState.get(th), r = parseRect(th), a = th.parentElement && activeIn(th.parentElement);
      if (!r) return;
      // flow only when another segment was chosen; a thumb that only follows the layout moves straight
      if (st && st.r && st.a && a && st.a !== a && !th.classList.contains('sx-jump') && th.style.opacity !== '0') flow(th, st.r, r);
      sxState.set(th, { r, a });
    }).observe(th, { attributes: true, attributeFilter: ['style'] });
  }
  // our own thumb in a .seg where the look draws the chosen segment as a plain background
  const segState = new WeakMap();
  function skin(seg, th, active) { // the thumb wears what the look gives the chosen button (read with its transition held, or we would read its start)
    const tr = active.style.transition; active.style.transition = 'none';
    seg.classList.remove('fx-goo-seg');
    const cs = getComputedStyle(active);
    th.style.background = cs.backgroundColor === 'rgba(0, 0, 0, 0)' ? cs.backgroundImage : cs.backgroundColor;
    th.style.boxShadow = cs.boxShadow; th.style.borderRadius = cs.borderTopLeftRadius;
    seg.classList.add('fx-goo-seg'); void active.offsetWidth; active.style.transition = tr;
  }
  function ownThumb(seg) {
    const active = seg.querySelector(':scope>button.active');
    let th = seg.querySelector(':scope>.fx-goo-thumb');
    if (!active || !active.offsetParent) { if (th) th.style.opacity = '0'; return; }
    let st = segState.get(seg);
    if (!th) {
      th = document.createElement('i'); th.className = 'fx-goo-thumb'; th.setAttribute('aria-hidden', 'true');
      seg.prepend(th); st = { r: null, a: null, look: '' }; segState.set(seg, st);
    }
    const look = doc.className;
    if (st.look !== look) { skin(seg, th, active); st.look = look; }
    const r = rectOf(active);
    if (same(r, st.r) && st.a === active) return;
    th.style.transform = `translate(${r.x}px,${r.y}px)`; th.style.width = r.w + 'px'; th.style.height = r.h + 'px'; th.style.opacity = '1';
    if (st.a && st.a !== active && st.a.isConnected) flow(th, st.r, r);
    st.r = r; st.a = active;
  }
  function dropOwn() {
    for (const th of document.querySelectorAll('.fx-goo-thumb')) { const seg = th.parentElement; th.remove(); if (seg) { seg.classList.remove('fx-goo-seg'); segState.delete(seg); } }
  }
  function thumbs() {
    for (const th of document.querySelectorAll('.sx-thumb')) watchSx(th);
    if (!want.goo || doc.classList.contains('sx')) { dropOwn(); return; }
    for (const seg of document.querySelectorAll('.view .seg, .modal .seg')) { if (seg.offsetParent && !seg.classList.contains('sx-th')) ownThumb(seg); }
  }

  /* ── 3. switches squash ── */
  document.addEventListener('change', e => {
    const inp = e.target; if (!gooOn() || !inp || inp.type !== 'checkbox' || !inp.closest('.toggle')) return;
    const tr = inp.nextElementSibling; if (!tr || !tr.classList.contains('track')) return;
    tr.classList.remove('fx-sq'); void tr.offsetWidth; tr.classList.add('fx-sq');
    clearTimeout(tr._fxSq); tr._fxSq = setTimeout(() => tr.classList.remove('fx-sq'), 1200);
  }, true);

  /* ── 4. a soft drop where you press ── */
  const PRESS = '.btn, .icon-btn, .preset';
  document.addEventListener('pointerdown', e => {
    if (!gooOn() || e.button !== 0) return;
    const el = e.target.closest && e.target.closest(PRESS);
    if (!el || el.disabled || el.getAttribute('aria-disabled') === 'true') return;
    const b = el.getBoundingClientRect(); if (b.width < 8 || b.height < 8 || b.width * b.height > 120000) return;
    if (getComputedStyle(el).position === 'static') el.classList.add('fx-rip-host');
    const x = e.clientX - b.left, y = e.clientY - b.top, d = 2 * Math.hypot(Math.max(x, b.width - x), Math.max(y, b.height - y));
    const box = document.createElement('span'); box.className = 'fx-ripple'; box.setAttribute('aria-hidden', 'true');
    const dot = document.createElement('i'); dot.style.width = dot.style.height = d + 'px';
    dot.style.setProperty('--x', (x - d / 2) + 'px'); dot.style.setProperty('--y', (y - d / 2) + 'px');
    box.appendChild(dot); el.appendChild(box);
    const up = () => { removeEventListener('pointerup', up, true); removeEventListener('pointercancel', up, true); box.classList.add('out'); setTimeout(() => box.remove(), 600); };
    addEventListener('pointerup', up, true); addEventListener('pointercancel', up, true);
  }, true);

  /* ── 5. liquid glass rim ── */
  const GLASS = '.modal-card, .v4-pal, .popover, .toast', BLUR_MAX = 24;
  const filters = new Map(); // key -> { id, users:Set }
  let fid = 0;
  function filterFor(w, h, r) {
    const key = `${w}x${h}r${r}`; let f = filters.get(key); if (f) return f;
    const bezel = Math.min(18, Math.max(8, r * 0.9)), m = C.refractMap(w, h, r, bezel);
    const cv = document.createElement('canvas'); cv.width = m.w; cv.height = m.h;
    const ctx = cv.getContext('2d'); const img = ctx.createImageData(m.w, m.h); img.data.set(m.data); ctx.putImageData(img, 0, 0);
    const id = 'fx-refract-' + (++fid), s = Math.min(36, 16 + bezel);
    const el = document.createElementNS(NS, 'filter');
    el.setAttribute('id', id); el.setAttribute('x', '0'); el.setAttribute('y', '0'); el.setAttribute('width', m.w); el.setAttribute('height', m.h);
    el.setAttribute('filterUnits', 'userSpaceOnUse'); el.setAttribute('color-interpolation-filters', 'sRGB');
    // three slightly different strengths, one per colour: the rim splits light a little, like real glass
    el.innerHTML = `<feImage href="${cv.toDataURL('image/png')}" x="0" y="0" width="${m.w}" height="${m.h}" preserveAspectRatio="none" result="map"/>` +
      [['r', s * 0.94, '1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0'], ['g', s, '0 0 0 0 0  0 1 0 0 0  0 0 0 0 0  0 0 0 1 0'], ['b', s * 1.06, '0 0 0 0 0  0 0 0 0 0  0 0 1 0 0  0 0 0 1 0']]
        .map(([c, k, mx]) => `<feDisplacementMap in="SourceGraphic" in2="map" scale="${k.toFixed(2)}" xChannelSelector="R" yChannelSelector="G" result="${c}0"/><feColorMatrix in="${c}0" type="matrix" values="${mx}" result="${c}"/>`).join('') +
      `<feComposite in="r" in2="g" operator="arithmetic" k2="1" k3="1" result="rg"/><feComposite in="rg" in2="b" operator="arithmetic" k2="1" k3="1"/>`;
    svgDefs().appendChild(el);
    f = { id, key, el, users: new Set() }; filters.set(key, f); return f;
  }
  const glassed = new Set(); let ro = null;
  function unglass(el) {
    const f = el._fxF; if (f) { f.users.delete(el); el._fxF = null; }
    el.style.removeProperty('backdrop-filter'); el.style.removeProperty('-webkit-backdrop-filter'); glassed.delete(el); if (ro) ro.unobserve(el);
  }
  function glass(el) {
    if (!glassOn() || !el.isConnected || !el.offsetParent && getComputedStyle(el).position !== 'fixed') return unglass(el);
    const w = Math.round(el.offsetWidth), h = Math.round(el.offsetHeight);
    if (w < 24 || h < 24 || w * h > 1.6e6) return unglass(el);
    el.style.removeProperty('backdrop-filter'); el.style.removeProperty('-webkit-backdrop-filter');
    const base = getComputedStyle(el).backdropFilter;
    if (!base || base === 'none' || /url\(/.test(base)) { if (el._fxF) unglass(el); return; }
    const r = Math.round(Math.min(parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0, Math.min(w, h) / 2));
    const f = filterFor(w, h, r);
    if (el._fxF && el._fxF !== f) el._fxF.users.delete(el);
    el._fxF = f; f.users.add(el);
    // under a very strong blur the bent rim would melt away: the blur is held at 24 px at most while the rim refracts
    const v = /blur\([^)]*\)/.test(base) ? base.replace(/blur\(([\d.]+)px\)/, (_, px) => `blur(${Math.min(+px, BLUR_MAX)}px) url(#${f.id})`) : `url(#${f.id}) ${base}`;
    el.style.setProperty('backdrop-filter', v);
    if (!glassed.has(el)) { glassed.add(el); if (!ro) ro = new ResizeObserver(es => { for (const e of es) glass(e.target); }); ro.observe(el); }
  }
  function sweep() { // filters nobody uses any more go; at most a few dozen sizes stay
    for (const el of [...glassed]) if (!el.isConnected) unglass(el);
    if (filters.size < 24) return;
    for (const [k, f] of filters) if (!f.users.size) { f.el.remove(); filters.delete(k); }
  }
  function glasses() {
    if (!glassOn()) { for (const el of [...glassed]) unglass(el); return; }
    for (const el of document.querySelectorAll(GLASS)) { const vis = el.offsetParent || getComputedStyle(el).position === 'fixed'; if (vis && !glassed.has(el)) glass(el); }
    sweep();
  }
  let lastLook = '';
  function relook() { if (doc.className === lastLook) return; lastLook = doc.className; for (const el of [...glassed]) glass(el); }

  /* ── one look at the page per frame at most, after the page changed ── */
  let pend = 0;
  function later() { if (pend) return; pend = requestAnimationFrame(() => { pend = 0; doc.classList.toggle('fx-goo', gooOn()); doc.classList.toggle('fx-glass', glassOn()); relook(); thumbs(); glasses(); }); }
  // only changes that can matter wake us: terminals, the editor and streaming chat text change the page all the time
  const KEY = '.seg, .sx-thumb, .wstab, ' + GLASS, QUIET = '.xterm, .monaco-editor';
  const matters = n => n.nodeType === 1 && (n.matches(KEY) || !!n.querySelector(KEY));
  function start() {
    svgDefs();
    new MutationObserver(muts => {
      for (const m of muts) {
        const el = m.target;
        if (m.type === 'childList') { if (el.closest && el.closest(QUIET)) continue; for (const n of m.addedNodes) if (matters(n)) return later(); continue; }
        if (m.attributeName !== 'class' || el.classList.contains('active') || el.matches('.view, .popover, .v4-pal, .seg>button, .wstab')) return later();
      }
    }).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['class', 'open', 'hidden'] });
    new MutationObserver(later).observe(doc, { attributes: true, attributeFilter: ['class'] });
    addEventListener('resize', later); document.addEventListener('visibilitychange', later);
    if (reduce.addEventListener) reduce.addEventListener('change', later);
    later();
  }

  /* ── 6. the goo loader ── */
  function loader(label) {
    svgDefs();
    const el = document.createElement('span'); el.className = 'fx-goo-loader'; el.setAttribute('role', 'status');
    el.setAttribute('aria-label', label || t('Lädt', 'Loading')); el.innerHTML = '<i></i><i></i><i></i>';
    return el;
  }

  window.BFFluid = { loader, refresh: later, get goo() { return gooOn(); }, get glass() { return glassOn(); }, chromium };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();
