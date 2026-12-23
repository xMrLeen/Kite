'use strict';
/* Chorus client */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const h = (tag, attrs = {}, ...kids) => {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') el.className = v; else if (k === 'html') el.innerHTML = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v); else if (v !== false && v != null) el.setAttribute(k, v);
  }
  for (const k of kids.flat()) if (k != null) el.append(k.nodeType ? k : document.createTextNode(k));
  return el;
};
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const isMobile = () => matchMedia('(max-width:760px)').matches;

const ICONS = {
  term: '<path d="m5 8 4 4-4 4M12 16h7"/><rect x="2.5" y="3.5" width="19" height="17" rx="3"/>',
  chat: '<path d="M20 12a8 8 0 0 1-11.6 7.1L4 20l1-4.2A8 8 0 1 1 20 12Z"/>',
  plug: '<path d="M9 3v5M15 3v5M6 8h12v3a6 6 0 0 1-12 0V8ZM12 17v4"/>',
  phone: '<rect x="6.5" y="2.5" width="11" height="19" rx="2.5"/><path d="M11 18h2"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5.3 5.3l2.1 2.1M16.6 16.6l2.1 2.1M5.3 18.7l2.1-2.1M16.6 7.4l2.1-2.1"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  spark: '<path d="M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5 18 18M6 18l2.5-2.5M15.5 8.5 18 6"/>',
  shield: '<path d="M12 3 4.5 6v6c0 4.5 3.2 7.8 7.5 9 4.3-1.2 7.5-4.5 7.5-9V6L12 3Z"/>',
  max: '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>',
  min: '<path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5"/>',
  x: '<path d="M6 6l12 12M18 6 6 18"/>',
  restart: '<path d="M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5"/>',
  copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/>',
  laptop: '<rect x="4" y="5" width="16" height="11" rx="2"/><path d="M2 19h20"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 4-6 8-6s8 2 8 6"/>',
  puzzle: '<path d="M10 3h4v3a2 2 0 1 0 4 0V3h3v7h-3a2 2 0 1 0 0 4h3v7h-7v-3a2 2 0 1 0-4 0v3H3v-7h3a2 2 0 1 0 0-4H3V3h7z"/>',
  code: '<path d="m8 7-5 5 5 5M16 7l5 5-5 5M14 4l-4 16"/>',
  chart: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
};
const svg = name => '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + (ICONS[name] || '') + '</svg>';
const paintIcons = (root = document) => $$('i[data-icon]', root).forEach(i => { if (!i.firstChild) i.innerHTML = svg(i.dataset.icon); });

function toast(msg, kind = '') {
  const t = h('div', { class: 'toast ' + kind }, msg);
  $('#toasts').append(t);
  setTimeout(() => t.remove(), 3800);
}
async function api(path, { method = 'GET', body } = {}) {
  const opts = { method, credentials: 'same-origin', headers: {} };
  if (method !== 'GET') { opts.headers['content-type'] = 'application/json'; opts.body = JSON.stringify(body === undefined ? {} : body); }
  const r = await fetch(path, opts);
  let j = {}; try { j = await r.json(); } catch {}
  if (r.status === 401) showAuth();
  if (!r.ok) throw new Error(j.error || r.statusText);
  return j;
}

/* rename: an input laid over the name itself, so whatever re-renders underneath can carry on (window.prompt does not exist in the desktop app).
   Resolves with the new name, or null when it was cancelled or left unchanged. After Enter or Esc the focus goes back to where it was, or to wherever refocus() puts it. */
let renameOff = null;
function editName(anchor, { value = '', max = 60, label = 'Name', refocus } = {}) {
  if (renameOff) renameOff(false);
  return new Promise(resolve => {
    const r = anchor && anchor.isConnected ? anchor.getBoundingClientRect() : null, over = !!(r && r.width);
    const inp = h('input', { class: 'rename-in' + (over ? '' : ' free'), maxlength: max, placeholder: label, 'aria-label': label, spellcheck: 'false', autocomplete: 'off' });
    inp.value = value;
    const back = document.activeElement;
    document.body.append(inp);
    if (over) {
      const cs = getComputedStyle(anchor), hgt = Math.max(28, Math.round(r.height) + 8);
      for (const k of ['fontFamily', 'fontWeight', 'letterSpacing']) inp.style[k] = cs[k];
      inp.style.fontSize = isMobile() ? '16px' : cs.fontSize; // phones zoom into fields with smaller text
      inp.style.height = hgt + 'px'; inp.style.top = Math.max(4, r.top + r.height / 2 - hgt / 2) + 'px';
      const size = () => {
        inp.style.width = '0';
        const w = Math.min(innerWidth - 16, Math.max(r.width + 22, 130, inp.scrollWidth + 14));
        inp.style.width = w + 'px'; inp.style.left = Math.max(8, Math.min(r.left - 9, innerWidth - w - 8)) + 'px';
      };
      inp.addEventListener('input', size); size();
    }
    let done = false;
    const close = ok => {
      if (done) return; done = true; renameOff = null;
      const v = inp.value.replace(/\s+/g, ' ').trim();
      inp.remove();
      resolve(ok && v && v !== value ? v : null);
    };
    renameOff = close;
    inp.addEventListener('keydown', e => {
      e.stopPropagation();
      if (e.isComposing || (e.key !== 'Enter' && e.key !== 'Escape')) return;
      e.preventDefault(); close(e.key === 'Enter');
      if (refocus) refocus(); else if (back && back.isConnected) back.focus();
    });
    inp.addEventListener('blur', () => close(true));
    inp.focus(); inp.select();
  });
}
/* double-click, plus double-tap on touch screens where dblclick is not dependable. The key survives re-renders of the element. */
const tap = { key: '', at: 0, x: 0, y: 0 };
function onDouble(el, key, fn) {
  el.addEventListener('dblclick', fn);
  el.addEventListener('touchend', e => {
    const t = e.changedTouches[0], hit = tap.key === key && e.timeStamp - tap.at < 350 && Math.hypot(t.clientX - tap.x, t.clientY - tap.y) < 24;
    Object.assign(tap, { key: hit ? '' : key, at: e.timeStamp, x: t.clientX, y: t.clientY });
    if (hit) { e.preventDefault(); fn(e); }
  });
}
/* right-click menu: items are { label, fn, danger } or { sep: true } */
let ctxOff = null;
function ctxMenu(e, items) {
  e.preventDefault(); e.stopPropagation();
  if (ctxOff) ctxOff();
  const m = h('div', { class: 'popover ctx', role: 'menu' }, items.filter(Boolean).map(it => it.sep ? h('div', { class: 'pop-sep' })
    : h('button', { type: 'button', role: 'menuitem', class: it.danger ? 'danger' : '', onclick: () => { ctxOff(); it.fn(); } }, h('span', {}, it.label))));
  m.addEventListener('mousedown', ev => ev.preventDefault()); // keep the focus where it is
  document.body.append(m);
  m.style.left = Math.max(8, Math.min(e.clientX, innerWidth - m.offsetWidth - 8)) + 'px';
  m.style.top = Math.max(8, Math.min(e.clientY, innerHeight - m.offsetHeight - 8)) + 'px';
  const away = ev => {
    if (ev.type === 'keydown') { if (ev.key !== 'Escape') return; ev.preventDefault(); ev.stopPropagation(); }
    else if (ev.target instanceof Node && m.contains(ev.target)) return;
    ctxOff();
  };
  const evs = ['mousedown', 'touchstart', 'keydown', 'wheel', 'blur', 'resize'];
  ctxOff = () => { ctxOff = null; m.remove(); for (const t of evs) window.removeEventListener(t, away, true); };
  for (const t of evs) window.addEventListener(t, away, true);
}

const S = {
  view: 'terminals', panes: new Map(), order: [], active: null, layout: localStorage.bfLayout || 'auto', maxed: null,
  presets: [], providers: [], ws: null, wsDelay: 500, pending: new Set(), launchPreset: 'shell', settings: {},
};

/* auth */
// no passwords: GitHub / Google (OAuth on the server, lib/auth.js); the buttons are plain links to /auth/<provider>
const AUTH_ERRORS = {
  not_allowed: 'This account is not allowed to use this Chorus.', no_allow_list: 'The server has no allowed accounts yet (CHORUS_ALLOWED_USERS).',
  state: 'The sign-in expired or came from somewhere else. Please try again.', provider: 'The sign-in provider did not answer as expected. Please try again.',
  cancelled: 'Sign-in was cancelled.', not_configured: 'That sign-in provider is not set up on the server.', busy: 'Too many sign-ins at once. Try again in a minute.',
};
async function showAuth(info) {
  $('#app').hidden = true; $('#auth').hidden = false;
  if (S.ws) { S.ws.onclose = null; S.ws.close(); S.ws = null; }
  if (!info || !info.auth) info = await fetch('/api/state').then(r => r.json()).catch(() => ({}));
  const on = new Set(((info.auth && info.auth.providers) || []).map(p => p.id));
  $('#authGithub').hidden = !on.has('github'); $('#authGoogle').hidden = !on.has('google');
  $('#authNone').hidden = on.size > 0;
  const q = new URLSearchParams(location.search), code = q.get('auth_error');
  if (code) { $('#authErr').textContent = AUTH_ERRORS[code] || 'Sign-in failed.'; q.delete('auth_error'); history.replaceState(null, '', location.pathname + (q.toString() ? '?' + q : '') + location.hash); }
}
$('#logout').onclick = async () => { await api('/api/logout', { method: 'POST' }).catch(() => {}); location.reload(); };

/* navigation: the views below live inside Settings, which shows its own menu of sections next to them */
const SETTINGS_VIEWS = ['settings', 'providers', 'accounts', 'studio', 'usage', 'remote'];
function go(view) {
  S.view = view;
  const inSettings = SETTINGS_VIEWS.includes(view);
  $$('[data-view]').forEach(b => b.classList.toggle('active', b.dataset.view === view || (inSettings && b.dataset.group === 'settings')));
  $$('.view').forEach(v => v.classList.toggle('active', v.id === 'view-' + view));
  $('#setNav').hidden = !inSettings;
  if (inSettings) $('#setNav .active').scrollIntoView({ block: 'nearest', inline: 'center' }); // on a phone the sections are a row that scrolls sideways
  if (view === 'providers') loadProviders();
  if (view === 'remote') loadRemote();
  if (view === 'settings') loadSettings();
  if (view === 'chat') { refreshChatProviders(); loadProviders(); setTimeout(() => !isMobile() && $('#prompt').focus(), 30); }
  if (view === 'terminals') requestAnimationFrame(() => fitAll());
  history.replaceState(null, '', '#' + view);
}
$$('[data-view]').forEach(b => b.addEventListener('click', () => go(b.dataset.view)));

/* websocket */
function setConn(state, text) { $('#conn').className = 'conn ' + state; $('#connText').textContent = text; }
function connect() {
  clearTimeout(S.wsTimer); S.wsTimer = 0;
  // ?since: how far each terminal got, so a reconnect only receives what it missed (public/net.js)
  const ws = new WebSocket((location.protocol === 'https:' ? 'wss' : 'ws') + '://' + location.host + '/ws' + (window.BFNet ? BFNet.query() : ''));
  S.ws = ws;
  setConn('', 'Connecting…');
  ws.onopen = () => { S.wsDelay = 500; if (window.BFNet) BFNet.opened(ws); setConn('ok', 'Live'); };
  ws.onmessage = e => onMsg(JSON.parse(e.data));
  ws.onclose = ev => {
    if (S.ws !== ws) return; // replaced by a newer connection
    setConn('bad', 'Reconnecting…');
    if (window.BFNet) BFNet.closed(ev);
    if (ev.code === 4001) { toast('This device was signed out', 'bad'); showAuth(); return; }
    const wait = window.BFNet ? BFNet.nextDelay() : S.wsDelay; // 0.5 → 8 s with jitter
    S.wsTimer = setTimeout(async () => { S.wsTimer = 0; const st = await fetch('/api/state').then(r => r.json()).catch(() => null); if (st && !st.authed) return showAuth(st); connect(); }, wait);
    S.wsDelay = Math.min(S.wsDelay * 2, 8000);
  };
}
// back from the background, the network or a phone's sleep: connect now instead of waiting out the backoff
function reconnectNow() { if (S.ws && S.ws.readyState <= 1) return false; if (!S.wsTimer && S.ws) return false; clearTimeout(S.wsTimer); S.wsTimer = 0; connect(); return true; }
const send = m => { if (S.ws && S.ws.readyState === 1) S.ws.send(JSON.stringify(m)); };

function onMsg(m) {
  switch (m.t) {
    case 'hello': {
      const ids = new Set(m.terms.map(t => t.id));
      for (const id of [...S.panes.keys()]) if (!ids.has(id)) removePane(id);
      const keep = new Set(m.delta || []); // these continue where they were: only the missing part follows, no reset, no flicker
      for (const meta of m.terms) { const p = S.panes.get(meta.id); if (p) { if (!keep.has(meta.id)) p.reset(); p.update(meta); } else addPane(meta, false); }
      if (!S.active && S.order.length) setActive(S.order[0]);
      $('#wsSub').textContent = 'Run agents side by side · ' + (m.ptyMode === 'pipe' ? 'basic terminals' : 'full terminals');
      renderLayout();
      break;
    }
    case 'replay': case 'out': { const p = S.panes.get(m.id); if (p) p.write(m.d); break; }
    case 'created': {
      const mine = m.req && S.pending.has(m.req);
      if (mine) S.pending.delete(m.req);
      addPane(m.meta, mine);
      renderLayout();
      break;
    }
    case 'exit': { const p = S.panes.get(m.id); if (p) p.update({ status: 'exited', exitCode: m.code }); break; }
    case 'renamed': { const p = S.panes.get(m.id); if (p) p.update({ name: m.name }); break; }
    case 'closed': removePane(m.id); renderLayout(); break;
    case 'error': toast(m.error, 'bad'); break;
  }
}

/* lite terminal (fallback when xterm.js is unavailable) */
const ANSI = /\x1b\[[0-9;?<>=]*[ -\/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[()][A-Za-z0-9]|\x1b[=>78DEHMNOc]/g;
class LiteTerm {
  constructor(host, onData) {
    this.pre = h('pre', { class: 'lite', tabindex: '0' }); host.append(this.pre);
    this.lines = ['']; this.col = 0; this.cols = 100; this.rows = 30; this.raf = 0;
    this.pre.addEventListener('keydown', e => { const s = keyToSeq(e); if (s != null) { e.preventDefault(); onData(s); } });
    this.pre.addEventListener('paste', e => { e.preventDefault(); onData(e.clipboardData.getData('text')); });
  }
  write(d) {
    d = d.replace(ANSI, '');
    for (const ch of d) {
      if (ch === '\n') { this.lines.push(''); this.col = 0; }
      else if (ch === '\r') this.col = 0;
      else if (ch === '\b') this.col = Math.max(0, this.col - 1);
      else if (ch < ' ' && ch !== '\t') continue;
      else { const i = this.lines.length - 1, L = this.lines[i]; this.lines[i] = L.slice(0, this.col).padEnd(this.col) + ch + L.slice(this.col + 1); this.col++; }
    }
    if (this.lines.length > 3000) this.lines.splice(0, this.lines.length - 3000);
    if (!this.raf) this.raf = requestAnimationFrame(() => this.render());
  }
  render() {
    this.raf = 0;
    const stick = this.pre.scrollTop + this.pre.clientHeight >= this.pre.scrollHeight - 30;
    const last = this.lines[this.lines.length - 1];
    const head = this.lines.slice(0, -1).join('\n');
    this.pre.innerHTML = esc(head + (this.lines.length > 1 ? '\n' : '')) + esc(last.slice(0, this.col)) + '<span class="cur">' + esc(last[this.col] || ' ') + '</span>' + esc(last.slice(this.col + 1));
    if (stick) this.pre.scrollTop = this.pre.scrollHeight;
  }
  fit() {
    const w = this.pre.clientWidth, hgt = this.pre.clientHeight;
    if (!w || !hgt) return;
    this.cols = Math.max(20, Math.floor(w / 7.8)); this.rows = Math.max(5, Math.floor(hgt / 18));
  }
  focus() { this.pre.focus({ preventScroll: true }); }
  reset() { this.lines = ['']; this.col = 0; this.render(); }
  dispose() { this.pre.remove(); }
}
function keyToSeq(e) {
  if (e.metaKey) return null;
  const map = { Enter: '\r', Backspace: '\x7f', Tab: e.shiftKey ? '\x1b[Z' : '\t', Escape: '\x1b', ArrowUp: '\x1b[A', ArrowDown: '\x1b[B', ArrowRight: '\x1b[C', ArrowLeft: '\x1b[D', Home: '\x1b[H', End: '\x1b[F', Delete: '\x1b[3~', PageUp: '\x1b[5~', PageDown: '\x1b[6~' };
  if (map[e.key]) return map[e.key];
  if (e.ctrlKey && e.key.length === 1) { const c = e.key.toLowerCase().charCodeAt(0); if (c >= 97 && c <= 122) return String.fromCharCode(c - 96); }
  if (e.key.length === 1 && !e.ctrlKey && !e.altKey) return e.key;
  return null;
}
const KEYS = { esc: '\x1b', tab: '\t', shifttab: '\x1b[Z', ctrlc: '\x03', ctrld: '\x04', up: '\x1b[A', down: '\x1b[B', left: '\x1b[D', right: '\x1b[C', enter: '\r' };

/* panes */
const XTERM_THEME = { background: '#0A0A0B', foreground: '#F5F5F7', cursor: '#E4E4E7', cursorAccent: '#0A0A0B', selectionBackground: 'rgba(255,255,255,.22)', black: '#1C1C1E', red: '#FF453A', green: '#30D158', yellow: '#FFD60A', blue: '#0A84FF', magenta: '#BF5AF2', cyan: '#64D2FF', white: '#F5F5F7', brightBlack: '#636366', brightRed: '#FF6961', brightGreen: '#4CD964', brightYellow: '#FFE066', brightBlue: '#409CFF', brightMagenta: '#DA8FFF', brightCyan: '#8CE0FF', brightWhite: '#FFFFFF' };
const presetOf = id => S.presets.find(p => p.id === id) || { name: 'Shell', color: '#3A3A3E', glyph: '›_' };
// a tool's own logo where there is one (public/logos), else its letter on its colour
const toolBadge = pr => pr.logo ? h('span', { class: 'badge tool-logo' }, h('img', { src: pr.logo, alt: '', draggable: 'false' })) : h('span', { class: 'badge', style: 'background:' + pr.color }, pr.glyph);
const toolBadgeHtml = pr => pr.logo ? '<span class="badge tool-logo"><img src="' + esc(pr.logo) + '" alt="" draggable="false"></span>' : '<span class="badge" style="background:' + esc(pr.color) + '">' + esc(pr.glyph) + '</span>';

class Pane {
  constructor(meta) {
    this.meta = { ...meta };
    const pr = presetOf(meta.preset);
    this.badge = toolBadge(pr);
    this.titleEl = h('span', { class: 'pane-title', title: 'Double-click or right-click to rename' });
    this.subEl = h('span', { class: 'pane-sub hide-m' });
    this.statusEl = h('span', { class: 'status' });
    const btn = (icon, label, fn, cls = '') => { const b = h('button', { class: 'icon-btn ' + cls, title: label, 'aria-label': label, html: svg(icon) }); b.onclick = e => { e.stopPropagation(); fn(); }; return b; };
    this.maxBtn = btn('max', 'Maximize', () => toggleMax(this.meta.id), 'hide-m');
    const head = h('div', { class: 'pane-head' }, this.badge, this.titleEl, this.subEl, this.statusEl,
      btn('restart', 'Restart', () => send({ t: 'restart', id: this.meta.id })), this.maxBtn,
      btn('x', 'Close', () => closePane(this.meta.id)));
    onDouble(this.titleEl, 'term:' + meta.id, () => this.rename());
    head.addEventListener('contextmenu', e => { if (!e.target.closest('button')) this.menu(e); });
    this.body = h('div', { class: 'pane-body' });
    this.el = h('div', { class: 'pane', 'data-id': meta.id }, head, this.body);
    this.el.addEventListener('mousedown', () => setActive(this.meta.id));
    this.el.addEventListener('touchstart', () => setActive(this.meta.id), { passive: true });
    const onData = d => send({ t: 'input', id: this.meta.id, d });
    if (window.Terminal) {
      this.term = new window.Terminal({ fontFamily: '"SF Mono","JetBrains Mono",Menlo,Consolas,monospace', fontSize: isMobile() ? 12 : 13, lineHeight: 1.15, cursorBlink: true, scrollback: 8000, theme: XTERM_THEME, allowProposedApi: true, macOptionIsMeta: true });
      if (window.FitAddon) { this.fitter = new window.FitAddon.FitAddon(); this.term.loadAddon(this.fitter); }
      if (window.WebLinksAddon) this.term.loadAddon(new window.WebLinksAddon.WebLinksAddon());
      this.term.open(this.body);
      this.term.onData(onData);
      if (this.term.textarea) this.term.textarea.addEventListener('focus', () => setActive(this.meta.id));
    } else this.term = new LiteTerm(this.body, onData);
    this.ro = new ResizeObserver(() => { clearTimeout(this.rt); this.rt = setTimeout(() => this.fit(), 60); });
    this.ro.observe(this.body);
    this.update(meta);
  }
  update(patch) {
    Object.assign(this.meta, patch);
    this.titleEl.textContent = this.meta.name;
    this.subEl.textContent = this.meta.cwd || '';
    const ex = this.meta.status === 'exited';
    this.statusEl.textContent = ex ? ('exited ' + (this.meta.exitCode ?? '')).trim() : 'live';
    this.statusEl.classList.toggle('exited', ex);
    renderTabs();
  }
  async rename(anchor = this.titleEl) {
    const name = await editName(anchor, { value: this.meta.name, max: 60, label: 'Terminal name', refocus: () => { if (S.view === 'terminals' && S.active === this.meta.id) this.focus(); } });
    if (name) send({ t: 'rename', id: this.meta.id, name });
    return name;
  }
  // find: where the name is shown at the moment "Rename" is picked (lists re-render while the menu is open)
  menu(e, find = () => this.titleEl) {
    ctxMenu(e, [{ label: 'Rename', fn: () => this.rename(find()) }, { sep: true }, { label: 'Close', danger: true, fn: () => closePane(this.meta.id) }]);
  }
  write(d) { this.term.write(d); }
  reset() { this.term.reset(); }
  fit() {
    if (!this.el.offsetParent || !this.body.clientWidth) return;
    try { if (this.fitter) this.fitter.fit(); else if (this.term.fit) this.term.fit(); } catch {}
    const { cols, rows } = this.term;
    if (cols && rows && (cols !== this.lastCols || rows !== this.lastRows)) { this.lastCols = cols; this.lastRows = rows; send({ t: 'resize', id: this.meta.id, cols, rows }); }
  }
  focus() { if (!isMobile() && !renameOff) this.term.focus(); } // never pull the cursor out of an open rename box
  dispose() { this.ro.disconnect(); this.term.dispose(); this.el.remove(); }
}

function addPane(meta, focus) {
  if (S.panes.has(meta.id)) return;
  const p = new Pane(meta);
  S.panes.set(meta.id, p); S.order.push(meta.id);
  $('#grid').append(p.el);
  if (focus || !S.active) setActive(meta.id);
  updateCounts();
}
function removePane(id) {
  const p = S.panes.get(id); if (!p) return;
  p.dispose(); S.panes.delete(id); S.order = S.order.filter(x => x !== id);
  if (S.maxed === id) S.maxed = null;
  if (S.active === id) { S.active = null; if (S.order.length) setActive(S.order[S.order.length - 1]); }
  updateCounts(); renderTabs();
}
function closePane(id) {
  const p = S.panes.get(id);
  if (p && p.meta.status === 'running' && S.settings && S.settings.confirmClose && !confirm('Close “' + p.meta.name + '”? The process will be stopped.')) return;
  send({ t: 'close', id });
}
function setActive(id) {
  if (!S.panes.has(id)) return;
  const changed = S.active !== id;
  S.active = id;
  for (const [pid, p] of S.panes) p.el.classList.toggle('active', pid === id);
  renderTabs();
  if (changed) { const p = S.panes.get(id); requestAnimationFrame(() => { p.fit(); p.focus(); }); }
}
function toggleMax(id) {
  S.maxed = S.maxed === id ? null : id;
  for (const [pid, p] of S.panes) { p.el.classList.toggle('max', pid === S.maxed); p.maxBtn.innerHTML = svg(pid === S.maxed ? 'min' : 'max'); }
  renderLayout(); setActive(id);
}
function updateCounts() {
  const n = S.panes.size;
  $('#termCount').textContent = n;
  $('#emptyTerms').hidden = n > 0;
  $('#grid').hidden = n === 0;
  $('#keybar').classList.toggle('off', n === 0);
}
function renderLayout() {
  const g = $('#grid'), n = S.panes.size;
  let c;
  if (S.layout === 'auto') c = n <= 1 ? 1 : n <= 4 ? 2 : 3;
  else c = { 1: 1, 2: 2, 4: 2, 6: 3 }[S.layout] || 2;
  g.className = 'grid c' + c + (S.maxed ? ' has-max' : '');
  const rows = S.layout === '1' ? n : Math.ceil(n / c);
  g.style.gridTemplateRows = S.maxed || isMobile() ? '1fr' : 'repeat(' + Math.max(1, rows) + ', minmax(' + (S.layout === '1' ? '320px' : '0') + ',1fr))';
  g.style.overflowY = S.layout === '1' && n > 1 && !S.maxed ? 'auto' : '';
  $$('#layoutSeg button').forEach(b => b.classList.toggle('active', b.dataset.layout === S.layout));
  updateCounts();
  requestAnimationFrame(fitAll);
}
function fitAll() { for (const p of S.panes.values()) p.fit(); }
function renderTabs() {
  const strip = $('#tabstrip'); strip.innerHTML = '';
  for (const id of S.order) {
    const p = S.panes.get(id); if (!p) continue;
    const pr = presetOf(p.meta.preset);
    const b = h('button', { class: 'tab' + (id === S.active ? ' active' : '') }, toolBadge(pr), p.meta.name, p.meta.status === 'exited' ? ' · exited' : '');
    b.onclick = () => setActive(id);
    strip.append(b);
  }
}
$$('#layoutSeg button').forEach(b => b.onclick = () => { S.layout = b.dataset.layout; localStorage.bfLayout = S.layout; S.maxed = null; for (const p of S.panes.values()) p.el.classList.remove('max'); renderLayout(); });
let rz = 0;
window.addEventListener('resize', () => { clearTimeout(rz); rz = setTimeout(renderLayout, 120); });

/* phone key bar */
$$('#keybar [data-key]').forEach(b => b.addEventListener('click', () => { if (S.active) send({ t: 'input', id: S.active, d: KEYS[b.dataset.key] }); }));
$('#cmdline').addEventListener('submit', e => {
  e.preventDefault();
  const v = $('#cmdInput').value;
  if (!S.active) return toast('Open a terminal first');
  const id = S.active;
  send({ t: 'input', id, d: v });
  setTimeout(() => send({ t: 'input', id, d: '\r' }), 40);
  $('#cmdInput').value = '';
});

/* launcher */
function launch(preset, { cmd, cwd, count = 1, injectKeys } = {}) {
  for (let i = 0; i < count; i++) {
    const req = Math.random().toString(36).slice(2);
    S.pending.add(req);
    const name = count > 1 ? presetOf(preset).name + ' ' + (i + 1) : undefined;
    send({ t: 'create', req, preset, cmd, cwd: cwd || undefined, name, injectKeys, cols: 100, rows: 30 });
  }
  go('terminals');
}
function renderPresets() {
  const list = $('#presetList'); list.innerHTML = '';
  for (const p of S.presets) {
    const b = h('button', { type: 'button', class: 'preset' + (p.id === S.launchPreset ? ' sel' : '') }, toolBadge(p), h('span', {}, h('b', {}, p.name), h('small', {}, p.desc)));
    b.onclick = () => { S.launchPreset = p.id; renderPresets(); };
    b.ondblclick = () => { S.launchPreset = p.id; $('#launchBtn').click(); };
    list.append(b);
  }
  const cur = presetOf(S.launchPreset);
  $('#customWrap').hidden = cur.id !== 'custom';
  $('#installHint').textContent = cur.install ? 'Not installed yet?  ' + cur.install : '';
  const quick = $('#quickLaunch'); quick.innerHTML = '';
  for (const p of S.presets.filter(x => x.id !== 'custom').slice(0, 4)) {
    const b = h('button', {}, toolBadge(p), p.name);
    b.onclick = () => launch(p.id);
    quick.append(b);
  }
}
$('#newTermBtn').onclick = () => { $('#launchInject').checked = S.settings.injectKeys !== false; renderPresets(); $('#launcher').showModal(); };
$('#launcher').addEventListener('close', () => {
  if ($('#launcher').returnValue !== 'launch') return;
  const cmd = $('#customCmd').value.trim();
  if (S.launchPreset === 'custom' && !cmd) return toast('Enter a command for the custom terminal', 'bad');
  launch(S.launchPreset, { cmd, cwd: $('#launchCwd').value.trim(), count: +$('#launchCount').value, injectKeys: $('#launchInject').checked });
});
document.addEventListener('keydown', e => {
  if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 't') { e.preventDefault(); $('#newTermBtn').click(); }
  if ((e.ctrlKey || e.metaKey) && e.altKey && /^[1-9]$/.test(e.key)) { const id = S.order[+e.key - 1]; if (id) { e.preventDefault(); setActive(id); } }
});

/* providers */
const initials = n => (n.match(/[A-Za-z]/) || ['?'])[0].toUpperCase();
async function loadProviders() {
  try { S.providers = (await api('/api/providers')).providers; } catch { return; }
  $('#provCount').textContent = S.providers.filter(p => p.configured).length;
  if (S.view === 'providers') renderProviders();
  refreshChatProviders();
}
function renderProviders() {
  const box = $('#providerCards'); box.innerHTML = '';
  for (const p of S.providers) {
    if (p.sub) { box.append(subCard(p)); continue; }
    const needsBase = p.id === 'custom';
    const keyIn = h('input', { type: 'password', placeholder: p.keyHint ? 'Saved · ' + p.keyHint : (p.id === 'custom' ? 'API key (optional)' : 'Paste API key'), autocomplete: 'off', spellcheck: 'false', 'aria-label': p.name + ' API key' });
    const baseIn = h('input', { value: p.baseUrl, placeholder: p.defaultBase || 'https://your-endpoint/v1', spellcheck: 'false' });
    const modelIn = h('input', { value: p.model, list: 'ml-' + p.id, spellcheck: 'false' });
    const dl = h('datalist', { id: 'ml-' + p.id }, p.models.map(m => h('option', { value: m })));
    const out = h('p', { class: 'test-out' });
    if (p.lastTest) { out.textContent = p.lastTest.ok ? '✓ Verified · ' + p.lastTest.count + ' models · ' + p.lastTest.ms + ' ms' : '✕ ' + p.lastTest.error; out.className = 'test-out ' + (p.lastTest.ok ? 'ok' : 'bad'); }
    const status = p.configured ? (p.lastTest && !p.lastTest.ok ? h('span', { class: 'pill bad' }, 'Check key') : h('span', { class: 'pill on' }, 'Connected')) : h('span', { class: 'pill' }, 'Not connected');
    const saveB = h('button', { class: 'btn primary sm' }, p.configured ? 'Update' : 'Connect');
    const testB = h('button', { class: 'btn sm', disabled: !p.configured }, 'Test');
    const rmB = p.configured ? h('button', { class: 'btn ghost sm' }, 'Remove') : null;
    const body = [h('div', { class: 'card-head' }, h('span', { class: 'badge', style: 'background:' + p.color }, initials(p.name)), h('div', {}, h('b', {}, p.name), h('small', {}, p.tagline)), status)];
    if (!p.noKey) body.push(h('label', { class: 'field' }, h('span', {}, 'API key'), keyIn));
    if (needsBase || p.noKey) body.push(h('label', { class: 'field' }, h('span', {}, 'Endpoint URL'), baseIn));
    const adv = h('details', {}, h('summary', {}, 'Default model' + (needsBase || p.noKey ? '' : ' & endpoint')), h('label', { class: 'field' }, h('span', {}, 'Default model'), modelIn, dl));
    if (!needsBase && !p.noKey) adv.append(h('label', { class: 'field' }, h('span', {}, 'Endpoint override'), baseIn));
    body.push(adv, out, h('div', { class: 'card-foot' }, saveB, testB, rmB, p.keyUrl ? h('a', { href: p.keyUrl, target: '_blank', rel: 'noopener' }, p.noKey ? 'Get Ollama ↗' : 'Get a key ↗') : null));
    const card = h('div', { class: 'card' + (p.configured ? ' on' : '') }, body);
    saveB.onclick = async () => {
      if (!p.noKey && p.id !== 'custom' && !keyIn.value.trim() && !p.configured) { out.textContent = 'Paste your API key first'; out.className = 'test-out bad'; return keyIn.focus(); }
      saveB.disabled = true;
      try {
        await api('/api/providers/' + p.id, { method: 'PUT', body: { apiKey: keyIn.value, baseUrl: baseIn.value, model: modelIn.value } });
        out.textContent = 'Saved — verifying…'; out.className = 'test-out';
        const t = await api('/api/providers/' + p.id + '/test', { method: 'POST' });
        toast(t.ok ? p.name + ' connected' : p.name + ' saved, but the test failed', t.ok ? 'ok' : 'bad');
        await loadProviders();
      } catch (e) { out.textContent = e.message; out.className = 'test-out bad'; }
      saveB.disabled = false;
    };
    testB.onclick = async () => {
      testB.disabled = true; out.textContent = 'Testing…'; out.className = 'test-out';
      const t = await api('/api/providers/' + p.id + '/test', { method: 'POST' }).catch(e => ({ ok: false, error: e.message }));
      out.textContent = t.ok ? '✓ Verified · ' + t.count + ' models · ' + t.ms + ' ms' : '✕ ' + t.error; out.className = 'test-out ' + (t.ok ? 'ok' : 'bad');
      testB.disabled = false;
    };
    if (rmB) rmB.onclick = async () => { if (!confirm('Remove ' + p.name + ' and its saved key?')) return; await api('/api/providers/' + p.id, { method: 'DELETE' }); toast(p.name + ' removed'); loadProviders(); };
    box.append(card);
  }
}
// a Claude / ChatGPT plan: no key, just the CLI login; Chat then always uses the cheapest model of that plan
function subCard(p) {
  const out = h('p', { class: 'test-out' });
  if (p.lastTest) { out.textContent = p.lastTest.ok ? '✓ Answered in ' + (p.lastTest.ms / 1000).toFixed(1) + ' s' : '✕ ' + p.lastTest.error; out.className = 'test-out ' + (p.lastTest.ok ? 'ok' : 'bad'); }
  const who = p.signedIn ? 'Signed in' + (p.signedIn.email ? ' as ' + p.signedIn.email : '') + (p.signedIn.plan ? ' · ' + p.signedIn.plan : '') : 'Not signed in. ' + p.loginHint + ', then come back here.';
  const loginB = h('button', { class: 'btn ' + (p.configured ? 'sm' : 'primary sm') }, p.configured ? 'Switch account' : 'Sign in');
  const testB = h('button', { class: 'btn sm', disabled: !p.configured }, 'Test');
  const refreshB = h('button', { class: 'btn ghost sm' }, 'Refresh');
  const card = h('div', { class: 'card' + (p.configured ? ' on' : '') },
    h('div', { class: 'card-head' }, h('span', { class: 'badge', style: 'background:' + p.color }, initials(p.name)), h('div', {}, h('b', {}, p.name), h('small', {}, p.tagline)), h('span', { class: 'pill' + (p.configured ? ' on' : '') }, p.configured ? 'Connected' : 'Not connected')),
    h('p', { class: 'muted sm' }, who),
    h('p', { class: 'muted sm' }, 'Chat uses ', h('b', {}, p.model), ' with ', h('b', {}, p.effort), ' effort. No API key, it counts against your plan.'),
    out, h('div', { class: 'card-foot' }, loginB, testB, refreshB));
  loginB.onclick = () => { launch('custom', { cmd: p.login, name: 'Sign in · ' + p.name }); toast(p.loginHint + ', then press Refresh in Providers.', 'ok'); };
  refreshB.onclick = () => loadProviders();
  testB.onclick = async () => {
    testB.disabled = true; out.textContent = 'Asking…'; out.className = 'test-out';
    const t = await api('/api/providers/' + p.id + '/test', { method: 'POST' }).catch(e => ({ ok: false, error: e.message }));
    out.textContent = t.ok ? '✓ Answered in ' + (t.ms / 1000).toFixed(1) + ' s' : '✕ ' + t.error; out.className = 'test-out ' + (t.ok ? 'ok' : 'bad');
    testB.disabled = false;
  };
  return card;
}

/* chat */
const C = { messages: JSON.parse(localStorage.bfChat || '[]'), system: localStorage.bfSystem || '', ctrl: null };
const saveChat = () => { localStorage.bfChat = JSON.stringify(C.messages.slice(-200)); };
function refreshChatProviders() {
  const sel = $('#chatProvider');
  const live = S.providers.filter(p => p.configured);
  const prev = sel.value || localStorage.bfProvider;
  sel.innerHTML = '';
  if (!live.length) sel.append(h('option', { value: '' }, 'No provider'));
  for (const p of live) sel.append(h('option', { value: p.id }, p.name));
  if (live.some(p => p.id === prev)) sel.value = prev;
  syncModels();
  if (!C.ctrl) renderChat();
}
function syncModels() {
  const p = S.providers.find(x => x.id === $('#chatProvider').value);
  $('#modelList').innerHTML = '';
  if (!p) { $('#chatModel').value = ''; return; }
  for (const m of p.models) $('#modelList').append(h('option', { value: m }));
  $('#chatModel').value = localStorage['bfModel_' + p.id] || p.model;
}
$('#chatProvider').onchange = () => { localStorage.bfProvider = $('#chatProvider').value; syncModels(); };
$('#chatModel').onchange = () => { const id = $('#chatProvider').value; if (id) localStorage['bfModel_' + id] = $('#chatModel').value; };
$('#newChat').onclick = () => { if (C.ctrl) C.ctrl.abort(); C.messages = []; saveChat(); renderChat(); $('#chatMeta').textContent = ''; $('#prompt').focus(); };
$('#sysBtn').onclick = () => { $('#sysPrompt').value = C.system; $('#sysDialog').showModal(); };
$('#sysDialog').addEventListener('close', () => { C.system = $('#sysPrompt').value.trim(); localStorage.bfSystem = C.system; $('#sysBtn').classList.toggle('on', !!C.system); });

function md(text) {
  const parts = String(text).split('```');
  let html = '';
  parts.forEach((part, i) => {
    if (i % 2) {
      const nl = part.indexOf('\n');
      const lang = nl > -1 ? part.slice(0, nl).trim() : '';
      const code = nl > -1 ? part.slice(nl + 1) : part;
      html += '<div class="code"><div class="code-head"><span>' + esc(lang || 'code') + '</span><button data-act="copy">Copy</button><button data-act="run">Run in terminal</button></div><pre><code>' + esc(code.replace(/\n$/, '')) + '</code></pre></div>';
    } else {
      html += part.split(/\n{2,}/).filter(s => s.trim()).map(p => '<p>' + esc(p).replace(/`([^`\n]+)`/g, '<code>$1</code>').replace(/\*\*([^*\n]+)\*\*/g, '<b>$1</b>').replace(/\n/g, '<br>') + '</p>').join('');
    }
  });
  return html;
}
function providerName(id) { const p = S.providers.find(x => x.id === id); return p ? p.name : (id || 'Assistant'); }
function renderChat() {
  const log = $('#chatLog'); log.innerHTML = '';
  if (!C.messages.length) {
    const hasProv = S.providers.some(p => p.configured);
    const sug = [['E-mail', 'Summarise my five newest emails in Gmail'], ['Screenshot', 'Take a screenshot of … and email it to …'], ['Research', 'Find the three best sources on … and summarise them'], ['Code', 'Explain this error and how to fix it']];
    log.append(h('div', { class: 'chat-empty' }, h('span', { class: 'logo' }), h('h3', {}, hasProv ? 'What can I do for you?' : 'Connect a provider to start'),
      h('p', { class: 'muted' }, hasProv ? 'Ask anything, add pictures, or let it use its browser: e-mail, research, screenshots, forms.' : 'Sign in with your Claude or ChatGPT plan, or add an API key, in Providers.'),
      hasProv ? h('div', { class: 'suggest' }, sug.map(([k, s]) => h('button', { type: 'button', onclick: () => { const p = $('#prompt'); p.value = s; p.focus(); autoGrow(); const i = s.indexOf('…'); if (i >= 0) p.setSelectionRange(i, i + 1); } }, h('i', {}, k), s))) : h('button', { class: 'btn primary', style: 'margin-top:18px', onclick: () => go('providers') }, 'Open Providers')));
    return;
  }
  for (const m of C.messages) log.append(msgEl(m));
  $('#chatScroll').scrollTop = $('#chatScroll').scrollHeight;
}
function msgEl(m) {
  const user = m.role === 'user';
  const pv = S.providers.find(p => p.id === m.provider);
  const logo = user ? '' : /claude|anthropic/i.test(m.provider || '') ? '/logos/claude.svg' : /chatgpt|openai|codex/i.test(m.provider || '') ? '/logos/codex.svg' : '';
  const av = logo ? h('div', { class: 'avatar tool' }, h('img', { src: logo, alt: '' })) : h('div', { class: 'avatar', style: !user && pv ? 'background:' + pv.color : '' }, user ? 'Y' : initials(providerName(m.provider)));
  const text = h('div', { class: 'msg-text', html: m.error ? '<p class="err">' + esc(m.error) + '</p>' : md(m.content) });
  const name = h('div', { class: 'msg-name' }, user ? 'You' : providerName(m.provider), !user && m.model ? h('span', {}, m.model + (m.ms ? ' · ' + (m.ms / 1000).toFixed(1) + 's' : '')) : null);
  const steps = !user && m.steps && m.steps.length && window.chatSteps ? chatSteps(m.steps) : null; // what the chat did in its browser (public/browser.js)
  const files = m.files && m.files.length && window.ChatFiles ? ChatFiles.view(m.files) : null; // pictures and files added to the message (public/chatfiles.js)
  const el = h('div', { class: 'msg ' + m.role }, av, h('div', { class: 'msg-body' }, name, steps, files, text));
  el._text = text; el._steps = steps;
  return el;
}
$('#chatLog').addEventListener('click', e => {
  const b = e.target.closest('[data-act]'); if (!b) return;
  const code = b.closest('.code').querySelector('code').textContent;
  if (b.dataset.act === 'copy') {
    if (navigator.clipboard) navigator.clipboard.writeText(code).then(() => toast('Copied', 'ok'), () => toast('Copy not available', 'bad'));
    else toast('Copy needs HTTPS or localhost', 'bad');
  } else {
    if (!S.active) return toast('Open a terminal first', 'bad');
    send({ t: 'input', id: S.active, d: code.replace(/\n/g, '\r') });
    toast('Sent to ' + S.panes.get(S.active).meta.name, 'ok');
    go('terminals');
  }
});
function autoGrow() { const t = $('#prompt'); t.style.height = 'auto'; t.style.height = Math.min(t.scrollHeight, 220) + 'px'; }
$('#prompt').addEventListener('input', autoGrow);
$('#prompt').addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && !isMobile()) { e.preventDefault(); $('#composer').requestSubmit(); } });
$('#composer').addEventListener('submit', async e => {
  e.preventDefault();
  if (C.ctrl) { C.ctrl.abort(); return; }
  const text = $('#prompt').value.trim();
  const provider = $('#chatProvider').value, model = $('#chatModel').value.trim();
  const files = window.ChatFiles ? ChatFiles.ready() : [];
  if (!files || (!text && !files.length)) return;
  if (!provider) { toast('Connect a provider first', 'bad'); return go('providers'); }
  if (!C.messages.length) $('#chatLog').innerHTML = '';
  $('#prompt').value = ''; autoGrow(); if (files.length) ChatFiles.clear();
  const um = { role: 'user', content: text, ...(files.length ? { files } : {}) }; C.messages.push(um); $('#chatLog').append(msgEl(um));
  const am = { role: 'assistant', content: '', provider, model }; const el = msgEl(am); $('#chatLog').append(el);
  el._text.classList.add('typing');
  const scroll = () => { const s = $('#chatScroll'); if (s.scrollHeight - s.scrollTop - s.clientHeight < 160) s.scrollTop = s.scrollHeight; };
  scroll();
  C.ctrl = new AbortController();
  $('#sendBtn').textContent = 'Stop'; $('#chatMeta').textContent = 'Streaming…';
  const hist = C.messages.filter(m => !m.error && (m.content || m.files)).slice(-40).map(({ role, content, files }) => ({ role, content: content || '', ...(files ? { files } : {}) }));
  try {
    const r = await fetch('/api/chat', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ provider, model, system: C.system, messages: hist, browser: !!(window.ChorusBrowser && ChorusBrowser.chatCan(provider)) }), signal: C.ctrl.signal });
    if (!r.ok) { const j = await r.json().catch(() => ({})); throw new Error(j.error || r.statusText); }
    const reader = r.body.getReader(); const td = new TextDecoder(); let buf = ''; let raf = 0;
    for (;;) {
      const { value, done } = await reader.read(); if (done) break;
      buf += td.decode(value, { stream: true });
      let i;
      while ((i = buf.indexOf('\n\n')) >= 0) {
        const chunk = buf.slice(0, i); buf = buf.slice(i + 2);
        if (!chunk.startsWith('data:')) continue;
        const j = JSON.parse(chunk.slice(5));
        if (j.delta) { am.content += j.delta; if (!raf) raf = requestAnimationFrame(() => { raf = 0; el._text.innerHTML = md(am.content); scroll(); }); }
        if (j.tool) { (am.steps = am.steps || []).push(j.tool); const s = chatSteps(am.steps); if (el._steps) el._steps.replaceWith(s); else el._text.before(s); el._steps = s; ChorusBrowser.onTool(j.tool); scroll(); }
        if (j.error) throw new Error(j.error);
        if (j.done) { am.ms = j.ms; if (j.model) am.model = j.model; $('#chatMeta').textContent = j.usage && j.usage.output ? j.usage.output + ' tokens · ' + (j.ms / 1000).toFixed(1) + 's' : (j.ms / 1000).toFixed(1) + 's'; }
      }
    }
  } catch (err) {
    if (err.name !== 'AbortError') { am.error = err.message; $('#chatMeta').textContent = ''; } else $('#chatMeta').textContent = 'Stopped';
  } finally {
    C.ctrl = null; $('#sendBtn').textContent = 'Send';
    const fresh = msgEl(am); el.replaceWith(fresh);
    if (am.content || am.error || am.steps) C.messages.push(am); else fresh.remove();
    saveChat(); scroll();
  }
});

/* remote */
let pairTimer = null;
async function loadRemote() {
  let r; try { r = await api('/api/remote'); } catch { return; }
  $('#portHint').textContent = r.port;
  const best = r.urls[0];
  const qr = $('#qr'); qr.innerHTML = '';
  if (!r.remoteEnabled) qr.textContent = 'Remote is off. Start Chorus with HOST=0.0.0.0 to allow phones.';
  else if (!best) qr.textContent = 'No network found. Connect this computer to Wi-Fi or LAN.';
  else if (window.qrcode) { const q = window.qrcode(0, 'M'); q.addData(best.pair); q.make(); qr.innerHTML = q.createSvgTag({ cellSize: 6, margin: 0, scalable: true }); }
  else qr.textContent = 'Open this link on your phone:\n' + best.pair;
  const urls = $('#pairUrls'); urls.innerHTML = '';
  for (const u of r.urls) {
    const c = h('button', { class: 'icon-btn', title: 'Copy pairing link', 'aria-label': 'Copy pairing link', html: svg('copy') });
    c.onclick = () => navigator.clipboard ? navigator.clipboard.writeText(u.pair).then(() => toast('Pairing link copied', 'ok'), () => prompt('Copy this link', u.pair)) : prompt('Copy this link', u.pair);
    urls.append(h('div', { class: 'url' }, h('code', {}, u.url), h('small', {}, u.iface), c));
  }
  clearInterval(pairTimer);
  const tick = () => { const s = Math.max(0, Math.round((r.expires - Date.now()) / 1000)); $('#pairExp').textContent = s ? 'Code expires in ' + Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0') : 'Code expired — tap New code'; if (!s) clearInterval(pairTimer); };
  tick(); pairTimer = setInterval(tick, 1000);
  loadDevices();
}
$('#pairNew').onclick = loadRemote;
async function loadDevices() {
  const { devices } = await api('/api/devices');
  const box = $('#devices'); box.innerHTML = '';
  for (const d of devices) {
    const mob = /iPhone|iPad|Android/.test(d.device);
    const rm = d.current ? h('span', { class: 'pill on' }, 'This device') : h('button', { class: 'btn ghost sm' }, 'Revoke');
    if (!d.current) rm.onclick = async () => { await api('/api/devices/' + d.id, { method: 'DELETE' }); toast('Device signed out', 'ok'); loadDevices(); };
    box.append(h('div', { class: 'device' }, h('span', { class: 'ico', html: svg(mob ? 'phone' : 'laptop') }), h('div', {}, h('b', {}, d.device), d.online ? h('span', { class: 'online', title: 'Online now' }) : null, h('small', {}, (({ paired: 'Paired via QR', github: 'GitHub', google: 'Google', local: 'This computer' })[d.kind] || 'Older sign-in') + (d.account && d.kind !== 'local' ? ' ' + d.account.replace(/^\w+:/, '') : '') + ' · ' + d.ip + ' · active ' + ago(d.lastSeen))), rm));
  }
}
function ago(t) { const s = (Date.now() - t) / 1000; return s < 90 ? 'just now' : s < 3600 ? Math.round(s / 60) + ' min ago' : s < 86400 ? Math.round(s / 3600) + ' h ago' : Math.round(s / 86400) + ' d ago'; }

/* settings */
async function loadSettings() {
  const r = await api('/api/settings');
  S.settings = r.settings;
  $('#setInject').checked = r.settings.injectKeys; $('#setCwd').value = r.settings.defaultCwd; $('#setShell').value = r.settings.shell || '';
  $('#setShell').placeholder = 'Default: ' + r.shell;
  $('#ptyInfo').textContent = { native: 'Full terminals (node-pty)', 'python-pty': 'Full terminals (python pty)', pipe: 'Basic terminals — run npm install for full support' }[r.ptyMode];
}
$('#saveSettings').onclick = async () => {
  try { const r = await api('/api/settings', { method: 'PUT', body: { injectKeys: $('#setInject').checked, defaultCwd: $('#setCwd').value.trim(), shell: $('#setShell').value.trim() } }); S.settings = r.settings; toast('Settings saved', 'ok'); }
  catch (e) { toast(e.message, 'bad'); }
};
$('#signoutOthers').onclick = async () => {
  try { await api('/api/signout-others', { method: 'POST' }); toast('All other devices were signed out', 'ok'); }
  catch (err) { toast(err.message, 'bad'); }
};

/* boot */
async function start() {
  $('#auth').hidden = true; $('#app').hidden = false;
  const [pr, st, info] = await Promise.all([api('/api/presets'), api('/api/settings'), fetch('/api/state').then(r => r.json())]);
  S.presets = pr.presets; S.settings = st.settings;
  $('#aboutLine').textContent = 'v' + info.version + ' · ' + info.hostname;
  const sa = $('#signinAccount'); if (sa) sa.textContent = info.account ? 'This device: signed in via ' + info.account.replace(/^(\w+):/, (_, p) => ({ github: 'GitHub ', google: 'Google ', local: '' })[p] ?? p + ' ') : '';
  renderPresets();
  connect();
  await loadProviders();
  $('#sysBtn').classList.toggle('on', !!C.system);
  renderLayout();
  const v = location.hash.slice(1);
  go(v && document.getElementById('view-' + v) ? v : 'terminals');
}
(async function boot() {
  paintIcons();
  try {
    const st = await fetch('/api/state').then(r => r.json());
    if (!st.authed) showAuth(st); else start();
  } catch { document.body.innerHTML = '<p style="padding:24px">Chorus server is not reachable.</p>'; }
})();
