/* Chorus v5: fullscreen focus mode for one terminal + green "new reply" dots everywhere. */
(() => {
'use strict';
const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)];
const E = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const SV = p => '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">' + p + '</svg>';
const IC = { full: SV('<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>'), exit: SV('<path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5"/>'), screen: SV('<rect x="3" y="4" width="18" height="13" rx="2"/><path d="M8 21h8M12 17v4"/>'), next: SV('<path d="m9 6 6 6-6 6"/>'), mic: SV('<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>') };

const V = { fs: null, U: new Map(), docFs: false };
window.BFv5 = V;

/* ── unread tracking ── */
const watched = id => !document.hidden && document.hasFocus() && S.view === 'terminals' && (V.fs ? V.fs === id : S.active === id);
function onOut(id, len) {
  const now = Date.now(); let u = V.U.get(id);
  if (!u) { u = { burst: now, last: 0, bytes: 0, unread: false, open: false }; V.U.set(id, u); }
  if (!u.open || now - u.last > 2200) { u.burst = now; u.bytes = 0; u.open = true; }
  u.last = now; u.bytes += len;
}
function tick() {
  const now = Date.now();
  for (const [id, u] of V.U) {
    if (!S.panes.has(id)) { V.U.delete(id); continue; }
    if (watched(id)) { u.unread = false; if (u.open && now - u.last > 2200) u.open = false; continue; }
    if (u.open && now - u.last > 2200) { u.open = false; if (u.bytes > 160) u.unread = true; }
  }
  paint();
}
const unread = id => !!(V.U.get(id) && V.U.get(id).unread);
const working = id => { const u = V.U.get(id); return !!(u && u.open && Date.now() - u.last < 2200); };
function clear(id) { const u = V.U.get(id); if (u) u.unread = false; }

/* ── decorate panes ── */
function decorate(p) {
  if (p._v5 || !p.maxBtn) return; p._v5 = true;
  const b = document.createElement('button'); b.className = 'icon-btn v5-fsbtn'; b.title = 'Fullscreen (Ctrl+Shift+F)'; b.setAttribute('aria-label', 'Fullscreen'); b.innerHTML = IC.full;
  b.onclick = e => { e.stopPropagation(); V.fs === p.meta.id ? exitFs() : enterFs(p.meta.id); };
  p.maxBtn.before(b); p.fsBtn = b;
  const dot = document.createElement('i'); dot.className = 'v5-new'; dot.title = 'New reply';
  p.titleEl.after(dot);
  p.el.querySelector('.pane-head').addEventListener('dblclick', e => { if (e.target === p.titleEl) return; V.fs === p.meta.id ? exitFs() : enterFs(p.meta.id); });
}
function paint() {
  let total = 0; const byTab = new Map();
  const tabs = S.tabs || [];
  for (const [id, p] of S.panes) {
    decorate(p);
    const un = unread(id); if (un) { total++; const t = p.meta.tab && tabs.some(x => x.id === p.meta.tab) ? p.meta.tab : (tabs[0] || {}).id; byTab.set(t, (byTab.get(t) || 0) + 1); }
    p.el.classList.toggle('unread', un); p.el.classList.toggle('v5-busy', working(id));
  }
  $$('#wsTabs .wstab').forEach((b, i) => { const t = tabs[i]; const n = t ? byTab.get(t.id) || 0 : 0; let d = b.querySelector('.v5-tdot'); if (n && !d) { d = document.createElement('i'); d.className = 'v5-tdot'; b.querySelector('.wsname').after(d); } if (d) { d.hidden = !n; d.title = n + ' new repl' + (n > 1 ? 'ies' : 'y'); } });
  const nav = $('#nav [data-view="terminals"]');
  if (nav) { let d = nav.querySelector('.v5-ndot'); if (!d) { d = document.createElement('i'); d.className = 'v5-ndot'; nav.append(d); } d.hidden = !total; d.textContent = total || ''; }
  const bn = $('#bottomnav [data-view="terminals"]'); if (bn) bn.classList.toggle('v5-has', !!total);
  const base = document.title.replace(/^\(\d+\) /, ''); const want = (total ? '(' + total + ') ' : '') + base; if (document.title !== want) document.title = want;
  if (V.fs) renderBar();
}

/* ── fullscreen focus mode ── */
function ensureBar() {
  if ($('#v5Bar')) return;
  document.body.insertAdjacentHTML('beforeend', `<div id="v5Bar" class="v5-bar" hidden>
    <div class="v5-bl"><span class="v5-badge" id="v5Badge"></span><b id="v5Name"></b><span id="v5State" class="v5-state"></span></div>
    <div class="v5-chips" id="v5Chips"></div>
    <div class="v5-br"><button class="v5-ghost v5-mic" id="v5Mic" title="Speak to this terminal">${IC.mic}<span>Speak</span></button><button class="v5-ghost" id="v5Next" title="Next new reply (Ctrl+Shift+U)">${IC.next}<span>Next reply</span></button><button class="v5-ghost" id="v5Screen" title="Also fill the whole monitor (F11)">${IC.screen}<span>Whole screen</span></button><button class="v5-exit" id="v5Exit" title="Back to normal view (Ctrl+Shift+F)">${IC.exit}<span>Normal view</span></button></div></div>`);
  $('#v5Exit').onclick = exitFs;
  // the pane's own title bar is hidden in focus mode, so the name up here takes over renaming
  const nm = $('#v5Name'); nm.title = 'Double-click or right-click to rename';
  onDouble(nm, 'fs', () => { const p = S.panes.get(V.fs); if (p) p.rename(nm); });
  nm.oncontextmenu = e => { const p = S.panes.get(V.fs); if (p) p.menu(e, () => nm); };
  $('#v5Chips').addEventListener('contextmenu', e => { const b = e.target.closest('[data-id]'), p = b && S.panes.get(b.dataset.id); if (p) p.menu(e, () => $('#v5Chips [data-id="' + p.meta.id + '"]')); });
  $('#v5Mic').onmousedown = e => e.preventDefault();
  $('#v5Mic').onclick = () => { const p = S.panes.get(V.fs); if (p && window.BFv4) BFv4.toggleVoice({ kind: 'term', id: V.fs, name: p.meta.name }); };
  $('#v5Next').onclick = () => nextUnread(true);
  $('#v5Screen').onclick = () => { const de = document.documentElement; if (document.fullscreenElement) document.exitFullscreen().catch(() => {}); else if (de.requestFullscreen) de.requestFullscreen().then(() => { V.docFs = true; }).catch(() => toast('Your browser blocked fullscreen – press F11', 'err')); };
}
function renderBar() {
  const p = S.panes.get(V.fs); if (!p) return exitFs();
  const pr = presetOf(p.meta.preset);
  const bd = $('#v5Badge'); bd.classList.toggle('tool-logo', !!pr.logo); bd.style.background = pr.logo ? '' : pr.color;
  if (pr.logo) bd.innerHTML = '<img src="' + E(pr.logo) + '" alt="">'; else bd.textContent = pr.glyph || '›_'; // the tool's own logo (app.js toolBadge)
  $('#v5Name').textContent = p.meta.name;
  $('#v5State').textContent = p.meta.status !== 'running' ? 'Stopped' : working(V.fs) ? 'Working…' : 'Ready';
  $('#v5State').className = 'v5-state ' + (p.meta.status !== 'running' ? 'off' : working(V.fs) ? 'busy' : 'ok');
  const html = S.order.filter(id => S.panes.has(id)).map((id, i) => { const q = S.panes.get(id); return `<button class="v5-chip${id === V.fs ? ' on' : ''}${unread(id) ? ' un' : ''}${working(id) ? ' busy' : ''}" data-id="${E(id)}" title="${E(q.meta.name)} (Ctrl+Alt+${i + 1})"><i></i>${E(q.meta.name)}</button>`; }).join('');
  const c = $('#v5Chips'); if (c._h !== html) { c.innerHTML = html; c._h = html; c.querySelectorAll('[data-id]').forEach(b => b.onclick = () => enterFs(b.dataset.id)); }
  $('#v5Next').hidden = ![...S.panes.keys()].some(id => id !== V.fs && unread(id));
}
function showTabOf(p) {
  const tabs = S.tabs || []; const t = p.meta.tab && tabs.some(x => x.id === p.meta.tab) ? p.meta.tab : (tabs[0] || {}).id;
  if (t && t !== S.tab) { const i = tabs.findIndex(x => x.id === t); const b = $$('#wsTabs .wstab')[i]; if (b) b.click(); }
}
function enterFs(id) {
  const p = S.panes.get(id); if (!p) return;
  ensureBar();
  if (S.view !== 'terminals') go('terminals');
  showTabOf(p);
  if (V.fs && V.fs !== id) { const o = S.panes.get(V.fs); if (o) o.el.classList.remove('v5-full'); }
  V.fs = id; clear(id);
  p.el.classList.add('v5-full'); document.body.classList.add('v5-fs'); $('#v5Bar').hidden = false;
  for (const [, q] of S.panes) if (q.fsBtn) { q.fsBtn.innerHTML = q.meta.id === id ? IC.exit : IC.full; q.fsBtn.title = q.meta.id === id ? 'Normal view (Ctrl+Shift+F)' : 'Fullscreen (Ctrl+Shift+F)'; }
  _setActive(id);
  renderBar();
  const fit = () => { try { p.fit(); p.focus(); } catch {} };
  requestAnimationFrame(fit); setTimeout(fit, 260);
}
function exitFs() {
  if (!V.fs) return;
  const p = S.panes.get(V.fs); V.fs = null;
  if (p) p.el.classList.remove('v5-full');
  document.body.classList.remove('v5-fs'); const bar = $('#v5Bar'); if (bar) bar.hidden = true;
  for (const [, q] of S.panes) if (q.fsBtn) { q.fsBtn.innerHTML = IC.full; q.fsBtn.title = 'Fullscreen (Ctrl+Shift+F)'; }
  if (document.fullscreenElement && V.docFs) document.exitFullscreen().catch(() => {});
  V.docFs = false;
  requestAnimationFrame(() => { try { fitAll(); } catch {} if (p) try { p.focus(); } catch {} });
}
function nextUnread(keepFs) {
  const ids = S.order.filter(id => S.panes.has(id) && unread(id) && id !== (V.fs || S.active));
  if (!ids.length) return toast('No new replies');
  const id = ids[0], p = S.panes.get(id);
  if (V.fs || keepFs) return enterFs(id);
  if (S.view !== 'terminals') go('terminals');
  showTabOf(p); setActive(id); clear(id);
}
document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement) V.docFs = false; setTimeout(() => { try { V.fs ? S.panes.get(V.fs).fit() : fitAll(); } catch {} }, 120); });

/* ── keyboard ── */
window.addEventListener('keydown', e => {
  if (!(e.ctrlKey || e.metaKey) || !e.shiftKey || e.altKey) return;
  const k = e.key.toLowerCase();
  if (k === 'f') { e.preventDefault(); e.stopPropagation(); if (V.fs) exitFs(); else if (S.active) enterFs(S.active); else toast('Open a terminal first'); }
  if (k === 'u') { e.preventDefault(); e.stopPropagation(); nextUnread(false); }
}, true);

/* ── hooks ── */
const _setActive = setActive;
setActive = function (id) { const r = _setActive.apply(this, arguments); if (S.view === 'terminals') clear(id); if (V.fs && id !== V.fs && S.panes.has(id)) enterFs(id); paint(); return r; };
const _on = onMsg;
onMsg = function (m) {
  if (m.t === 'out' && m.id) onOut(m.id, (m.d || '').length);
  const r = _on(m);
  if (m.t === 'closed' && m.id === V.fs) exitFs();
  if (m.t === 'created' || m.t === 'hello') setTimeout(paint, 30);
  return r;
};
const _go = go;
go = function (v) { if (v !== 'terminals' && V.fs) exitFs(); return _go.apply(this, arguments); };
document.addEventListener('visibilitychange', tick);
window.addEventListener('focus', () => { if (S.active && S.view === 'terminals') clear(S.active); tick(); });
setInterval(tick, 600);
V.enter = enterFs; V.exit = exitFs; V.next = nextUnread; V.unread = unread;
})();
