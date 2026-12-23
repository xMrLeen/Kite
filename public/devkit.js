/* Everyday coding helpers in the workspace:
   - Live preview: a dev server a terminal prints (http://localhost:5173 …) gets a ▶ button in the pane head; it opens next to the terminals.
   - Fix error: when a shell shows an error, one click hands the error to an agent in the same workspace, or to the chat.
   - Ask all: one message to every agent in the workspace at once (compare Claude Code and Codex side by side).
   - Recap: the chat sums up what every terminal has been doing, like a stand-up.
   Also in the command palette (Ctrl+K, public/v4.js BFPaletteExtra). */
'use strict';
(function () {
ICONS.play = '<path d="M8 5.5v13l10.5-6.5z"/>';
ICONS.bolt = '<path d="M13 3 5 13.5h6L10 21l8-10.5h-6z"/>';
ICONS.cast = '<path d="M4.9 19.1a10 10 0 0 1 0-14.2M19.1 4.9a10 10 0 0 1 0 14.2M7.8 16.2a6 6 0 0 1 0-8.4M16.2 7.8a6 6 0 0 1 0 8.4"/><circle cx="12" cy="12" r="1.8"/>';
ICONS.recap = '<rect x="5" y="3.5" width="14" height="17" rx="2"/><path d="M9 8h6M9 12h6M9 16h3.5"/>';
const AGENTS = ['claude', 'codex', 'gemini', 'aider', 'opencode'];
const SELF = location.port;
const D = new Map(); // pane id -> { born, urls: [], err: 0, box }
const st = p => { let s = D.get(p.meta.id); if (!s) { s = { born: Date.now(), urls: [], err: 0, box: null, tail: '' }; D.set(p.meta.id, s); } return s; };
// control sequences become spaces: Windows' console moves the cursor between lines instead of printing a line break
const strip = s => String(s).replace(/\x1b\][^\x07\x1b]*(\x07|\x1b\\)/g, ' ').replace(/\x1b\[[0-9;?<>=]*[ -/]*[@-~]/g, ' ').replace(/\x1b[()][0-9A-Za-z]|\x1b[=>78DEHM]/g, ' ');
const paneTabOf = p => p.meta.tab && S.tabs && S.tabs.some(t => t.id === p.meta.tab) ? p.meta.tab : (S.tabs && S.tabs[0] ? S.tabs[0].id : 'main');
const agentsIn = tab => [...S.panes.values()].filter(p => AGENTS.includes(p.meta.preset) && p.meta.status === 'running' && (!tab || paneTabOf(p) === tab));
const curTabId = () => S.tab || (S.tabs && S.tabs[0] && S.tabs[0].id);
// text as the terminal shows it (xterm keeps the rendered screen, so redraws come out clean)
function lines(p, n) {
  const b = p.term && p.term.buffer && p.term.buffer.active; let out = [];
  if (b) for (let i = Math.max(0, b.length - n); i < b.length; i++) { const l = b.getLine(i); out.push(l ? l.translateToString(true) : ''); }
  else out = String((p.term && p.term.pre && p.term.pre.textContent) || '').split('\n').slice(-n);
  while (out.length && !out[out.length - 1].trim()) out.pop();
  return out;
}
// into an agent's prompt as one paste (several lines stay one message), then Enter
function pasteTo(p, text) {
  send({ t: 'input', id: p.meta.id, d: '\x1b[200~' + text.replace(/\r?\n/g, '\n') + '\x1b[201~' });
  setTimeout(() => send({ t: 'input', id: p.meta.id, d: '\r' }), 150);
}

/* ── watching what terminals print ── */
const URL_RE = /\bhttps?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]):(\d{2,5})(?:\/[^\s"'<>)\]│]*)?/gi;
const ERR_RE = /(Traceback \(most recent call last\)|npm ERR!|\berror TS\d+|\b[A-Z]\w*(Error|Exception): |\bERR_[A-Z_]{3,}|\bpanic: |\bfatal: |\berror\[E\d+\]|FullyQualifiedErrorId|Build failed|Compilation failed|\bFAILED\b)/;
const _write = Pane.prototype.write;
Pane.prototype.write = function (d) {
  _write.call(this, d);
  try { look(this, d); } catch {}
};
function look(p, d) {
  const s = st(p), t = strip(d); if (!t.trim()) return;
  s.tail = (s.tail + t).slice(-2000);
  let m, changed = false; URL_RE.lastIndex = 0;
  while ((m = URL_RE.exec(s.tail))) {
    if (m[1] === SELF) continue; // Chorus itself
    const u = m[0].replace('0.0.0.0', 'localhost').replace('[::1]', 'localhost').replace(/[.,;:]+$/, '');
    if (!s.urls.includes(u)) { s.urls = [u, ...s.urls.filter(x => new URL(x).port !== new URL(u).port)].slice(0, 4); changed = true; }
  }
  // errors: only in shells (agents talk about errors all the time), and not in the old output replayed on connect
  if (!AGENTS.includes(p.meta.preset) && Date.now() - s.born > 2500 && ERR_RE.test(t)) { s.err = Date.now(); changed = true; }
  if (changed) chips(p);
}
function chips(p) {
  const s = st(p);
  if (!s.box || !s.box.isConnected) { s.box = h('span', { class: 'dk-chips' }); if (p.statusEl && p.statusEl.parentNode) p.statusEl.before(s.box); }
  s.box.innerHTML = '';
  if (s.urls.length) {
    const u = s.urls[0], port = new URL(u).port;
    const b = h('button', { type: 'button', class: 'dk-chip dk-prev new', title: 'Preview ' + u + ' next to the terminals' + (s.urls.length > 1 ? ' (right-click: the others)' : '') }, h('i', { class: 'ico s', html: svg('play') }), ':' + port);
    b.onclick = e => { e.stopPropagation(); preview(u); };
    b.oncontextmenu = e => { e.preventDefault(); e.stopPropagation(); ctxMenu(e, s.urls.map(x => ({ label: 'Preview ' + x.replace(/^https?:\/\//, ''), fn: () => preview(x) }))); };
    setTimeout(() => b.classList.remove('new'), 2400);
    s.box.append(b);
  }
  if (s.err && Date.now() - s.err < 10 * 60e3) {
    const b = h('button', { type: 'button', class: 'dk-chip dk-err', title: 'Hand this error to an agent or the chat' }, h('i', { class: 'ico s', html: svg('bolt') }), 'Fix error');
    b.onclick = e => { e.stopPropagation(); fixMenu(e, p); };
    s.box.append(b);
  }
}

/* ── live preview ── */
function preview(url) {
  if (window.BFWeb && BFWeb.CAN) {
    if (S.view !== 'terminals') go('terminals');
    if (!document.body.classList.contains('ins-open') && $('#insBtn')) $('#insBtn').click();
    const t = $('#insTabs [data-t="browser"]'); if (t) t.click();
    setTimeout(() => BFWeb.open(url, { tab: true }), 150);
  } else window.open(url, '_blank', 'noopener');
}

/* ── fix error ── */
function fixMenu(e, p) {
  const text = 'This error appeared in my terminal "' + p.meta.name + '" (folder ' + (p.meta.cwd || '?') + '). Find the cause and fix it:\n\n```\n' + lines(p, 40).join('\n').slice(-6000) + '\n```';
  const done = () => { st(p).err = 0; chips(p); };
  const list = agentsIn(paneTabOf(p)).filter(a => a !== p);
  ctxMenu(e, [
    ...list.map(a => ({ label: 'Send to ' + a.meta.name, fn: () => { pasteTo(a, text); setActive(a.meta.id); toast('Sent the error to ' + a.meta.name, 'ok'); done(); } })),
    ...(list.length ? [{ sep: true }] : []),
    { label: 'Ask in Chat', fn: () => { toChat(text); done(); } },
    { label: 'Start Claude Code on it', fn: () => { S.dkFix = text; launch('claude', { cwd: p.meta.cwd }); done(); } },
  ]);
}
// a Claude Code started from "Fix error" gets the error as its first message, once it is ready for input
const _onMsg = onMsg;
onMsg = function (m) {
  _onMsg(m);
  if (m.t === 'created' && S.dkFix && m.meta && m.meta.preset === 'claude') {
    const fix = S.dkFix; S.dkFix = null; const id = m.meta.id; let tries = 0;
    const text = typeof fix === 'string' ? fix : fix.text, enter = typeof fix === 'string' || fix.enter !== false; // { enter: false }: the code view hands code over and you add the question
    const put = p => { if (enter) return pasteTo(p, text); send({ t: 'input', id: p.meta.id, d: '\x1b[200~' + text.replace(/\r?\n/g, '\n') + '\x1b[201~' }); if (S.active === id) p.focus(); };
    const tick = () => { const p = S.panes.get(id); if (!p) return; const l = lines(p, 30).join('\n'); if (/[>❯]\s*$|Try "|\? for shortcuts/m.test(l) || ++tries > 40) put(p); else setTimeout(tick, 500); };
    setTimeout(tick, 2500);
  }
};
function toChat(text, auto = true) {
  go('chat');
  const pr = $('#prompt'); pr.value = text; pr.dispatchEvent(new Event('input'));
  if (auto && $('#chatProvider').value) setTimeout(() => $('#composer').requestSubmit(), 60); else pr.focus();
}

/* ── ask all agents ── */
const dlg = h('dialog', { class: 'modal dk-ask' });
dlg.innerHTML = '<form method="dialog" class="modal-card"><div class="modal-head"><h3>Ask all agents</h3><button class="icon-btn" value="cancel" aria-label="Close">✕</button></div>' +
  '<p class="muted sm">One message to every agent you tick, at the same time. Good for comparing answers, or giving everyone the same instruction.</p>' +
  '<textarea id="dkAskText" rows="5" placeholder="e.g. Review the last change for bugs and say what you would improve."></textarea><div class="dk-who" id="dkWho"></div>' +
  '<div class="modal-foot"><span class="muted sm">Ctrl+Enter sends</span><button class="btn ghost" value="cancel">Cancel</button><button class="btn primary" value="send" id="dkAskSend">Send to all</button></div></form>';
document.body.append(dlg);
function askAll() {
  go('terminals');
  const list = agentsIn(curTabId()).length ? agentsIn(curTabId()) : agentsIn();
  const who = $('#dkWho'); who.innerHTML = '';
  if (!list.length) who.append(h('p', { class: 'muted sm' }, 'No agent is running yet. Start Claude Code or Codex with “New terminal”.'));
  for (const p of list) who.append(h('label', { class: 'dk-agent' }, h('input', { type: 'checkbox', checked: true, 'data-id': p.meta.id }), toolBadge(presetOf(p.meta.preset)), h('span', {}, p.meta.name)));
  $('#dkAskSend').disabled = !list.length;
  dlg.showModal(); setTimeout(() => $('#dkAskText').focus(), 30);
}
$('#dkAskText').addEventListener('keydown', e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); $('#dkAskSend').click(); } });
dlg.addEventListener('close', () => {
  if (dlg.returnValue !== 'send') return;
  const text = $('#dkAskText').value.trim(); if (!text) return;
  const ids = $$('#dkWho input:checked').map(i => i.dataset.id), list = ids.map(id => S.panes.get(id)).filter(Boolean);
  list.forEach((p, i) => setTimeout(() => pasteTo(p, text), i * 120));
  if (list.length) { toast('Sent to ' + list.length + (list.length === 1 ? ' agent' : ' agents'), 'ok'); $('#dkAskText').value = ''; }
});

/* ── recap ── */
function recap() {
  const panes = [...S.panes.values()].filter(p => lines(p, 5).length);
  if (!panes.length) return toast('No terminal has output yet', 'bad');
  if (!$('#chatProvider').value) { toast('Connect a provider for the chat first', 'bad'); return go('providers'); }
  let budget = 30000;
  const blocks = panes.map(p => { const t = lines(p, 120).join('\n').replace(/\n{3,}/g, '\n\n').slice(-Math.min(3500, Math.max(600, budget / panes.length))); budget -= t.length; return '### ' + p.meta.name + ' (' + presetOf(p.meta.preset).name + ', ' + (p.meta.status === 'running' ? 'running' : 'stopped') + ', folder ' + (p.meta.cwd || '?') + ')\n```\n' + t + '\n```'; });
  toChat('Here is the end of what each of my terminals in Chorus shows right now. Give me a short stand-up style recap: per terminal what it worked on, what is finished, what is stuck or waiting for me, then the three most useful next steps. Be brief and concrete.\n\n' + blocks.join('\n\n'));
}

/* ── buttons and the palette ── */
const tb = (icon, label, fn) => { label = label.replace('at once', 'at once (Ctrl+Shift+B)'); const b = h('button', { class: 'icon-btn dk-top hide-m', type: 'button', title: label, 'aria-label': label, html: svg(icon) }); b.onclick = fn; return b; };
$('#newTermBtn').before(tb('cast', 'Ask all agents at once', askAll), tb('recap', 'Recap: what did my terminals do?', recap));
document.addEventListener('keydown', e => { if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'b' && !e.altKey) { e.preventDefault(); askAll(); } });
window.BFDevkit = { D, preview, askAll, recap, agentsIn, pasteTo, lines };
window.BFPaletteExtra = () => {
  const it = [
    { g: 'Actions', label: 'Ask all agents…', hint: 'Ctrl+Shift+B', run: askAll },
    { g: 'Actions', label: 'Recap: what did my terminals do?', hint: 'in Chat', run: recap },
  ];
  for (const [id, s] of D) { const p = S.panes.get(id); if (p) for (const u of s.urls) it.push({ g: 'Actions', label: 'Preview ' + u.replace(/^https?:\/\//, ''), hint: p.meta.name, run: () => preview(u) }); }
  return it;
};
})();
