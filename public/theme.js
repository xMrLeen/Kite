/* Theme (public/theme.css): one look (Studio + glass) in the colour you choose, dark or light.
   - Colour: Orange (the standard), Blue, Teal, Green, Rose or Silver (html[data-accent]). The accent, the icon tints, the lights
     behind the app, the logo and the start animation all follow it.
   - Dark / Light / System (follows Windows).
   html.light and data-accent are set before the first frame by the inline script in index.html; a device that used Chorus before
   colours existed got blue there, a new one starts in orange.
   - The palette tokens keep their old names (--honey is the accent, --sage/--clay/--slate/--rose tint the icons), so every
     stylesheet follows. Stylesheets that write an old palette as fixed rgb() are turned into the variables once at start.
   Settings → General → Appearance, and the command palette. Kept on this device (localStorage chorusTheme {accent, mode}). */
(function () {
  'use strict';
  const KEY = 'chorusTheme', root = document.documentElement;
  const DEF = { mode: 'dark', accent: 'orange' };
  const MODES = [['dark', 'Dark'], ['light', 'Light'], ['system', 'System']];
  // name, label, the swatch (the dark accent and the logo's second colour, as in theme.css)
  const ACCENTS = [['orange', 'Orange', '#FF8C42', '#FFC857'], ['blue', 'Blue', '#6EA8FE', '#4FD1E8'], ['teal', 'Teal', '#2DD4BF', '#67B7F7'],
    ['green', 'Green', '#5EDB8A', '#C2E35A'], ['rose', 'Rose', '#FB7A92', '#FDBA74'], ['silver', 'Silver', '#D9DDE4', '#9AA3B2']];
  let P = { ...DEF }; try { P = { ...DEF, ...JSON.parse(localStorage.getItem(KEY) || '{}') }; } catch {}
  if (!ACCENTS.some(a => a[0] === P.accent)) P.accent = DEF.accent;
  if (!MODES.some(m => m[0] === P.mode)) P.mode = DEF.mode;
  delete P.bg; // the background choice is gone: the aurora is the one background
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(P)); } catch {} };
  const sysMq = matchMedia('(prefers-color-scheme: light)');
  const isLight = () => P.mode === 'light' || (P.mode === 'system' && sysMq.matches);

  // the palettes themselves are in theme.css (html[data-accent], html.sx / html.sx.light), so they are there before the first frame
  function apply() {
    const light = isLight();
    root.classList.toggle('light', light);
    if (P.accent === 'orange') delete root.dataset.accent; else root.dataset.accent = P.accent;
    root.style.background = ''; // the inline script's first-frame colour; the stylesheets take over
    const m = document.querySelector('meta[name="theme-color"]'); if (m) m.content = getComputedStyle(root).getPropertyValue(light ? '--l-ground' : '--c-ground').trim() || '#0C0907';
    paint();
    sendLook();
  }
  // PC control (lib/computer-mcp.js) draws its "may Claude take over?" question and its bar in the same colours. Only from this
  // PC's own window (a phone remote has its own theme).
  let lookT = 0;
  function sendLook() {
    if (!/^(127\.0\.0\.1|localhost|\[::1\])$/.test(location.hostname)) return;
    clearTimeout(lookT);
    lookT = setTimeout(() => {
      const cs = getComputedStyle(root), v = k => cs.getPropertyValue(k).trim();
      const body = { mode: P.mode, dark: { a: v('--c-a'), hi: v('--c-hi'), on: v('--c-on'), two: v('--c-2'), n: v('--c-n'), s: v('--c-s') },
        light: { a: v('--l-a'), hi: v('--l-hi'), on: '#FFFFFF', two: v('--l-2'), n: v('--l-w'), s: '255,255,255' } };
      fetch('/api/subagents/computer/look', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).catch(() => {});
    }, 1500);
  }

  // Each stylesheet writes an old palette as fixed colours (the warm rgba(230,180,96,.3), the first blue rgba(110,168,254,.15) and
  // so on). Once at start they become the variables (var(--honey), or color-mix() for a see-through one), so the chosen colour
  // reaches every rule and keyframe.
  const LIT = { '230, 180, 96': 'honey', '239, 197, 122': 'honey-hi', '28, 20, 6': 'on-honey', '140, 194, 163': 'sage', '218, 149, 122': 'clay', '157, 177, 199': 'slate', '217, 163, 166': 'rose',
    '110, 168, 254': 'honey', '139, 124, 246': 'logo2' };
  const LIT_RE = /rgba?\((230, 180, 96|239, 197, 122|28, 20, 6|140, 194, 163|218, 149, 122|157, 177, 199|217, 163, 166|110, 168, 254|139, 124, 246)(?:, ([\d.]+))?\)/g;
  // The older layers draw text in white and fills as faint white washes, made for a dark page. The same pass turns those into
  // variables whose fallback is the value as it was, so the dark theme does not change by a pixel; html.light (theme.css) sets the
  // variables: near-white text becomes ink, white washes become faint tinted ones. Rules that also paint a real colour behind their
  // text (a red badge, a blue button) keep their white text.
  const WHITE_TXT = /^rgb\((2[3-5]\d), (2[3-5]\d), (2[3-5]\d)\)$/;          // #fff, #F5F5F7, #EDEDED…
  const WASH = /rgba\(255, 255, 255, (0?\.\d+)\)/g;                         // a see-through white fill or line
  const SOFT_TXT = /^rgba\((2[2-5]\d), (2[2-5]\d), (2[2-5]\d), (0?\.\d+)\)$/; // muted text: rgba(235,235,245,.6)
  const washy = v => !v || v === 'none' || v === 'transparent' || /^rgba\((255, 255, 255|118, 118, 128), 0?\.\d+\)$/.test(v) || /^var\(--(sx-fill|g-fill|sel)/.test(v);
  function varColours() {
    const todo = [];
    let light = 0;
    const walk = (rules, skipLight) => { for (const r of rules) {
      if (r.cssRules) { walk(r.cssRules, skipLight || (r.selectorText || '').includes('.light')); }
      const st = r.style; if (!st) continue;
      const sel = r.selectorText || '', mine = skipLight || sel.includes('.light') || /xterm|\.pane-body|#intro/.test(sel);
      for (let i = 0; i < st.length; i++) {
        const p = st[i]; if (p.startsWith('--')) continue;
        let v = st.getPropertyValue(p); if (!v || !v.includes('rgb')) continue;
        let nv = v.replace(LIT_RE, (m, rgb, a) => a == null || a === '1' ? 'var(--' + LIT[rgb] + ')' : 'color-mix(in srgb, var(--' + LIT[rgb] + ') ' + +(a * 100).toFixed(2) + '%, transparent)');
        if (!mine) {
          if (p === 'color') {
            const bg = st.getPropertyValue('background-color') || st.getPropertyValue('background');
            if (WHITE_TXT.test(nv) && washy(bg.trim())) { nv = 'var(--th-hi, ' + nv + ')'; light++; }
            else { const m = nv.match(SOFT_TXT); if (m && washy(bg.trim())) { nv = 'rgba(var(--th-txt, ' + m[1] + ', ' + m[2] + ', ' + m[3] + '), ' + m[4] + ')'; light++; } }
          } else if (/^(background|background-color|border|border-(top|right|bottom|left)(-color)?|border-color|outline-color)$/.test(p) && +((nv.match(/rgba\(255, 255, 255, (0?\.\d+)\)/) || [])[1] || 1) <= .3) {
            const w = nv.replace(WASH, (m, a) => 'rgba(var(--th-wash, 255, 255, 255), ' + a + ')'); if (w !== nv) { nv = w; light++; }
          }
        }
        if (nv !== v) todo.push([st, p, nv, st.getPropertyPriority(p)]);
      }
    } };
    for (const ss of document.styleSheets) { if (/theme\.css|intro\.css|flat\.css|xterm/.test(ss.href || '')) continue; try { walk(ss.cssRules, false); } catch {} } // a stylesheet from a CDN cannot be read
    for (const [st, p, v, prio] of todo) st.setProperty(p, v, prio);
    return { total: todo.length, light };
  }

  /* ── Settings → General → Appearance: the colour, and dark or light ── */
  function settings() {
    const wrap = document.querySelector('#view-settings .wrap'); if (!wrap || document.getElementById('thPanel')) return;
    const p = document.createElement('div'); p.className = 'panel'; p.id = 'thPanel';
    p.innerHTML = `<h3>Appearance</h3>
      <div class="field"><span>Colour</span><div class="th-cols" role="radiogroup" aria-label="Colour">${ACCENTS.map(([k, n, a, b]) => `<button type="button" class="th-col" data-accent="${k}" role="radio" style="--sw:${a};--sw2:${b}"><i></i><b>${n}</b></button>`).join('')}</div></div>
      <div class="field"><span>Theme</span><div class="seg th-mode" role="radiogroup" aria-label="Theme">${MODES.map(([k, n]) => `<button type="button" data-mode="${k}" role="radio">${n}</button>`).join('')}</div></div>
      <p class="muted sm">Orange is the standard. Saved right away, on this device.</p>`;
    const first = wrap.querySelector('.panel'); if (first) first.before(p); else wrap.prepend(p);
    p.querySelector('.th-cols').addEventListener('click', e => { const b = e.target.closest('[data-accent]'); if (b) set({ accent: b.dataset.accent }); });
    p.querySelector('.th-mode').addEventListener('click', e => { const b = e.target.closest('[data-mode]'); if (b) set({ mode: b.dataset.mode }); });
    paint();
  }
  function paint() {
    const p = document.getElementById('thPanel'); if (!p) return;
    for (const b of p.querySelectorAll('[data-mode]')) { const on = b.dataset.mode === P.mode; b.classList.toggle('active', on); b.setAttribute('aria-checked', on); }
    for (const b of p.querySelectorAll('.th-col')) { const on = b.dataset.accent === P.accent; b.classList.toggle('on', on); b.setAttribute('aria-checked', on); }
  }
  function set(ch) { Object.assign(P, ch); save(); apply(); }

  /* ── start ── */
  const n = varColours();
  apply();
  sysMq.addEventListener('change', () => { if (P.mode === 'system') apply(); });
  const start = () => {
    settings(); paint();
    setTimeout(settings, 2500);
    const prev = window.BFPaletteExtra;
    window.BFPaletteExtra = () => [...(typeof prev === 'function' ? prev() : []),
      { g: 'Actions', label: isLight() ? 'Theme: switch to dark' : 'Theme: switch to light', hint: 'Settings → Appearance', run: () => set({ mode: isLight() ? 'dark' : 'light' }) },
      ...ACCENTS.filter(a => a[0] !== P.accent).map(([k, nm]) => ({ g: 'Actions', label: 'Colour: ' + nm, hint: 'Settings → Appearance', run: () => set({ accent: k }) }))];
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
  window.BFTheme = { get state() { return { ...P, light: isLight(), varColours: n }; }, set, accents: ACCENTS.map(a => a[0]) };
})();
