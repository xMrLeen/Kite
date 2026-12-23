'use strict';
/* Chorus dashboard browser: the "Browser" tab in the dashboard next to the terminals.
 * In the desktop app it is a real browser (Electron <webview>s with their own cookies, sound and fullscreen video; see desktop/main.js).
 * Several pages can be open at once: each has a tab, and "side by side" shows all of them, one under the other.
 * A normal browser tab or the phone cannot embed other sites, so there the shortcuts open a new tab instead. */
(() => {
const SV = p => '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' + p + '</svg>';
const IC = {
  back: SV('<path d="M15 18l-6-6 6-6"/>'), fwd: SV('<path d="M9 18l6-6-6-6"/>'),
  reload: SV('<path d="M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7"/>'), stop: SV('<path d="M6 6l12 12M18 6L6 18"/>'),
  home: SV('<path d="M4 11l8-7 8 7v8a1 1 0 0 1-1 1h-4v-6h-6v6H5a1 1 0 0 1-1-1z"/>'),
  ext: SV('<path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>'),
  globe: SV('<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>'),
  lock: SV('<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>'),
  plus: SV('<path d="M12 5v14M5 12h14"/>'), split: SV('<rect x="4" y="4" width="16" height="7" rx="2"/><rect x="4" y="13" width="16" height="7" rx="2"/>'),
};
const E = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fr = html => { const t = document.createElement('template'); t.innerHTML = html.trim(); return t.content; };

const PARTITION = 'persist:chorus-web'; // the same name as in desktop/main.js
const DESKTOP = /\bElectron\//.test(navigator.userAgent);
let CAN = false; // a real browser is there: set in mount(), because Electron only defines <webview> once the page has been parsed
const WIDTH = 520, MIN_WIDTH = 360, ROOM = 340; // ROOM: what the terminals always keep
const MAX_TABS = 8; // every open page is a browser of its own, with its own memory
const START = [
  { name: 'Claude usage', sub: 'Plan limits and resets', url: 'https://claude.ai/settings/usage', glyph: 'C', bg: '#2A2A2D' },
  { name: 'Codex usage', sub: 'ChatGPT plan limits', url: 'https://chatgpt.com/codex/settings/usage', glyph: 'O', bg: '#2A2A2D' },
  { name: 'YouTube', sub: 'Videos and music', url: 'https://www.youtube.com/', glyph: 'Y', bg: '#2A2A2D' },
  { name: 'Google', sub: 'Search the web', url: 'https://www.google.com/', glyph: 'G', bg: '#2A2A2D' },
  { name: 'GitHub', sub: 'Repositories and pull requests', url: 'https://github.com/', glyph: 'GH', bg: '#2A2A2D' },
  { name: 'OpenAI API usage', sub: 'Spend on your API keys', url: 'https://platform.openai.com/usage', glyph: '$', bg: '#2A2A2D' },
];
const WHY = { '-105': 'The address could not be found.', '-137': 'The address could not be found.', '-106': 'There is no internet connection.', '-102': 'The site refused the connection.', '-118': 'The site took too long to answer.', '-7': 'The site took too long to answer.' };
// the open pages. One of them is "on": the address bar and the buttons belong to it. A page is { id, cell, wv, ready, loading, url, title, icon, failed, audible };
// one that came back from the last start has an address but no webview yet, until it is looked at.
const T = { list: [], on: 0, seq: 0, split: false, w: WIDTH };
const cur = () => T.list.find(t => t.id === T.on) || null;
const web = u => /^https?:\/\//i.test(u || '');
const btn = k => $('#insWeb [data-w="' + k + '"]');
const shown = () => { const p = $('#insWeb'); return !!p && p.classList.contains('on') && document.body.classList.contains('ins-open') && p.offsetWidth > 0; }; // really on screen: the dashboard is open and it is on this tab
const last = () => { try { const l = JSON.parse(localStorage.bfWebLast || 'null'); return l && web(l.url) ? l : null; } catch { return null; } };

function mount() {
  const tabs = $('#insTabs'), tasks = $('#insTasks');
  if (!tabs || !tasks || document.readyState === 'loading') return setTimeout(mount, 200);
  if ($('#insWeb')) return;
  CAN = DESKTOP && typeof document.createElement('webview').loadURL === 'function'; // false in an app that was started before this browser existed
  tabs.classList.add('has-web');
  tabs.querySelector('.ins-tab-pill').before(fr(`<button data-t="browser">Browser<i class="web-eq" title="Sound is playing"><s></s><s></s><s></s></i></button>`));
  tasks.after(fr(`<div class="ins-web${CAN ? '' : ' lite'}" id="insWeb">
    <div class="web-tabs" id="webTabs">
      <div class="wt-list" id="webTabList" role="tablist"></div>
      <button class="icon-btn" data-add title="Open another page">${IC.plus}</button><button class="icon-btn" data-split title="Show all open pages at once, one under the other">${IC.split}</button>
    </div>
    <div class="web-bar">
      <button class="icon-btn" data-w="back" title="Back">${IC.back}</button><button class="icon-btn" data-w="fwd" title="Forward">${IC.fwd}</button><button class="icon-btn" data-w="reload" title="Reload">${IC.reload}</button>
      <form class="web-url" id="webForm" autocomplete="off"><i class="web-lock" id="webLock">${IC.lock}</i><input id="webUrl" placeholder="Search or enter website" spellcheck="false" autocapitalize="off" aria-label="Address"><span class="web-load" id="webLoad"></span></form>
      <button class="icon-btn" data-w="home" title="Close this page and show the start page">${IC.home}</button><button class="icon-btn" data-w="ext" title="Open this page in your default browser">${IC.ext}</button>
    </div>
    <div class="web-stage" id="webStage">
      <div class="web-start" id="webStart">
        <div class="web-hero"><span class="web-orb">${IC.globe}</span><b>Browser</b><span>${CAN ? 'Look something up, check your usage or put a video on. You stay signed in between starts.' : 'Look something up or check your usage.'}</span></div>
        <button class="web-last" id="webLast" hidden></button>
        <div class="web-tiles">${START.map(s => `<button data-url="${E(s.url)}"><i class="wglyph" style="background:${s.bg};color:#fff">${E(s.glyph)}</i><span><b>${E(s.name)}</b><small>${E(s.sub)}</small></span></button>`).join('')}</div>
        <p class="web-note">${CAN ? '' : DESKTOP ? 'Restart Chorus once to switch on the built-in browser. Until then, pages open in your default browser.' : 'Pages open in a new tab here. The built-in browser is part of the Chorus desktop app.'}</p>
      </div>
    </div>
  </div>`));
  $('#insights').append(fr(`<div class="ins-rz" id="insRz" title="Drag to change the width · double-click to reset"></div>`));

  $('#webForm').onsubmit = e => { e.preventDefault(); const u = toUrl($('#webUrl').value); if (u) { $('#webUrl').blur(); open(u); } };
  $('#webUrl').onfocus = e => e.target.select();
  $('#webUrl').onblur = showUrl;
  $('#webStart').onclick = e => { const b = e.target.closest('[data-url]'); if (b) open(b.dataset.url, { tab: e.ctrlKey || e.metaKey }); };
  btn('back').onclick = () => { const t = cur(); if (t && t.wv && t.ready) t.wv.goBack(); };
  btn('fwd').onclick = () => { const t = cur(); if (t && t.wv && t.ready) t.wv.goForward(); };
  btn('reload').onclick = () => { const t = cur(); if (t && t.wv && t.ready) t.loading ? t.wv.stop() : t.wv.reload(); };
  btn('home').onclick = home;
  btn('ext').onclick = () => { const t = cur(); if (t && t.url) window.open(t.url, '_blank', 'noopener'); };
  const strip = $('#webTabs'), byEl = el => T.list.find(t => t.id === +el.dataset.id);
  strip.onclick = e => {
    if (e.target.closest('[data-add]')) return void newTab();
    if (e.target.closest('[data-split]')) return void setSplit(!T.split);
    const el = e.target.closest('[data-id]'), t = el && byEl(el); if (!t) return;
    if (e.target.closest('[data-x]')) close(t); else select(t);
  };
  strip.onauxclick = e => { const el = e.button === 1 && e.target.closest('[data-id]'), t = el && byEl(el); if (t) { e.preventDefault(); close(t); } }; // the middle button closes, as in every browser
  strip.onkeydown = e => { if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('[data-id]')) { e.preventDefault(); select(byEl(e.target)); } };
  bindResize();
  setW(+localStorage.bfWebW || WIDTH);
  restore();
  new MutationObserver(sync).observe(tabs, { attributes: true, attributeFilter: ['data-on'] });
  // a page from the last start loads when it comes on screen, not before: nothing runs in a dashboard that is closed
  const look = new MutationObserver(() => { if (shown()) rouse(); });
  look.observe(document.body, { attributes: true, attributeFilter: ['class'] });
  if ($('#view-terminals')) look.observe($('#view-terminals'), { attributes: true, attributeFilter: ['class'] });
  sync();
}
// the tabs of the dashboard itself belong to v4.js (setInsTab); this follows what they show
function sync() {
  const on = $('#insTabs').dataset.on === 'browser';
  $('#insTabs [data-t="browser"]').classList.toggle('on', on);
  $('#insWeb').classList.toggle('on', on);
  document.body.classList.toggle('ins-web-on', on);
  if (shown()) rouse();
  place();
}
function drawStart() {
  const l = last(), b = $('#webLast');
  b.hidden = !l || !CAN || T.list.some(t => t.url === l.url); if (b.hidden) return;
  b.dataset.url = l.url;
  b.innerHTML = `<span>Continue</span><b>${E(l.title || host(l.url))}</b><small>${E(host(l.url))}</small>`;
}
const host = u => { try { return new URL(u).host.replace(/^www\./, ''); } catch { return u; } };
function toUrl(v) {
  v = String(v || '').trim(); if (!v) return '';
  if (/^https?:\/\//i.test(v)) return v;
  if (/^(localhost|\d{1,3}(\.\d{1,3}){3})(:\d+)?(\/|$)/i.test(v)) return 'http://' + v;
  if (!/\s/.test(v) && /^[\w-]+(\.[\w-]+)+(:\d+)?([/?#].*)?$/.test(v)) return 'https://' + v;
  return 'https://www.google.com/search?q=' + encodeURIComponent(v);
}

/* ── pages: open, switch, close ── */
function mk(url = '', title = '') {
  const cell = document.createElement('div'); cell.className = 'web-cell';
  const t = { id: ++T.seq, cell, wv: null, ready: false, loading: false, url, title, icon: '', failed: '', audible: false };
  $('#webStage').append(cell); T.list.push(t); return t;
}
// the pages of the last start come back as tabs; each one loads when it is looked at for the first time
function restore() {
  let s = null; try { s = JSON.parse(localStorage.bfWebTabs || 'null'); } catch {}
  if (CAN && s && Array.isArray(s.tabs)) for (const x of s.tabs.filter(x => x && web(x.url)).slice(0, MAX_TABS)) mk(x.url, String(x.title || '').slice(0, 200));
  if (!T.list.length) mk();
  T.split = !!(CAN && s && s.split);
  select(T.list[Math.min(T.list.length - 1, Math.max(0, (s && s.on) | 0))]);
}
const wake = t => { if (CAN && !t.wv && t.url) create(t, t.url); };
function rouse() { const c = cur(); if (c) wake(c); if (T.split) T.list.forEach(wake); }
function select(t) {
  if (!t) return;
  T.on = t.id;
  if (shown()) rouse();
  place(); showUrl(); nav(); bar(); drawTabs(); keep();
}
function newTab() {
  if (!CAN) return cur();
  if (T.list.length >= MAX_TABS) { toast('Up to ' + MAX_TABS + ' pages can be open at once. Close one first.'); return cur(); }
  const t = mk(); select(t); setTimeout(() => $('#webUrl').focus(), 30);
  return t;
}
function close(t) {
  const i = T.list.indexOf(t); if (i < 0) return;
  const st = $('#webStart'); if (st.parentNode === t.cell) { st.hidden = true; $('#webStage').append(st); } // the start page is not thrown away with the tab it was shown in
  unload(t); t.cell.remove(); T.list.splice(i, 1);
  if (!T.list.length) mk();
  playing();
  if (T.on === t.id) select(T.list[Math.min(i, T.list.length - 1)]); else { place(); drawTabs(); keep(); }
}
function setSplit(v) { T.split = !!v; if (shown()) rouse(); place(); keep(); }
// which pages are to be seen, and where the start page stands
function place() {
  const c = cur(), full = T.list.some(t => t.cell.classList.contains('fs'));
  $('#webStage').classList.toggle('split', T.split && !full && T.list.filter(t => t.wv).length > 1);
  for (const t of T.list) { t.cell.classList.toggle('on', t === c); t.cell.classList.toggle('has', !!t.wv); }
  const st = $('#webStart');
  if (c && !c.wv && (!c.url || !CAN)) { if (st.parentNode !== c.cell) c.cell.append(st); st.hidden = false; drawStart(); } else st.hidden = true;
  const sb = $('#webTabs [data-split]'); sb.classList.toggle('on', T.split); sb.disabled = T.list.filter(t => t.url).length < 2;
  $('#webTabs [data-add]').disabled = T.list.length >= MAX_TABS;
}
const name = t => t.title || (t.url ? host(t.url) : 'New page');
function drawTabs() {
  const box = $('#webTabList');
  const html = T.list.map(t => `<div class="web-tab${t.id === T.on ? ' on' : ''}${t.audible ? ' snd' : ''}" data-id="${t.id}" role="tab" tabindex="0" aria-selected="${t.id === T.on}" title="${E(name(t))}"><i class="wt-ico">${t.icon ? `<img src="${E(t.icon)}" alt="">` : IC.globe}</i><span>${E(name(t))}</span><i class="web-eq" title="Sound is playing"><s></s><s></s><s></s></i>${T.list.length > 1 || t.url ? `<i class="wt-x" data-x title="Close this page">${IC.stop}</i>` : ''}</div>`).join('');
  if (box._h === html) return; box._h = html; box.innerHTML = html;
  box.querySelectorAll('img').forEach(i => { i.onerror = () => i.replaceWith(fr(IC.globe)); });
}

function open(url, o = {}) {
  if (!url) return;
  if (!CAN) { showUrl(); return void window.open(url, '_blank', 'noopener'); }
  let t = cur();
  if (o.tab && t && t.url) { if (T.list.length >= MAX_TABS) toast('Up to ' + MAX_TABS + ' pages can be open at once. This one replaces the page you were on.'); else t = mk(); } // a page of its own, next to the one you are on
  load(t, url); select(t);
}
function load(t, url) {
  hideErr(t); t.failed = ''; t.url = url; if (!t.wv) t.title = '';
  if (!t.wv) create(t, url);
  else if (t.ready) t.wv.loadURL(url).catch(() => {}); // did-fail-load says what went wrong
  else t.wv.src = url;
}
function create(t, url) {
  const wv = t.wv = document.createElement('webview'); t.ready = false;
  wv.setAttribute('partition', PARTITION); wv.setAttribute('allowpopups', ''); // new windows load in place, see desktop/main.js
  wv.src = url;
  const on = (ev, fn) => wv.addEventListener(ev, e => { if (t.wv === wv) fn(e); });
  const changed = () => { if (t === cur()) { showUrl(); nav(); } drawTabs(); keep(); };
  on('dom-ready', () => { t.ready = true; nav(); });
  on('did-start-loading', () => { hideErr(t); busy(t, true); });
  on('did-stop-loading', () => { busy(t, false); nav(); });
  on('did-navigate', e => { if (/^chrome-error:/.test(e.url)) return; t.title = t.icon = ''; t.url = e.url; changed(); sound(t); });
  on('did-navigate-in-page', e => { if (e.isMainFrame) { t.url = e.url; changed(); } });
  on('page-title-updated', e => { t.title = e.title; changed(); });
  on('page-favicon-updated', e => { t.icon = (e.favicons || []).find(web) || ''; drawTabs(); });
  on('did-fail-load', e => { if (e.isMainFrame && e.errorCode !== -3) fail(t, e.validatedURL, WHY[e.errorCode] || e.errorDescription); }); // -3: a newer page took over
  on('render-process-gone', () => fail(t, t.url, 'The page stopped working.'));
  on('media-started-playing', () => sound(t)); on('media-paused', () => sound(t));
  on('focus', () => { if (cur() !== t) select(t); }); // side by side: the page you click into is the one the address bar shows
  on('enter-html-full-screen', () => { t.cell.classList.add('fs'); document.body.classList.add('web-fs'); select(t); });
  on('leave-html-full-screen', () => { t.cell.classList.remove('fs'); document.body.classList.remove('web-fs'); place(); });
  t.cell.append(wv);
  place(); nav(); drawTabs();
}
const hideErr = t => { const e = t.cell.querySelector('.web-err'); if (e) e.remove(); };
function fail(t, url, why) {
  t.failed = url || t.url; hideErr(t);
  const el = fr(`<div class="web-err"><b>This page did not open</b><span></span><button class="btn sm">Try again</button></div>`).firstChild;
  el.querySelector('span').textContent = host(t.failed) + ' · ' + (why || 'Something went wrong.');
  el.querySelector('button').onclick = () => { load(t, t.failed); select(t); };
  t.cell.append(el);
}
// takes the page (and its sound) out of a tab
function unload(t) {
  if (t.wv) { const wv = t.wv; t.wv = null; t.ready = false; wv.remove(); }
  clearTimeout(t.s1); clearTimeout(t.s2); t.loading = t.audible = false; t.failed = ''; hideErr(t);
  if (t.cell.classList.contains('fs')) { t.cell.classList.remove('fs'); document.body.classList.remove('web-fs'); }
}
// closes the page you are on and goes back to the start page; the tab stays
function home() {
  const t = cur(); if (!t) return;
  unload(t); t.url = t.title = t.icon = '';
  place(); showUrl(); nav(); bar(); playing(); drawTabs(); keep();
}
function nav() {
  const t = cur(); let b = false, f = false;
  if (t && t.wv && t.ready) { try { b = t.wv.canGoBack(); f = t.wv.canGoForward(); } catch {} }
  btn('back').disabled = !b; btn('fwd').disabled = !f;
  btn('reload').disabled = btn('home').disabled = !(t && t.wv); btn('ext').disabled = !(t && t.url);
}
function showUrl() {
  const u = (cur() || {}).url || '';
  if (document.activeElement !== $('#webUrl')) $('#webUrl').value = u;
  $('#webLock').classList.toggle('secure', /^https:/i.test(u));
}
function busy(t, on) { t.loading = on; if (t === cur()) bar(); }
function bar() {
  const t = cur(), on = !!(t && t.loading);
  $('#webLoad').classList.toggle('on', on);
  const r = btn('reload'); r.innerHTML = on ? IC.stop : IC.reload; r.title = on ? 'Stop loading' : 'Reload';
}
// what is open is remembered, so the tabs are back after a restart
function keep() {
  const c = cur(); if (c && web(c.url)) localStorage.bfWebLast = JSON.stringify({ url: c.url, title: c.title });
  if (!CAN) return;
  const tabs = T.list.filter(t => web(t.url));
  localStorage.bfWebTabs = JSON.stringify({ on: Math.max(0, tabs.indexOf(c)), split: T.split, tabs: tabs.map(t => ({ url: t.url, title: t.title })) });
}
// Sound keeps playing while another tab is shown or the dashboard is closed, so the tab and the dashboard button show it.
// The browser reports "audible" a moment late, in both directions, hence the two looks.
function sound(t) {
  const look = () => { let a = false; try { a = !!(t.wv && t.ready && t.wv.isCurrentlyAudible()); } catch {} if (a !== t.audible) { t.audible = a; drawTabs(); } playing(); };
  clearTimeout(t.s1); clearTimeout(t.s2); t.s1 = setTimeout(look, 1000); t.s2 = setTimeout(look, 3500);
}
function playing() {
  const on = T.list.some(t => t.audible);
  $('#insTabs').classList.toggle('web-sound', on);
  const b = $('#insBtn'); if (b) b.classList.toggle('web-sound', on);
}

/* ── width: the dashboard is wider while the browser is shown, and the left edge can be dragged ── */
function setW(w) {
  const body = document.querySelector('.ws-body');
  const max = Math.max(MIN_WIDTH, (body ? body.clientWidth : window.innerWidth) - ROOM);
  T.w = Math.round(Math.min(max, Math.max(MIN_WIDTH, w || WIDTH)));
  document.documentElement.style.setProperty('--ins-web-w', T.w + 'px');
}
function bindResize() {
  const rz = $('#insRz');
  rz.onpointerdown = e => {
    if (e.button) return;
    e.preventDefault(); rz.setPointerCapture(e.pointerId);
    document.body.classList.add('ins-rz-on');
    const x0 = e.clientX, w0 = $('#insights').getBoundingClientRect().width;
    rz.onpointermove = ev => setW(w0 + x0 - ev.clientX);
    rz.onpointerup = rz.onpointercancel = () => { rz.onpointermove = rz.onpointerup = rz.onpointercancel = null; document.body.classList.remove('ins-rz-on'); localStorage.bfWebW = T.w; };
  };
  rz.ondblclick = () => { setW(WIDTH); localStorage.bfWebW = T.w; };
}

window.BFWeb = { T, open, home, newTab, close, select, setSplit, toUrl, get W() { return cur(); }, get CAN() { return CAN; } };
mount();
})();
