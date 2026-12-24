/* Theme: one look (public/sky.css) in kite yellow; what you choose is only System, Dark or Light. System follows Windows and is the
   standard. html.light is set before the first frame by the inline script in index.html. The palette tokens keep their old names
   (--honey is the accent, --sage/--clay/--slate/--rose tint the icons), so every stylesheet follows. Stylesheets that write an old
   palette as fixed rgb() are turned into the variables once at start.
   Settings → General → Appearance, and the command palette. Kept on this device (localStorage kiteTheme {mode, v}). */
(function () {
  'use strict';
  const KEY = 'kiteTheme', root = document.documentElement;
  const DEF = { mode: 'system', v: 2 };
  const MODES = [['system', 'System'], ['dark', 'Dark'], ['light', 'Light']];
  let P = { ...DEF }; try { P = { ...DEF, ...JSON.parse(localStorage.getItem(KEY) || '{}') }; } catch {}
  if (!MODES.some(m => m[0] === P.mode)) P.mode = DEF.mode;
  P = { mode: P.v === 2 ? P.mode : DEF.mode, v: 2 }; // the colours are gone, and with them everybody starts at System once
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(P)); } catch {} };
  const sysMq = matchMedia('(prefers-color-scheme: light)');
  const isLight = () => P.mode === 'light' || (P.mode === 'system' && sysMq.matches);

  function apply() {
    const light = isLight();
    root.classList.toggle('light', light);
    root.style.background = ''; // the inline script's first-frame colour; the stylesheets take over
    const m = document.querySelector('meta[name="theme-color"]'); if (m) m.content = getComputedStyle(root).getPropertyValue('--f-bg').trim() || '#0A1120';
    paint();
    sendLook();
    if (D && D.glass) D.glass({ light }).then(wall);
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
    for (const ss of document.styleSheets) { if (/theme\.css|intro\.css|sky\.css|xterm/.test(ss.href || '')) continue; try { walk(ss.cssRules, false); } catch {} } // a stylesheet from a CDN cannot be read
    for (const [st, p, v, prio] of todo) st.setProperty(p, v, prio);
    return { total: todo.length, light };
  }

  /* ── your wallpaper behind the glass (the desktop app on Windows: lib/desktop-glass.js) ──
     html.wall takes the painted sky away (public/sky.css); --k-veil says how much the wallpaper is toned down, so that text stays
     readable on it, also on its bright spots: a bright one more in dark mode, a dark one more in light mode. html.k-bar leaves room for Windows' own buttons. */
  const D = window.kiteDesktop || null; let G = null;
  function wall(v) {
    if (v === undefined) return;
    G = v; const on = !!(G && G.on); root.classList.toggle('wall', on);
    const l = G && G.tone ? G.tone.lum : .45;
    root.style.setProperty('--k-veil', Math.round((isLight() ? .46 + .36 * (1 - l) : .22 + .5 * l) * 100) + '%');
    paint();
  }
  if (D && D.onGlass) D.onGlass(wall);
  const wco = navigator.windowControlsOverlay;
  if (wco && D) { const bar = () => root.classList.toggle('k-bar', wco.visible); bar(); wco.addEventListener('geometrychange', bar); }

  /* ── Settings → General → Appearance ── */
  function settings() {
    const wrap = document.querySelector('#view-settings .wrap'); if (!wrap || document.getElementById('thPanel')) return;
    const p = document.createElement('div'); p.className = 'panel'; p.id = 'thPanel';
    p.innerHTML = `<h3>Appearance</h3>
      <div class="field"><span>Theme</span><div class="seg th-mode" role="radiogroup" aria-label="Theme">${MODES.map(([k, n]) => `<button type="button" data-mode="${k}" role="radio">${n}</button>`).join('')}</div></div>
      <div class="field" id="thWall" hidden><span>Behind the glass</span><div class="seg" role="radiogroup" aria-label="Behind the glass">${LOOKS.map(([k, n]) => `<button type="button" data-look="${k}" role="radio">${n}</button>`).join('')}</div>
        <span class="muted sm">Your wallpaper can be a live one (Wallpaper Engine). If it stands still: Wallpaper Engine → Settings → Performance → Playback, set “Other application maximized” and “Other application fullscreen” to “Keep running”.</span></div>
      <p class="muted sm">System follows Windows. Saved right away, on this device.</p>`;
    const first = wrap.querySelector('.panel'); if (first) first.before(p); else wrap.prepend(p);
    p.querySelector('#thWall .seg').onclick = pickLook;
    p.querySelector('.th-mode').addEventListener('click', e => { const b = e.target.closest('[data-mode]'); if (b) set({ mode: b.dataset.mode }); });
    paint();
  }
  // Kite's own look or your wallpaper: in Settings, and as two small buttons at the top, next to Windows' own
  const LOOKS = [['kite', 'Kite'], ['wall', 'My wallpaper']];
  const LOOK_IC = { kite: '<path d="M14.6 3 19 13.2 7.4 17.6 6.2 6.2Z"/><path d="M14.6 3 7.4 17.6M7.4 17.6 5 21"/>', wall: '<rect x="3" y="4.5" width="18" height="15" rx="3"/><circle cx="8.6" cy="9.8" r="1.6"/><path d="m4 17.5 5.2-4.6 3.4 3 3-2.6 4.6 4"/>' };
  function pickLook(e) { const b = e.target.closest('[data-look]'); if (b && D && D.glass) D.glass({ on: b.dataset.look === 'wall' }).then(wall); }
  function lookButtons() {
    let s = document.querySelector('.k-look');
    if (G && !s) {
      s = document.createElement('div'); s.className = 'k-look'; s.setAttribute('role', 'radiogroup'); s.setAttribute('aria-label', 'Behind the glass');
      s.innerHTML = LOOKS.map(([k, n]) => `<button type="button" data-look="${k}" role="radio" title="${k === 'wall' ? 'Look through at my wallpaper' : 'Kite\u2019s own look'}" aria-label="${n}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${LOOK_IC[k]}</svg></button>`).join('');
      s.onclick = pickLook; document.body.append(s);
    }
    for (const b of document.querySelectorAll('[data-look]')) { const on = !!G && (b.dataset.look === 'wall') === !!G.wanted; b.classList.toggle('active', on); b.setAttribute('aria-checked', on); }
  }
  function paint() {
    lookButtons();
    const p = document.getElementById('thPanel'); if (!p) return;
    p.querySelector('#thWall').hidden = !G;
    for (const b of p.querySelectorAll('[data-mode]')) { const on = b.dataset.mode === P.mode; b.classList.toggle('active', on); b.setAttribute('aria-checked', on); }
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
      ...(G ? [{ g: 'Actions', label: G.wanted ? 'Look: Kite\u2019s own' : 'Look: my wallpaper behind the glass', hint: 'Settings → Appearance', run: () => D.glass({ on: !G.wanted }).then(wall) }] : [])];
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
  window.BFTheme = { get state() { return { ...P, light: isLight(), varColours: n }; }, set };
})();
