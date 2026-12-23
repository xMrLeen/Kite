/* Chorus Browser: the agents' own browser, in a panel next to the chat. You see what the agents do, and you can click, scroll and type yourself
   (sign in to their Gmail, for example). In the desktop app it is a real browser built in: <webview>s with a session of their own, which
   lib/appbrowser.js (Electron main process) hands to Playwright MCP, so Claude Code, Codex and the chat drive these very tabs (window.ChorusAgentTabs).
   Chorus opened in a normal browser (a phone) shows the same tabs as live pictures over /ws/browser (lib/agentbrowser.js). Setup: /api/agent-browser. */
'use strict';
(function () {
ICONS.globe = '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.5 2.6 3.8 5.6 3.8 9s-1.3 6.4-3.8 9c-2.5-2.6-3.8-5.6-3.8-9S9.5 5.6 12 3Z"/>';
ICONS.back = '<path d="M15 6l-6 6 6 6"/>';
ICONS.fwd = '<path d="M9 6l6 6-6 6"/>';
ICONS.reload = '<path d="M20 12a8 8 0 1 1-2.3-5.7M20 4v5h-5"/>';
ICONS.mail = '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m4 7 8 6 8-6"/>';
ICONS.window = '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18M7 6.5h.01M10 6.5h.01"/>';
const TOOL = { claude: 'Claude Code', codex: 'Codex' };
const FAV = ['honey', 'sage', 'clay', 'rose', 'slate']; // each site keeps its colour
const TRY = ['Open Gmail and tell me what my newest five emails are about.',
  'Take a screenshot of … and email it to … with a short note.',
  'Write an email to … about … and attach the picture I added.',
  'Look up … on the web and summarise the three best sources.'];
const PARTITION = 'persist:chorus-agent'; // lib/appbrowser.js
const DESKTOP = /\bElectron\//.test(navigator.userAgent);
const DESKTOP_HOST = DESKTOP || /^(localhost|127\.0\.0\.1)$/.test(location.hostname); // Chrome's window can only be shown to someone at this computer
// The built-in kind is only used when the server says so (CHORUS_BROWSER=app); normally the agents' browser is a real Chrome out of
// sight, and this panel shows it as live pictures. Electron defines <webview> only once the page has been parsed, so it is asked in start().
let EMB = false;
const emb = () => EMB;
const B = { ws: null, running: false, tabs: [], pic: { w: 0, h: 0 }, info: null, lastMove: 0, retry: 0, chatOpen: false, setup: false };
const W = { tabs: [], cur: null }; // the built-in tabs: { wv, id (its webContents id), url, title, ready }
const ib = (icon, title, fn, cls = '') => { const b = h('button', { class: 'icon-btn ' + cls, title, 'aria-label': title, type: 'button', html: svg(icon) }); b.onclick = fn; return b; };

const url = h('input', { class: 'ab-url', placeholder: 'Search or type an address', spellcheck: 'false', autocomplete: 'off', 'aria-label': 'Address' });
const pic = h('img', { class: 'ab-pic', alt: '', draggable: 'false' });
const stage = h('div', { class: 'ab-stage', tabindex: '0', 'aria-label': 'Browser page. Click to use it.' }, pic);
const off = h('div', { class: 'ab-off' });
const tabsEl = h('div', { class: 'ab-tabs', role: 'tablist' });
const mainEl = h('div', { class: 'ab-main' },
  h('div', { class: 'ab-chrome' }, tabsEl,
    h('form', { class: 'ab-bar', onsubmit: e => { e.preventDefault(); A.go(url.value); } },
      ib('back', 'Back', () => A.back()), ib('fwd', 'Forward', () => A.forward()), ib('reload', 'Reload', () => A.reload()), url)),
  stage, off);
// the pages themselves: one fixed layer laid over the stage. A <webview> that moves in the page starts over, so it never moves; when the panel
// is closed the layer stays in the window, invisible, so the agents' pages keep running and drawing
const host = h('div', { class: 'ab-host parked' });
document.body.append(host);

/* ── the panel next to the chat ── */
const chatView = $('#view-chat');
const cbHead = h('div', { class: 'cb-head' }, h('i', { class: 'cb-dot' }), h('b', {}, 'Browser'), h('span', { class: 'muted sm', id: 'cbNote' }),
  h('button', { class: 'btn ghost sm', type: 'button', title: 'Open Gmail in a new tab', onclick: () => A.open('https://mail.google.com/') }, h('i', { class: 'ico s', html: svg('mail') }), h('span', { class: 'hide-m' }, 'Gmail')),
  ib('window', 'Show the Chrome window (to sign in to Google there)', () => chromeWindow(!(B.info && B.info.shown)), 'cb-win'),
  ib('plug', 'Setup: terminal agents and ideas', () => { B.setup = !B.setup; layout(); }, 'cb-setup'),
  ib('x', 'Hide the browser', () => chatPanel(false)));
const cbPanel = h('aside', { class: 'cb-panel' }, cbHead, mainEl);
const cbBtn = h('button', { class: 'btn ghost sm cb-toggle', type: 'button', title: 'Show the browser next to the chat' }, h('i', { class: 'ico s', html: svg('globe') }), h('span', { class: 'hide-m' }, 'Browser'));
cbBtn.onclick = () => chatPanel(!B.chatOpen);
$('#newChat').before(cbBtn);

function chatPanel(on) {
  B.chatOpen = on; try { localStorage.bfChatBrowser = on ? '1' : '0'; } catch {}
  if (on) { // chat on the left, browser on the right; everything except the top bar goes into the left column
    let left = chatView.querySelector(':scope > .cb-row > .cb-left');
    if (!left) { left = h('div', { class: 'cb-left' }); chatView.append(h('div', { class: 'cb-row' }, left, cbPanel)); }
    for (const c of [...chatView.children]) if (!c.matches('.topbar,.cb-row')) left.append(c);
  }
  chatView.classList.toggle('cb-on', on); cbBtn.classList.toggle('on', on);
  noteFor($('#chatProvider').value);
  sync(); if (on) layout();
}
function noteFor(provider) {
  const n = $('#cbNote'); if (!n) return;
  n.textContent = chatCan(provider) ? 'the chat can use it' : 'switch Chat to your Claude or ChatGPT subscription to let it browse';
}
function chatCan(provider) { const p = S.providers.find(x => x.id === provider); return !!(p && p.sub); }
$('#chatProvider').addEventListener('change', () => noteFor($('#chatProvider').value));
const wanted = () => !emb() && S.view === 'chat' && B.chatOpen; // the live pictures are needed
function sync() { if (wanted()) connect(); else disconnect(); placeHost(); }

/* ── what the buttons do, in both kinds ── */
function address(u) {
  u = String(u || '').trim(); if (!u) return '';
  if (/^[a-z][a-z0-9+.-]*:/i.test(u)) return u;
  return /^[^\s/]+\.[^\s]{2,}/.test(u) || /^localhost/.test(u) ? 'https://' + u : 'https://www.google.com/search?q=' + encodeURIComponent(u);
}
const A = {
  open(u) { B.setup = false; if (emb()) { openTab(u || 'about:blank', true); return layout(); } openUrl(u); },
  go(u) {
    u = address(u); if (!u) return;
    if (emb()) { if (!W.cur) return A.open(u); const t = W.cur; t.url = u; t.ready ? t.wv.loadURL(u).catch(() => {}) : t.wv.src = u; t.wv.focus(); return; }
    if (!B.running) return openUrl(u); tx({ t: 'go', url: u }); stage.focus();
  },
  back() { if (emb()) return W.cur && W.cur.ready && W.cur.wv.canGoBack() && W.cur.wv.goBack(); tx({ t: 'back' }); },
  forward() { if (emb()) return W.cur && W.cur.ready && W.cur.wv.canGoForward() && W.cur.wv.goForward(); tx({ t: 'forward' }); },
  reload() { if (emb()) return W.cur && W.cur.ready && W.cur.wv.reload(); tx({ t: 'reload' }); },
  tab(id) { if (emb()) return select(id); tx({ t: 'tab', id }); },
  close(id) { if (emb()) return closeTab(id); tx({ t: 'close', id }); },
  add() { if (emb()) { A.open(''); return setTimeout(() => url.focus(), 30); } tx({ t: 'new' }); },
};

/* ── the built-in tabs ── */
function openTab(u, mine) {
  const wv = document.createElement('webview'), t = { wv, id: null, url: u === 'about:blank' ? '' : u, title: '', ready: false };
  wv.setAttribute('partition', PARTITION); wv.setAttribute('allowpopups', ''); // new windows come back as tabs, see lib/appbrowser.js
  wv.src = u || 'about:blank';
  const attached = new Promise(res => wv.addEventListener('did-attach', () => { t.id = wv.getWebContentsId(); res(t.id); }, { once: true }));
  const changed = () => { if (t === W.cur) showUrl(); renderTabs(); keep(); };
  wv.addEventListener('dom-ready', () => { t.ready = true; });
  wv.addEventListener('did-navigate', e => { if (!/^chrome-error:/.test(e.url)) { t.url = e.url === 'about:blank' ? '' : e.url; changed(); } });
  wv.addEventListener('did-navigate-in-page', e => { if (e.isMainFrame) { t.url = e.url; changed(); } });
  wv.addEventListener('page-title-updated', e => { t.title = e.title; changed(); });
  wv.addEventListener('close', () => closeTab(t)); // the page closed itself
  W.tabs.push(t); host.append(wv); select(t);
  if (!mine && S.view === 'chat' && !B.chatOpen) chatPanel(true); // an agent started browsing: show it
  layout();
  return attached;
}
const byId = id => typeof id === 'object' ? id : W.tabs.find(t => t.id === id);
function select(id) {
  const t = byId(id); if (!t) return;
  W.cur = t; for (const x of W.tabs) x.wv.classList.toggle('on', x === t);
  showUrl(); renderTabs(); keep();
}
function closeTab(id) {
  const t = byId(id); if (!t) return;
  const i = W.tabs.indexOf(t); W.tabs.splice(i, 1); t.wv.remove();
  if (W.cur === t) { W.cur = null; const next = W.tabs[i] || W.tabs[i - 1]; if (next) select(next); }
  renderTabs(); keep(); layout();
}
function showUrl() { if (document.activeElement !== url) url.value = W.cur ? W.cur.url : ''; }
// the open pages come back after a reload of the window
function keep() { try { localStorage.bfAgentTabs = JSON.stringify({ urls: W.tabs.map(t => t.url).filter(u => /^https?:/.test(u)), cur: Math.max(0, W.tabs.indexOf(W.cur)) }); } catch {} }
function restore() {
  let s; try { s = JSON.parse(localStorage.bfAgentTabs || 'null'); } catch {}
  if (!s || !Array.isArray(s.urls)) return;
  for (const u of s.urls.slice(0, 12)) if (/^https?:/.test(u)) openTab(u, true);
  if (W.tabs[s.cur]) select(W.tabs[s.cur]);
}
window.ChorusAgentTabs = { // lib/appbrowser.js calls these when an agent opens, closes or picks a tab
  open: u => emb() ? openTab(u || 'about:blank', false) : 'no-ui',
  close: id => (closeTab(id), true),
  select: id => (select(id), true),
  ids: () => W.tabs.map(t => t.id).filter(x => x != null),
};

let raf = 0, placed = '';
const PARK = { w: 1280, h: 800 };
function placeHost() {
  const show = emb() && S.view === 'chat' && B.chatOpen && !B.setup && W.tabs.length > 0;
  if (show) {
    const r = stage.getBoundingClientRect();
    if (r.width > 40 && r.height > 40) { PARK.w = Math.round(r.width); PARK.h = Math.round(r.height); }
    const k = [r.left, r.top, r.width, r.height].map(Math.round).join(',');
    if (k !== placed) { placed = k; host.classList.remove('parked'); Object.assign(host.style, { left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px' }); }
    if (!raf) raf = requestAnimationFrame(() => { raf = 0; placeHost(); }); // follows the panel while it is seen
  } else if (placed !== 'park') {
    placed = 'park'; host.classList.add('parked'); Object.assign(host.style, { left: '0px', top: '0px', width: PARK.w + 'px', height: PARK.h + 'px' });
  }
}

/* ── the live pictures (Chorus in a normal browser) ── */
function tx(m) { if (B.ws && B.ws.readyState === 1) B.ws.send(JSON.stringify(m)); }
function connect() {
  if (B.ws) return;
  const ws = B.ws = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws/browser');
  ws.onopen = () => { B.retry = 0; sendSize(); };
  ws.onmessage = e => {
    const m = JSON.parse(e.data);
    if (m.t === 'frame') { pic.src = 'data:image/jpeg;base64,' + m.data; B.pic = { w: m.w, h: m.h }; stage.classList.add('has'); }
    if (m.t === 'state') { B.running = m.running; if (!m.running) { stage.classList.remove('has'); pic.removeAttribute('src'); } layout(); }
    if (m.t === 'tabs') { B.tabs = m.tabs; B.running = B.running || m.tabs.length > 0; renderTabs(); layout(); }
    if (m.t === 'error') toast(m.error, 'bad');
  };
  ws.onclose = () => { B.ws = null; if (wanted()) setTimeout(() => wanted() && connect(), Math.min(5000, 500 * ++B.retry)); };
}
function disconnect() { if (B.ws) { const w = B.ws; B.ws = null; w.onclose = null; w.close(); } }
async function openUrl(u) {
  if (B.running && B.ws) return tx({ t: 'new', url: u });
  try { await api('/api/agent-browser/open', { method: 'POST', body: { url: u || '' } }); } catch (e) { toast(e.message, 'bad'); }
}

/* ── tabs and address bar ── */
function renderTabs() {
  const list = emb() ? W.tabs.map(t => ({ id: t, title: t.title, url: t.url, on: t === W.cur })) : B.tabs;
  tabsEl.innerHTML = '';
  for (const t of list) {
    const host = (() => { try { return new URL(t.url).hostname.replace(/^www\./, ''); } catch { return ''; } })();
    const blank = !t.url || t.url.startsWith('chrome://newtab') || t.url === 'about:blank';
    const el = h('div', { class: 'ab-tab' + (t.on ? ' on' : ''), role: 'tab', title: (t.title || '') + '\n' + (t.url || '') },
      h('span', { class: 'ab-fav', style: '--fav:var(--' + FAV[[...host].reduce((a, c) => a + c.charCodeAt(0), 0) % FAV.length] + ')' }, (host || '·')[0].toUpperCase()), h('span', { class: 'ab-tt' }, blank ? 'New tab' : t.title || host),
      ib('x', 'Close tab', e => { e.stopPropagation(); A.close(t.id); }, 'ab-tx'));
    el.onclick = () => A.tab(t.id);
    tabsEl.append(el);
  }
  tabsEl.append(ib('plus', 'New tab', () => A.add(), 'ab-new'));
  const on = list.find(t => t.on);
  if (!emb() && on && document.activeElement !== url) url.value = on.url.startsWith('chrome://newtab') ? '' : on.url;
}

/* ── the picture: mouse, wheel and keyboard go to the page (live pictures only; the built-in pages take them themselves) ── */
function point(e) {
  const r = stage.getBoundingClientRect(), k = Math.min(r.width / B.pic.w, r.height / B.pic.h) || 1;
  const ox = (r.width - B.pic.w * k) / 2, oy = (r.height - B.pic.h * k) / 2;
  return { x: Math.round((e.clientX - r.left - ox) / k), y: Math.round((e.clientY - r.top - oy) / k) };
}
const mods = e => (e.altKey ? 1 : 0) | (e.ctrlKey ? 2 : 0) | (e.metaKey ? 4 : 0) | (e.shiftKey ? 8 : 0);
const BTN = ['left', 'middle', 'right'];
const live = () => !emb() && B.pic.w;
let clicks = { n: 0, t: 0, x: 0, y: 0 };
stage.addEventListener('pointerdown', e => {
  if (!live()) return; stage.focus(); e.preventDefault(); stage.setPointerCapture(e.pointerId);
  const p = point(e), now = performance.now();
  clicks = now - clicks.t < 450 && Math.abs(p.x - clicks.x) < 6 && Math.abs(p.y - clicks.y) < 6 ? { n: clicks.n + 1, t: now, ...p } : { n: 1, t: now, ...p };
  tx({ t: 'mouse', type: 'mousePressed', ...p, button: BTN[e.button] || 'left', buttons: e.buttons, clickCount: clicks.n, mod: mods(e) });
});
stage.addEventListener('pointerup', e => { if (!live()) return; tx({ t: 'mouse', type: 'mouseReleased', ...point(e), button: BTN[e.button] || 'left', buttons: e.buttons, clickCount: clicks.n, mod: mods(e) }); });
stage.addEventListener('pointermove', e => {
  if (!live()) return; const now = performance.now(); if (now - B.lastMove < 33) return; B.lastMove = now;
  tx({ t: 'mouse', type: 'mouseMoved', ...point(e), buttons: e.buttons, button: e.buttons & 1 ? 'left' : 'none', mod: mods(e) });
});
stage.addEventListener('wheel', e => { if (!live()) return; e.preventDefault(); tx({ t: 'mouse', type: 'mouseWheel', ...point(e), dx: e.deltaX, dy: e.deltaY, mod: mods(e) }); }, { passive: false });
stage.addEventListener('contextmenu', e => { if (!emb()) e.preventDefault(); });
const keyMsg = (e, type) => ({ t: 'key', type, key: e.key, code: e.code, kc: e.keyCode, mod: mods(e), rep: e.repeat });
stage.addEventListener('keydown', e => {
  if (emb() || !B.running) return;
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'v') return; // the paste event below brings the text
  e.preventDefault();
  const printable = e.key.length === 1 && !e.ctrlKey && !e.metaKey;
  tx({ ...keyMsg(e, printable || e.key === 'Enter' ? 'keyDown' : 'rawKeyDown'), ...(printable ? { text: e.key } : e.key === 'Enter' ? { text: '\r' } : {}) });
});
stage.addEventListener('keyup', e => { if (emb() || !B.running) return; e.preventDefault(); tx(keyMsg(e, 'keyUp')); });
stage.addEventListener('paste', e => { if (emb()) return; const t = e.clipboardData && e.clipboardData.getData('text'); if (t) { e.preventDefault(); tx({ t: 'text', text: t }); } });
let sizeT = 0;
function sendSize() { const r = stage.getBoundingClientRect(), d = devicePixelRatio || 1; if (r.width > 50) tx({ t: 'size', w: Math.round(r.width * d), h: Math.round(r.height * d) }); }
new ResizeObserver(() => { clearTimeout(sizeT); sizeT = setTimeout(sendSize, 150); placeHost(); }).observe(stage);

// Chrome's own window, on screen to sign in to Google (it refuses sign-ins it cannot see happen in a real browser window), then out of sight again
async function chromeWindow(show) {
  try { B.info = await api('/api/agent-browser/window', { method: 'POST', body: { show } }); } catch (e) { return toast(e.message, 'bad'); }
  if (show) toast('Chrome is on screen now. Sign in there, then press the window button again to hide it.', 'ok');
  layout();
}

/* ── no page yet, or setup: what it is, the terminal agents, ideas ── */
const running = () => emb() ? W.tabs.length > 0 : B.running;
async function layout() {
  const on = running() && !B.setup;
  mainEl.classList.toggle('ab-on', on); cbHead.classList.toggle('on', running()); $('.cb-setup', cbHead).classList.toggle('on', B.setup);
  const chrome = !B.info || B.info.mode !== 'app';
  $('.cb-win', cbHead).hidden = !chrome || !DESKTOP_HOST; $('.cb-win', cbHead).classList.toggle('on', !!(B.info && B.info.shown));
  placeHost();
  if (on) return;
  let s = B.info; try { s = B.info = await api('/api/agent-browser'); } catch {}
  off.innerHTML = '';
  const appMissing = !emb() && s && !s.app;
  off.append(h('div', { class: 'ab-hero' },
    h('div', { class: 'ab-mark', html: svg('globe') }),
    h('h3', {}, 'A browser for your agents'),
    h('p', { class: 'muted' }, appMissing ? 'The browser is built into the Chorus desktop app. Open the app on your computer to use it.'
      : s && s.mode === 'app' ? 'Built into Chorus, with its own sign-ins. Sign in once (a Gmail just for the agents, for example); then the chat and your terminal agents can use it. You watch here and can take over any time.'
      : 'Its own Chrome, running out of sight, with its own sign-ins. You watch it here and can click and type yourself; the chat and your terminal agents can use it.'),
    s && s.mode !== 'app' && s.browser === null ? h('p', { class: 'err' }, 'No Chrome or Edge was found on this computer.') : null,
    h('div', { class: 'ab-cta' },
      B.setup && running() ? h('button', { class: 'btn primary', type: 'button', onclick: () => { B.setup = false; layout(); } }, 'Back to the page') : null,
      h('button', { class: 'btn' + (B.setup && running() ? '' : ' primary'), type: 'button', onclick: () => A.open('https://mail.google.com/') }, 'Open Gmail'),
      h('button', { class: 'btn', type: 'button', onclick: () => A.add() }, 'New tab'))),
    s && s.mode !== 'app' && DESKTOP_HOST ? h('section', { class: 'ab-card ab-google' },
      h('div', { class: 'ab-ch' }, h('h4', {}, 'Signing in to Google'), s.shown ? h('span', { class: 'pill warn' }, 'On screen') : null),
      h('p', { class: 'muted sm' }, 'Google does not accept sign-ins it cannot see in a real browser window. Show the Chrome window, sign in there once, then hide it again. It stays signed in.'),
      h('div', { class: 'ab-row' }, h('button', { class: s.shown ? 'btn primary sm' : 'btn sm', type: 'button', onclick: () => chromeWindow(!s.shown) }, s.shown ? 'Hide Chrome again' : 'Show the Chrome window'))) : null,
    agentsCard(s), ideas(),
    h('p', { class: 'muted sm ab-fine' }, 'Agents act as whoever is signed in here, so keep your private accounts in your own browser.'));
}
function agentsCard(s) {
  if (!s) return null;
  const anyOn = s.agents.some(a => a.connected), allOn = s.agents.length && s.agents.every(a => a.connected);
  const act = (label, on, cls) => { const b = h('button', { class: cls, type: 'button' }, label); b.onclick = async () => {
    b.disabled = true; b.textContent = 'Working…';
    try { const r = await api('/api/agent-browser/agents', { method: 'POST', body: { on } }); const bad = r.result.filter(x => !x.ok);
      toast(bad.length ? bad.map(x => TOOL[x.tool] + ' · ' + x.label + ': ' + x.error).join('\n') : on ? 'New agent terminals have the browser now.' : 'Removed from the agents.', bad.length ? 'bad' : 'ok'); }
    catch (e) { toast(e.message, 'bad'); }
    layout(); }; return b; };
  return h('section', { class: 'ab-card' },
    h('div', { class: 'ab-ch' }, h('h4', {}, 'Terminal agents'), h('span', { class: 'pill' + (allOn ? ' on' : anyOn ? ' warn' : '') }, allOn ? 'Connected' : anyOn ? 'Partly' : 'Not yet')),
    h('ul', { class: 'ab-agents' }, s.agents.map(a => h('li', { class: a.connected ? 'on' : '' }, h('i', { class: 'ab-dot ' + a.tool }), h('span', {}, TOOL[a.tool], h('small', {}, a.label + (a.signedIn ? '' : ' · not signed in'))), h('em', {}, a.connected ? 'has it' : '—')))),
    h('div', { class: 'ab-row' }, act(allOn ? 'Connect again' : 'Give Claude Code and Codex the browser', true, allOn ? 'btn sm' : 'btn primary sm'), anyOn ? act('Remove', false, 'btn ghost sm') : null),
    h('p', { class: 'muted sm' }, 'The chat has it anyway. Restart a terminal that was already open.'));
}
function ideas() {
  return h('section', { class: 'ab-card' }, h('div', { class: 'ab-ch' }, h('h4', {}, 'Ask the chat')),
    ...TRY.map(t => { const b = h('button', { class: 'ab-try', type: 'button', title: 'Put it into the message box' }, t); b.onclick = () => { const p = $('#prompt'); p.value = t; p.dispatchEvent(new Event('input')); p.focus(); const i = t.indexOf('…'); if (i >= 0) p.setSelectionRange(i, i + 1); }; return b; }));
}

// "what the chat did", shown above its answer
const STEP = {
  browser_navigate: i => ['Opened', i.url], browser_navigate_back: () => ['Went back'], browser_snapshot: () => ['Read the page'],
  browser_click: i => ['Clicked', i.element], browser_type: i => ['Typed', i.text && '“' + String(i.text).slice(0, 60) + (String(i.text).length > 60 ? '…' : '') + '”'],
  browser_fill_form: i => ['Filled in', (i.fields || []).map(f => f.name).filter(Boolean).join(', ') || 'a form'], browser_press_key: i => ['Pressed', i.key],
  browser_select_option: i => ['Chose', (i.values || []).join(', ')], browser_hover: i => ['Pointed at', i.element], browser_wait_for: i => ['Waited', i.text ? 'for “' + i.text + '”' : ''],
  browser_tabs: i => ['Tabs', i.action], browser_find: i => ['Searched the page', i.text || i.query ? 'for “' + (i.text || i.query) + '”' : ''],
  browser_evaluate: () => ['Checked the page'], browser_run_code_unsafe: () => ['Ran a script on the page'], browser_close: () => ['Closed the page'],
  browser_take_screenshot: i => ['Took a screenshot', i.fullPage ? 'of the whole page' : ''], browser_file_upload: i => ['Attached', (i.paths || []).map(p => String(p).split(/[\\/]/).pop().replace(/^[a-z0-9]+-[a-z0-9]+-/i, '')).join(', ') || 'a file'], browser_handle_dialog: () => ['Answered a dialog'],
};
window.chatSteps = steps => {
  const list = h('ol', { class: 'cb-steps' });
  for (const s of steps) { const [verb, what] = (STEP[s.name] || (() => [s.name.replace(/^browser_/, '').replace(/_/g, ' ')]))(s.input || {}); list.append(h('li', {}, h('b', {}, verb), what ? h('span', {}, ' ' + what) : null)); }
  return h('details', { class: 'cb-done', open: true }, h('summary', {}, h('i', { class: 'ico s', html: svg('globe') }), 'Browser · ' + steps.length + (steps.length === 1 ? ' step' : ' steps')), list);
};
window.ChorusBrowser = {
  chatCan,
  onTool() { if (S.view === 'chat' && !B.chatOpen) chatPanel(true); }, // the chat started browsing: show it
};

const _go = go;
go = function (v) {
  if (v === 'browser') { _go('chat'); return chatPanel(true); } // the browser lives next to the chat now
  _go(v); sync();
  if (v === 'chat') noteFor($('#chatProvider').value);
};
window.addEventListener('resize', placeHost);
async function start() {
  try { B.info = await api('/api/agent-browser'); } catch {}
  EMB = !!(B.info && B.info.mode === 'app' && DESKTOP && typeof document.createElement('webview').loadURL === 'function');
  if (emb()) restore();
  let open = false; try { open = localStorage.bfChatBrowser === '1'; } catch {}
  if (open || location.hash === '#browser') chatPanel(true);
  if (location.hash === '#browser') setTimeout(() => go('browser'), 0);
  renderTabs(); layout();
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true }); else start();
})();
