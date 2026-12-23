/* Chorus Helper (lib/helper.js): the main chat, with two modes switched at the top.
   - Chat: a normal chatbot on whatever is connected (Claude or ChatGPT plan, API keys). Work: you say what you want, the Helper writes
     proper prompts for agents, starts them in a workspace of their own, and reports back when they are done, often with options to click.
     One conversation can switch between both; each side hears what happened on the other.
   - Under the text field: the model (only connected providers), the effort, which account (Claude / ChatGPT logins) and, in Work, the
     folder the agents work in. Pictures and files: the clip button, Ctrl+V, or dropping them anywhere on the page.
   - Every agent it starts shows up as a card under the message that started it: the prompt the Helper wrote, how far it is, its result.
   - Copy: the button on each message, Ctrl+C on a selection, or the right-click menu (copy, copy message, quote, copy picture; paste
     in the text field).
   - The conversation lives on the server (all devices see it, a reload loses nothing); live events come over the websocket ({t:'helper'}).
   - First item in the menu and the view Chorus opens with. Workspace and the old Chat stay for working on your own. */
'use strict';
(function () {
Object.assign(ICONS, {
  helper: '<circle cx="12" cy="12" r="3.2"/><path d="M12 8.8V5.6M9.3 13.7l-3 1.8M14.7 13.7l3 1.8"/><circle cx="12" cy="3.9" r="1.7"/><circle cx="4.8" cy="16.4" r="1.7"/><circle cx="19.2" cy="16.4" r="1.7"/>',
  eye: '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z"/><circle cx="12" cy="12" r="2.8"/>',
  history: '<path d="M3.5 12a8.5 8.5 0 1 0 2.6-6.1L3.5 8.5"/><path d="M3.5 3.5v5h5M12 7.5V12l3 2"/>',
  gauge: '<path d="M4.5 17a8.5 8.5 0 1 1 15 0"/><path d="m12 13 4-4"/><circle cx="12" cy="13" r="1.2"/>',
  down: '<path d="m7 10 5 5 5-5"/>',
  quote: '<path d="M7 7h4v4c0 3-1.5 5-4 6M15 7h4v4c0 3-1.5 5-4 6"/>',
});
for (const [k, v] of Object.entries({ folder: '<path d="M3.5 7.5a2 2 0 0 1 2-2h4l2 2h7a2 2 0 0 1 2 2v7.5a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z"/>', clip: '<path d="M21 11.5 12.6 20a5.5 5.5 0 0 1-7.8-7.8l8.5-8.5a3.7 3.7 0 0 1 5.2 5.2l-8.5 8.5a1.8 1.8 0 0 1-2.6-2.6l7.8-7.8"/>', doc: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8l-5-5Z"/><path d="M14 3v5h5"/>' })) if (!ICONS[k]) ICONS[k] = v;
const LS = { get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } }, set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} } };
const HP = { list: [], chat: null, models: [], efforts: [], settings: {}, defaultCwd: '', loaded: false, unread: false, raf: new Map(),
  mode: LS.get('hpMode', 'work') === 'chat' ? 'chat' : 'work', sel: { chat: {}, work: {}, ...LS.get('hpSel', {}) }, files: [] };
const STATE = { working: 'working', quiet: 'waiting', done: 'done', closed: 'closed', exited: 'ended', pending: 'waiting for Start' };
const EFFORT_NAME = { '': 'Default', minimal: 'Minimal', low: 'Low', medium: 'Medium', high: 'High', xhigh: 'Extra high', max: 'Max' };
const SHORT = { 'claude-sub': 'Claude', 'chatgpt-sub': 'ChatGPT' };
const CLI_TOOL = { 'claude-sub': 'claude', 'chatgpt-sub': 'codex' };
const isImg = t => /^image\//.test(t || '');
const kb = n => n < 1 << 20 ? Math.max(1, Math.round(n / 1024)) + ' KB' : (n / (1 << 20)).toFixed(1) + ' MB';

/* ── menu entry: first, it is the main chat ── */
const navBtn = h('button', { 'data-view': 'helper' }, h('i', { 'data-icon': 'helper' }), h('span', {}, 'Helper'), h('b', { class: 'count hp-count', hidden: true }));
const bnBtn = h('button', { 'data-view': 'helper' }, h('i', { 'data-icon': 'helper' }), h('span', {}, 'Helper'));
$('#nav [data-view="terminals"]').before(navBtn);
$('#bottomnav [data-view="terminals"]').before(bnBtn);
for (const b of [navBtn, bnBtn]) b.addEventListener('click', () => go('helper'));
if (!location.hash) history.replaceState(null, '', '#helper'); // Chorus opens with the Helper

/* ── the view ── */
const view = h('section', { class: 'view', id: 'view-helper' });
view.innerHTML = `
  <header class="topbar hp-top">
    <div class="title">
      <div class="seg hp-mode" id="hpMode" role="tablist" aria-label="Mode">
        <button type="button" role="tab" data-mode="chat" title="A normal chat: ask, write, think things through">Chat</button>
        <button type="button" role="tab" data-mode="work" title="Agents do the work: the Helper writes their prompts, starts them and reports back">Work</button>
      </div>
      <span class="muted hp-sub" id="hpSub"></span>
    </div>
    <div class="actions">
      <button class="btn ghost sm" id="hpHistory" type="button" title="Earlier conversations"><i>${svg('history')}</i><span>History</span></button>
      <button class="btn ghost sm" id="hpNew" type="button"><i>${svg('plus')}</i><span>New</span></button>
    </div>
  </header>
  <div class="chat-scroll" id="hpScroll"><div class="chat-inner" id="hpLog"></div></div>
  <form class="composer" id="hpComposer">
    <div class="composer-box">
      <div class="cf-strip" id="hpFiles" hidden></div>
      <textarea id="hpPrompt" rows="1"></textarea>
      <div class="composer-row hp-row">
        <button type="button" class="icon-btn cf-clip" id="hpClip" title="Add pictures or files (or paste with Ctrl+V, or drop them here)" aria-label="Add pictures or files">${svg('clip')}</button>
        <button type="button" class="hp-pill" id="hpModelBtn" title="Model"></button>
        <button type="button" class="hp-pill" id="hpEffortBtn" title="Effort: how long it thinks"></button>
        <button type="button" class="hp-pill" id="hpAccBtn" title="Account"></button>
        <button type="button" class="hp-pill" id="hpFolder" title="Folder the agents work in"></button>
        <span class="muted sm hp-meta" id="hpMeta"></span>
        <button class="btn ghost sm" id="hpStop" type="button" hidden>Stop</button><button class="btn primary sm" id="hpSend" type="submit">Send</button>
      </div>
    </div>
    <input type="file" id="hpFileIn" multiple hidden>
  </form>`;
$('#view-terminals').parentNode.append(view);
paintIcons(document);
const V = id => document.getElementById(id);
const log = V('hpLog'), scroller = V('hpScroll'), prompt = V('hpPrompt');

/* ── Markdown: paragraphs, headings, lists, tables, links, code; everything escaped first ── */
function inline(s) {
  return s.replace(/`([^`\n]+)`/g, '<code>$1</code>').replace(/\*\*([^*\n]+)\*\*/g, '<b>$1</b>').replace(/(^|[\s(])\*([^*\n]+)\*(?=[\s).,;:!?]|$)/g, '$1<i>$2</i>')
    .replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>')
    .replace(/(^|[\s(])(https?:\/\/[^\s<)]+[^\s<).,;:!?])/g, '$1<a href="$2" target="_blank" rel="noopener">$2</a>');
}
function blocks(text) {
  let html = '', list = null, para = [], table = null;
  const flushP = () => { if (para.length) { html += '<p>' + para.map(l => inline(esc(l))).join('<br>') + '</p>'; para = []; } };
  const flushL = () => { if (list) { html += '<' + list.t + '>' + list.items.map(x => '<li>' + inline(esc(x)) + '</li>').join('') + '</' + list.t + '>'; list = null; } };
  const flushT = () => { if (table) { html += '<div class="hp-table"><table>' + table.map((r, i) => '<tr>' + r.map(c => (i ? '<td>' : '<th>') + inline(esc(c)) + (i ? '</td>' : '</th>')).join('') + '</tr>').join('') + '</table></div>'; table = null; } };
  for (const l of String(text).split('\n')) {
    let m;
    if (/^\s*\|.*\|\s*$/.test(l)) { flushP(); flushL(); if (/^\s*\|?[\s:|-]+\|?\s*$/.test(l) && l.includes('-')) continue; (table = table || []).push(l.trim().replace(/^\||\|$/g, '').split('|').map(c => c.trim())); continue; }
    flushT();
    if (!l.trim()) { flushP(); flushL(); continue; }
    if ((m = l.match(/^\s{0,3}#{1,4}\s+(.*)$/))) { flushP(); flushL(); html += '<h4>' + inline(esc(m[1])) + '</h4>'; continue; }
    if ((m = l.match(/^\s*>\s?(.*)$/))) { flushP(); flushL(); html += '<blockquote>' + inline(esc(m[1])) + '</blockquote>'; continue; }
    if ((m = l.match(/^\s*[-*•]\s+(.*)$/))) { flushP(); if (!list || list.t !== 'ul') { flushL(); list = { t: 'ul', items: [] }; } list.items.push(m[1]); continue; }
    if ((m = l.match(/^\s*\d+[.)]\s+(.*)$/))) { flushP(); if (!list || list.t !== 'ol') { flushL(); list = { t: 'ol', items: [] }; } list.items.push(m[1]); continue; }
    if (list && /^\s{2,}\S/.test(l)) { list.items[list.items.length - 1] += ' ' + l.trim(); continue; }
    flushL(); para.push(l);
  }
  flushP(); flushL(); flushT();
  return html;
}
function mdx(src) {
  return String(src || '').split('```').map((part, i) => {
    if (!(i % 2)) return blocks(part);
    const nl = part.indexOf('\n'), lang = nl > -1 ? part.slice(0, nl).trim() : '', code = nl > -1 ? part.slice(nl + 1) : part;
    return '<div class="code"><div class="code-head"><span>' + esc(lang || 'code') + '</span><button type="button" data-a="copy-code">Copy</button></div><pre><code>' + esc(code.replace(/\n$/, '')) + '</code></pre></div>';
  }).join('');
}
// the options at the end of an answer (a ```choices block); hidden while it is still being written
function split(text) {
  const t = String(text || ''), m = t.match(/```choices[^\n]*\n([\s\S]*?)(```|$)/);
  if (!m) return { body: t, choices: [] };
  const choices = m[2] ? m[1].split('\n').map(s => s.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, '').trim()).filter(Boolean).slice(0, 6) : [];
  return { body: t.replace(m[0], '').trim(), choices };
}

/* ── models, effort, accounts: only what is connected ── */
const provs = () => (S.providers || []).filter(p => p.configured);
const prov = id => (S.providers || []).find(p => p.id === id);
const modelName = id => { const m = HP.models.find(x => x[0] === id) || (HP.agentModels || []).find(x => x[0] === id); return m ? m[1] : window.BFSub ? BFSub.label(id) : id || ''; };
const provShort = id => SHORT[id] || (prov(id) || {}).name || id;
function modelsOf(p) {
  if (p.id === 'claude-sub') return HP.models.map(([v, l]) => [v, l]);
  return [...new Set([p.model, ...(p.models || [])].filter(Boolean))].map(m => [m, m]);
}
const logoOf = id => /claude|anthropic/.test(id || '') ? '/logos/claude.svg' : /chatgpt|openai/.test(id || '') ? '/logos/codex.svg' : '';
// what this message goes to: { provider, model, effort } in Chat, { model, effort } in Work
function current() {
  if (HP.mode === 'work') {
    const s = HP.sel.work; return { model: HP.models.some(m => m[0] === s.model) ? s.model : (HP.chat && HP.chat.model) || HP.settings.model || 'claude-sonnet-5-5', effort: s.effort || '' };
  }
  const s = HP.sel.chat, live = provs();
  let p = live.find(x => x.id === s.provider) || live.find(x => x.id === 'claude-sub') || live[0];
  if (!p) return { provider: '', model: '', effort: '' };
  const ms = modelsOf(p), model = p.id === s.provider && s.model ? s.model : (ms.find(m => m[0] === 'claude-sonnet-5-5') || ms[0] || [''])[0];
  return { provider: p.id, model, effort: CLI_TOOL[p.id] ? s.effort || '' : '' };
}
function pick(patch) { HP.sel[HP.mode] = { ...HP.sel[HP.mode], ...patch }; LS.set('hpSel', HP.sel); pills(); }
const accTool = () => HP.mode === 'work' ? 'claude' : CLI_TOOL[current().provider] || '';
const accName = x => x && x.user ? x.user.name || x.user.email || x.label || 'Default' : x && x.label || 'Default';
function pills() {
  const cur = current(), mb = V('hpModelBtn');
  const logo = logoOf(HP.mode === 'work' ? 'claude' : cur.provider), p = prov(cur.provider);
  mb.replaceChildren(logo ? h('img', { src: logo, alt: '' }) : h('span', { class: 'hp-dot', style: 'background:' + ((p && p.color) || 'var(--muted)') }),
    h('span', {}, HP.mode === 'work' ? modelName(cur.model) : cur.provider ? provShort(cur.provider) + ' · ' + modelName(cur.model) : 'Connect a model'), h('i', { class: 'hp-chev', html: svg('down') }));
  mb.title = HP.mode === 'work' ? 'The model the Helper thinks with (Claude Code on your Claude plan). The agents: name a model in your message ("Opus 5.5, high effort"), or pick it on their card before they start.' : 'Model: every connected provider';
  const eb = V('hpEffortBtn'), showEffort = HP.mode === 'work' || !!CLI_TOOL[cur.provider];
  eb.hidden = !showEffort;
  if (showEffort) eb.replaceChildren(h('i', { html: svg('gauge') }), h('span', {}, cur.effort ? EFFORT_NAME[cur.effort] || cur.effort : HP.mode === 'chat' ? 'Low' : 'Auto'), h('i', { class: 'hp-chev', html: svg('down') }));
  const ab = V('hpAccBtn'), tool = accTool(), acc = tool && S.accounts && S.accounts[tool];
  ab.hidden = !acc;
  if (acc) { const a = acc.list.find(x => x.id === acc.active) || acc.list[0]; ab.replaceChildren(h('i', { html: svg('user') }), h('span', {}, accName(a)), h('i', { class: 'hp-chev', html: svg('down') })); ab.title = acc.name + ' account' + (a && a.user && a.user.email ? ': ' + a.user.email : '') + (acc.list.length > 1 ? ' · click to switch' : ''); }
  const fb = V('hpFolder'); fb.hidden = HP.mode !== 'work';
  const cwd = (HP.chat && HP.chat.cwd) || LS.get('hpCwd', '') || HP.defaultCwd;
  fb.replaceChildren(h('i', { html: svg('folder') }), h('span', {}, String(cwd || '').replace(/[\\/]+$/, '').split(/[\\/]/).pop() || cwd || 'Folder'));
  fb.title = 'Agents work in: ' + cwd + '\nClick to change';
}

/* ── a menu that opens above the button ── */
let menuOff = null;
function menu(anchor, sections, { filter } = {}) {
  if (menuOff) menuOff();
  const box = h('div', { class: 'popover hp-menu', role: 'menu' });
  const items = [];
  const draw = q => {
    box.replaceChildren(); items.length = 0;
    if (filter) box.append(inp);
    for (const s of sections) {
      const its = s.items.filter(it => !q || (it.label + ' ' + (it.hint || '') + ' ' + (s.title || '')).toLowerCase().includes(q));
      if (!its.length && q) continue;
      if (s.title) box.append(h('div', { class: 'hp-menu-title' }, s.title));
      for (const it of its) {
        const b = h('button', { type: 'button', role: 'menuitem', class: (it.on ? 'on ' : '') + (it.dim ? 'dim' : ''), onclick: () => { off(); it.fn(); } },
          it.logo ? h('img', { src: it.logo, alt: '' }) : it.dot ? h('span', { class: 'hp-dot', style: 'background:' + it.dot }) : h('span', { class: 'hp-dot none' }),
          h('span', { class: 'hp-mi' }, it.label), it.hint ? h('small', {}, it.hint) : null, it.on ? h('i', { class: 'hp-check' }, '✓') : null);
        items.push(b); box.append(b);
      }
      if (!its.length && s.empty) box.append(h('div', { class: 'hp-menu-empty' }, s.empty));
    }
  };
  const inp = filter ? h('input', { class: 'hp-menu-q', placeholder: 'Filter models…', spellcheck: 'false', oninput: () => draw(inp.value.trim().toLowerCase()) }) : null;
  draw('');
  document.body.append(box);
  const r = anchor.getBoundingClientRect(), w = box.offsetWidth, hgt = box.offsetHeight;
  box.style.left = Math.max(8, Math.min(r.left, innerWidth - w - 8)) + 'px';
  box.style.top = (r.top - hgt - 8 > 8 ? r.top - hgt - 8 : Math.min(r.bottom + 8, innerHeight - hgt - 8)) + 'px';
  if (inp) setTimeout(() => inp.focus(), 0); else (items.find(b => b.classList.contains('on')) || items[0] || box).focus?.();
  const away = e => {
    if (e.type === 'keydown') {
      if (e.key === 'Escape') { e.preventDefault(); off(); anchor.focus(); return; }
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); const i = items.indexOf(document.activeElement), n = e.key === 'ArrowDown' ? (i + 1) % items.length : (i - 1 + items.length) % items.length; if (items[n]) items[n].focus(); }
      if (e.key === 'Enter' && document.activeElement === inp && items[0]) { e.preventDefault(); items[0].click(); }
      return;
    }
    if (e.target instanceof Node && box.contains(e.target)) return;
    off();
  };
  const evs = ['mousedown', 'touchstart', 'keydown', 'resize'];
  const off = () => { menuOff = null; box.remove(); for (const t of evs) window.removeEventListener(t, away, true); };
  menuOff = off;
  setTimeout(() => { if (menuOff === off) for (const t of evs) window.addEventListener(t, away, true); }, 0);
}
V('hpModelBtn').onclick = () => {
  const cur = current(), sections = [];
  if (HP.mode === 'work') {
    const ok = provs().some(p => p.id === 'claude-sub');
    sections.push({ title: 'Work runs on Claude Code, your Claude plan', items: HP.models.map(([v, l]) => ({ label: l, logo: '/logos/claude.svg', on: v === cur.model, dim: !ok, hint: v === 'claude-opus-5-5' ? 'best for big jobs' : v === 'claude-haiku-5-5' ? 'fastest' : '', fn: () => pick({ model: v }) })) });
    if (!ok) sections.push({ items: [{ label: 'Sign in to Claude…', hint: 'Providers', fn: () => go('providers') }] });
    sections.push({ items: [{ label: 'Agents’ default model and how many…', hint: 'Sub-agents', fn: () => { go('terminals'); setTimeout(() => $('#newTermBtn') && $('#newTermBtn').click(), 50); } }] });
    return menu(V('hpModelBtn'), sections);
  }
  let n = 0;
  for (const p of provs()) {
    const ms = modelsOf(p); n += ms.length;
    sections.push({ title: p.name, items: ms.map(([v, l]) => ({ label: l, logo: logoOf(p.id), dot: p.color, on: p.id === cur.provider && v === cur.model, hint: p.id === 'claude-sub' || p.id === 'chatgpt-sub' ? 'your plan' : '', fn: () => pick({ provider: p.id, model: v }) })) });
  }
  if (!sections.length) sections.push({ items: [], empty: 'Nothing connected yet.' });
  sections.push({ items: [{ label: 'Connect more…', hint: 'Providers', fn: () => go('providers') }] });
  menu(V('hpModelBtn'), sections, { filter: n > 14 });
};
V('hpEffortBtn').onclick = () => {
  const cur = current(), codex = HP.mode === 'chat' && cur.provider === 'chatgpt-sub';
  const levels = codex ? ['', 'minimal', 'low', 'medium', 'high', 'xhigh'] : ['', 'low', 'medium', 'high', 'xhigh', 'max'];
  const hint = { '': HP.mode === 'work' ? 'what Claude Code picks' : 'lowest, fastest', low: 'quick answers', medium: '', high: 'thinks longer', xhigh: '', max: 'slowest, most careful', minimal: '' };
  menu(V('hpEffortBtn'), [{ title: 'Effort' + (codex ? ' (if this model offers it)' : ''), items: levels.map(e => ({ label: e ? EFFORT_NAME[e] : HP.mode === 'work' ? 'Auto' : 'Default (low)', hint: hint[e] || '', on: e === (cur.effort || ''), fn: () => pick({ effort: e }) })) }]);
};
V('hpAccBtn').onclick = () => {
  const tool = accTool(), acc = tool && S.accounts && S.accounts[tool]; if (!acc) return;
  menu(V('hpAccBtn'), [{ title: acc.name + ' accounts', items: acc.list.map(x => ({ label: accName(x), hint: x.user ? x.user.planName || x.user.email || '' : x.signedIn ? '' : 'not signed in', dot: x.id === acc.active ? acc.color : 'transparent', on: x.id === acc.active, fn: () => x.id !== acc.active && switchAcc(tool, x) })) },
    { items: [{ label: 'Add or manage accounts…', hint: 'Accounts', fn: () => go('accounts') }] }]);
};
async function switchAcc(tool, x) {
  try { const r = await api('/api/accounts/' + tool + '/' + x.id + '/activate', { method: 'POST', body: { restart: false } }); S.accounts = r.accounts; pills(); toast((tool === 'claude' ? 'Claude' : 'ChatGPT') + ' account: ' + accName(x) + '. Running terminals keep theirs.', 'ok'); }
  catch (e) { toast(e.message, 'bad'); }
}
V('hpFolder').onclick = async () => {
  const c = HP.chat, start = (c && c.cwd) || LS.get('hpCwd', '') || HP.defaultCwd;
  const d = window.BFCode && BFCode.pickFolder ? await BFCode.pickFolder(start, 'Folder the Helper’s agents work in') : await editName(V('hpFolder'), { value: start, max: 400, label: 'Folder' });
  if (!d) return;
  if (c) { try { HP.chat = { ...c, ...(await api('/api/helper/chats/' + c.id, { method: 'PUT', body: { cwd: d } })) }; } catch (e) { return toast(e.message, 'bad'); } }
  LS.set('hpCwd', d); pills();
};

/* ── Chat / Work ── */
function setMode(m, save = true) {
  HP.mode = m === 'chat' ? 'chat' : 'work'; LS.set('hpMode', HP.mode);
  for (const b of V('hpMode').querySelectorAll('button')) { const on = b.dataset.mode === HP.mode; b.classList.toggle('active', on); b.setAttribute('aria-selected', on ? 'true' : 'false'); }
  view.classList.toggle('hp-chatmode', HP.mode === 'chat');
  prompt.placeholder = HP.mode === 'chat' ? 'Ask anything…  (Enter to send, Shift+Enter for a new line)' : 'What should get done?  (Enter to send, Shift+Enter for a new line)';
  if (save && HP.chat) api('/api/helper/chats/' + HP.chat.id, { method: 'PUT', body: { mode: HP.mode } }).catch(() => {});
  pills(); busyUi();
  if (!HP.chat || !msgs().length) render();
}
for (const b of V('hpMode').querySelectorAll('button')) b.onclick = () => { setMode(b.dataset.mode); prompt.focus(); };

/* ── messages ── */
const msgs = () => (HP.chat ? HP.chat.messages : []);
function stepsEl(steps, open) {
  const list = h('ol', { class: 'hp-steps-list' }, steps.map(s => h('li', { class: s.name === 'error' ? 'bad' : '' }, s.label)));
  return h('details', { class: 'hp-steps', ...(open ? { open: true } : {}) }, h('summary', {}, steps.length + (steps.length === 1 ? ' step' : ' steps')), list);
}
function msgEl(m) {
  if (m.role === 'event') return h('div', { class: 'hp-event' + (m.queued ? ' queued' : ''), 'data-id': m.id }, h('span', { class: 'hp-edot' }), m.label || 'Update from the agents');
  const user = m.role === 'user', chatM = !user && m.mode === 'chat', busy = !user && HP.chat && HP.chat.busy && m === msgs()[msgs().length - 1];
  const logo = chatM ? logoOf(m.provider) : '', p = chatM && prov(m.provider);
  const av = user ? h('div', { class: 'avatar' }, 'Y') : chatM ? (logo ? h('div', { class: 'avatar tool' }, h('img', { src: logo, alt: '' })) : h('div', { class: 'avatar', style: p ? 'background:' + p.color : '' }, initials(provShort(m.provider)))) : h('div', { class: 'avatar hp-av', html: svg('helper') });
  const info = user ? (m.queued ? 'queued' : '') : [modelName(m.model), m.effort ? EFFORT_NAME[m.effort] || m.effort : '', m.ms ? (m.ms / 1000).toFixed(1) + 's' : ''].filter(Boolean).join(' · ');
  const mixed = new Set(msgs().filter(x => x.role !== 'event').map(x => x.mode === 'chat' ? 'chat' : 'work')).size > 1; // say which mode only when both are in it
  const copy = h('button', { type: 'button', class: 'hp-act', title: 'Copy this message', 'aria-label': 'Copy this message', html: svg('copy'), onclick: () => copyText(plain(m), 'Message copied') });
  const name = h('div', { class: 'msg-name' }, user ? 'You' : chatM ? provShort(m.provider) : 'Chorus Helper', mixed ? h('span', { class: 'hp-mtag ' + (m.mode === 'chat' ? 'chat' : 'work') }, m.mode === 'chat' ? 'Chat' : 'Work') : null, info ? h('span', {}, info) : null, copy);
  const { body, choices } = user ? { body: m.text, choices: [] } : split(m.text);
  const files = m.files && m.files.length && window.ChatFiles ? ChatFiles.view(m.files) : null;
  const text = h('div', { class: 'msg-text' + (busy && !m.text ? ' typing' : ''), html: (user ? blocks(body) : mdx(body)) + (m.error ? '<p class="err">' + esc(m.error) + '</p>' : '') });
  const steps = !user && m.steps && m.steps.length ? stepsEl(m.steps, busy) : null;
  return h('div', { class: 'msg ' + (user ? 'user' : 'assistant') + ' hp-msg' + (m.queued ? ' queued' : ''), 'data-id': m.id }, av, h('div', { class: 'msg-body' }, name, steps, files, text, runsEl(m), choicesEl(m, choices)));
}
const plain = m => (m.role === 'assistant' ? split(m.text).body : m.text || '').trim();
function choicesEl(m, choices) {
  if (!choices.length) return null;
  const i = msgs().indexOf(m), after = msgs().slice(i + 1).find(x => x.role === 'user'), picked = after && after.text.trim();
  return h('div', { class: 'hp-choices' + (after ? ' answered' : '') }, choices.map(c => h('button', { type: 'button', class: 'hp-choice' + (picked === c ? ' picked' : ''), onclick: () => sendText(c) }, c)),
    h('button', { type: 'button', class: 'hp-choice other', onclick: () => prompt.focus() }, 'Something else…'));
}
function render() {
  log.replaceChildren();
  if (!HP.chat || !msgs().length) return empty();
  const owned = new Set(msgs().flatMap(m => m.runs || []));
  const orphans = Object.keys(HP.chat.runs || {}).filter(r => !owned.has(r)); // runs no message claimed: under the last answer
  const last = [...msgs()].reverse().find(m => m.role === 'assistant');
  if (last && orphans.length) last._extra = orphans; else if (last) delete last._extra;
  for (const m of msgs()) log.append(msgEl(m));
  scroller.scrollTop = scroller.scrollHeight;
}
function empty() {
  const work = HP.mode === 'work';
  const sug = work
    ? [['Build', 'Build a small landing page for … in a new folder: two versions I can choose from'], ['Web agents', 'Launch web agents: compare the three best … and tell me which one to take'],
      ['Fix', 'Find out why … does not work in this project and fix it'], ['E-mail', 'Go through my newest e-mails and draft answers to the important ones']]
    : [['Explain', 'Explain … in simple words'], ['Write', 'Write a short, friendly message to … about …'], ['Picture', 'What is in this picture? (paste it with Ctrl+V)'], ['Plan', 'Help me plan … step by step']];
  log.append(h('div', { class: 'chat-empty hp-empty' }, h('span', { class: 'hp-mark', html: svg(work ? 'helper' : 'chat') }), h('h3', {}, work ? 'What should get done?' : 'What can I do for you?'),
    h('p', { class: 'muted' }, work ? 'Say it in your own words. The Helper writes proper prompts for agents, starts them in a workspace of their own, and comes back with the results and a few options to pick from.'
      : 'A normal chat with any model you have connected. Add pictures or files with Ctrl+V or by dropping them here. Switch to Work when agents should do it.'),
    h('div', { class: 'suggest' }, sug.map(([k, s]) => h('button', { type: 'button', onclick: () => { prompt.value = s; grow(); prompt.focus(); const i = s.indexOf('…'); if (i >= 0) prompt.setSelectionRange(i, i + 1); } }, h('i', {}, k), s))),
    h('p', { class: 'muted sm hp-alone' }, 'Working on something yourself? ', h('button', { type: 'button', class: 'linkish', onclick: () => go('terminals') }, 'Workspace'), ' is still there.')));
}
function repaint(id) { // one message again (a step, the end of a turn, new agent states)
  const m = msgs().find(x => x.id === id), old = log.querySelector('[data-id="' + id + '"]');
  if (!m) { if (old) old.remove(); return; }
  if (old) old.replaceWith(msgEl(m)); else log.append(msgEl(m));
}
function stick(fn) { const near = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 160; fn(); if (near) scroller.scrollTop = scroller.scrollHeight; }

/* ── the agents: a card per group started together ── */
function runsEl(m) {
  const ids = [...(m.runs || []), ...(m._extra || [])].filter(id => HP.chat.runs && HP.chat.runs[id]);
  if (!ids.length) return null;
  return h('div', { class: 'hp-runs' }, ids.map(id => runEl(HP.chat.runs[id])));
}
function runEl(r) {
  if (r.pending) return pendingEl(r);
  const n = r.agents.length, counts = {};
  for (const a of r.agents) counts[a.state] = (counts[a.state] || 0) + 1;
  const open = r.agents.filter(a => a.state !== 'closed' && a.state !== 'exited').length;
  const sum = ['working', 'quiet', 'done', 'closed', 'exited'].filter(s => counts[s]).map(s => counts[s] + ' ' + STATE[s]).join(' · ');
  const head = h('div', { class: 'hp-run-head' },
    h('div', { class: 'hp-run-title' }, h('b', {}, n + (n === 1 ? ' agent' : ' agents')), h('span', { class: 'muted' }, (r.tabName ? ' in “' + r.tabName + '”' : '') + (r.model ? ' · ' + modelName(r.model) : '') + (r.effort ? ' · ' + (EFFORT_NAME[r.effort] || r.effort) + ' effort' : ''))),
    h('span', { class: 'hp-run-sum' }, sum),
    h('button', { type: 'button', class: 'btn ghost sm', title: 'Watch them work in the workspace', onclick: () => watch(r) }, h('i', { html: svg('eye') }), h('span', {}, 'Watch')),
    open ? h('button', { type: 'button', class: 'btn ghost sm', title: 'Close their terminals (results are kept)', onclick: () => closeRun(r) }, 'Close') : null);
  return h('div', { class: 'hp-run', 'data-run': r.id }, head, h('div', { class: 'hp-agents' }, r.agents.map(a => agentEl(r, a))),
    r.context ? h('details', { class: 'hp-ctx' }, h('summary', {}, 'Shared context the Helper wrote for them'), h('div', { class: 'hp-task' }, r.context)) : null);
}
// agents the Helper set up while no model was named: the user picks model and effort here (menus that open upwards), then presses Start
const AG_EFFORTS = ['', 'low', 'medium', 'high', 'xhigh', 'max'];
function pendingEl(r) {
  const picks = HP.pick = HP.pick || {}, p = picks[r.id] || (picks[r.id] = { model: r.model || HP.agentModel || 'claude-sonnet-5-5', effort: r.effort || '' });
  const n = r.agents.length, list = HP.agentModels && HP.agentModels.length ? HP.agentModels : HP.models;
  const mb = h('button', { type: 'button', class: 'hp-pill hp-ag-model', title: 'The model these agents run on' }, h('img', { src: '/logos/claude.svg', alt: '' }), h('span', {}, modelName(p.model)), h('i', { class: 'hp-chev', html: svg('down') }));
  mb.onclick = () => menu(mb, [{ title: 'The agents run on', items: list.map(([v, l]) => ({ label: l, logo: '/logos/claude.svg', on: v === p.model,
    hint: v === (HP.agentModel || 'claude-sonnet-5-5') ? 'default' : v === 'claude-opus-5-5' ? 'best for big jobs' : v === 'claude-haiku-5-5' ? 'fastest' : '', fn: () => { p.model = v; stick(render); } })) }]);
  const eb = h('button', { type: 'button', class: 'hp-pill hp-ag-effort', title: 'Effort: how long the agents think' }, h('i', { html: svg('gauge') }), h('span', {}, p.effort ? EFFORT_NAME[p.effort] + ' effort' : 'Auto effort'), h('i', { class: 'hp-chev', html: svg('down') }));
  const hint = { '': 'model’s default', low: 'quick', high: 'thinks longer', max: 'most careful' };
  eb.onclick = () => menu(eb, [{ title: 'Effort', items: AG_EFFORTS.map(e => ({ label: e ? EFFORT_NAME[e] : 'Auto', hint: hint[e] || '', on: e === p.effort, fn: () => { p.effort = e; stick(render); } })) }]);
  const go = h('button', { type: 'button', class: 'btn primary sm hp-go', onclick: () => startRun(r, go) }, 'Start');
  const head = h('div', { class: 'hp-run-head' }, h('div', { class: 'hp-run-title' }, h('b', {}, n + (n === 1 ? ' agent' : ' agents')), h('span', { class: 'muted' }, ' · ready: pick the model, then Start')));
  const bar = h('div', { class: 'hp-launch' }, mb, eb, h('span', { class: 'hp-gap' }), h('button', { type: 'button', class: 'btn ghost sm', title: 'Do not start these agents', onclick: () => closeRun(r) }, 'Discard'), go);
  return h('div', { class: 'hp-run pending', 'data-run': r.id }, head, bar, h('div', { class: 'hp-agents' }, r.agents.map(a => agentEl(r, a))),
    r.context ? h('details', { class: 'hp-ctx' }, h('summary', {}, 'Shared context the Helper wrote for them'), h('div', { class: 'hp-task' }, r.context)) : null);
}
async function startRun(r, btn) {
  const p = (HP.pick || {})[r.id] || {};
  btn.disabled = true; btn.textContent = 'Starting…';
  try {
    const j = await api('/api/helper/chats/' + HP.chat.id + '/start-agents', { method: 'POST', body: { run: r.id, model: p.model || '', effort: p.effort || '' } });
    delete HP.pick[r.id];
    if (j.run && HP.chat.runs) { HP.chat.runs[r.id] = j.run; stick(render); busyUi(); }
  } catch (e) { toast(e.message, 'bad'); btn.disabled = false; btn.textContent = 'Start'; }
}
function agentEl(r, a) {
  const waiting = a.state === 'quiet' && Date.now() - (a.quietSince || Date.now()) > 15000;
  const st = waiting ? 'needs' : a.state, label = waiting ? 'waiting · may need you' : STATE[a.state] || a.state;
  return h('div', { class: 'hp-agent st-' + st },
    h('div', { class: 'hp-ag-head' }, h('i', { class: 'hp-st' }), h('b', {}, a.name), h('span', { class: 'hp-stl' }, label),
      a.id && a.state !== 'closed' ? h('button', { type: 'button', class: 'icon-btn', title: 'Open its terminal', 'aria-label': 'Open ' + a.name + '’s terminal', html: svg('term'), onclick: () => watch(r, a.id) }) : null),
    h('details', { class: 'hp-prompt' }, h('summary', {}, 'Prompt the Helper wrote'), h('div', { class: 'hp-task' }, a.task || '')),
    a.result ? h('div', { class: 'hp-result msg-text', html: mdx(a.result) }) : null);
}
function watch(r, termId) {
  go('terminals');
  if (window.BFv2 && BFv2.switchTab && r.tab) BFv2.switchTab(r.tab);
  if (termId && S.panes.has(termId)) setActive(termId);
}
async function closeRun(r) {
  try { const j = await api('/api/helper/chats/' + HP.chat.id + '/close-agents', { method: 'POST', body: { run: r.id } }); toast(r.pending ? 'Discarded: these agents will not start' : j.closed ? 'Closed ' + j.closed + (j.closed === 1 ? ' terminal' : ' terminals') : 'Nothing left to close', 'ok'); }
  catch (e) { toast(e.message, 'bad'); }
}

/* ── history ── */
V('hpHistory').onclick = () => {
  const items = HP.list.slice(0, 40).map(c => ({ label: c.title || 'New conversation', hint: ago(c.updated) + (c.busy ? ' · thinking' : c.working ? ' · ' + c.working + ' working' : ''), on: c.id === (HP.chat && HP.chat.id), fn: () => open(c.id) }));
  const sections = [{ title: 'Conversations', items, empty: 'No earlier conversations' }];
  if (HP.chat) sections.push({ items: [{ label: 'Delete this conversation', fn: () => remove(HP.chat.id) }] });
  const r = V('hpHistory').getBoundingClientRect();
  menu(V('hpHistory'), sections, { filter: items.length > 12 });
  const box = $('.hp-menu'); if (box) { box.style.top = (r.bottom + 6) + 'px'; box.style.left = Math.max(8, r.right - box.offsetWidth) + 'px'; } // the header: below the button
};
V('hpNew').onclick = () => { HP.chat = null; LS.set('hpChat', ''); render(); head(); prompt.focus(); };
async function remove(id) {
  try { await api('/api/helper/chats/' + id, { method: 'DELETE' }); } catch (e) { return toast(e.message, 'bad'); }
  if (HP.chat && HP.chat.id === id) { HP.chat = null; LS.set('hpChat', ''); render(); head(); }
  toast('Conversation deleted', 'ok');
}
async function open(id) {
  try { HP.chat = await api('/api/helper/chats/' + id); } catch { HP.chat = null; }
  LS.set('hpChat', HP.chat ? HP.chat.id : '');
  if (HP.chat && HP.chat.mode) setMode(HP.chat.mode, false);
  render(); head();
}
function head() { V('hpSub').textContent = HP.chat && HP.chat.title ? HP.chat.title : ''; pills(); busyUi(); }
async function load() {
  try { const j = await api('/api/helper'); HP.list = j.chats; HP.models = j.models; HP.agentModels = j.agentModels || j.models; HP.agentModel = j.agentModel || ''; HP.efforts = j.efforts || []; HP.settings = j.settings; HP.defaultCwd = j.defaultCwd; HP.old = !j.efforts; } // old: a server from before Chat mode
  catch (e) { // the page is newer than the server that is running
    if (/not found/i.test(e.message)) log.replaceChildren(h('div', { class: 'chat-empty hp-empty' }, h('span', { class: 'hp-mark', html: svg('helper') }), h('h3', {}, 'Restart Chorus to turn on the Helper'), h('p', { class: 'muted' }, 'The Helper is installed, but the Chorus server still runs the version from before. Close Chorus (also from the tray) and open it again.')));
    return;
  }
  HP.loaded = true; nav();
  if (!(S.providers || []).length && typeof loadProviders === 'function') await loadProviders();
  const want = LS.get('hpChat', '');
  if (want && HP.list.some(c => c.id === want)) await open(want); else { render(); head(); }
}

/* ── files: the clip, Ctrl+V, dropping them on the page ── */
const MAXF = 10, BIG = 12 << 20;
const strip = V('hpFiles');
function addFiles(files) {
  for (const file of files) {
    if (HP.files.length >= MAXF) { toast('Up to ' + MAXF + ' files per message', 'bad'); break; }
    if (file.size > BIG) { toast((file.name || 'The file') + ' is larger than 12 MB', 'bad'); continue; }
    const f = { name: file.name || (isImg(file.type) ? 'picture.' + (file.type.split('/')[1] || 'png') : 'file'), type: file.type, size: file.size, url: isImg(file.type) ? URL.createObjectURL(file) : '', state: 'up' };
    HP.files.push(f); drawFiles(); upload(f, file);
  }
  prompt.focus();
}
async function upload(f, file) {
  try {
    const data = await new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1] || ''); r.onerror = () => rej(r.error); r.readAsDataURL(file); });
    const j = await api('/api/agent-browser/file', { method: 'POST', body: { name: f.name, type: f.type, data } });
    Object.assign(f, { id: j.id, name: j.name, type: j.type || f.type, state: 'ok' });
  } catch (e) { f.state = 'bad'; toast(f.name + ': ' + e.message, 'bad'); }
  drawFiles();
}
function dropFile(f) { HP.files = HP.files.filter(x => x !== f); if (f.url) URL.revokeObjectURL(f.url); drawFiles(); }
function drawFiles() {
  strip.replaceChildren(); strip.hidden = !HP.files.length;
  for (const f of HP.files) strip.append(h('div', { class: 'cf-item ' + f.state + (f.url ? ' pic' : ''), title: f.name + ' · ' + kb(f.size) },
    f.url ? h('img', { src: f.url, alt: '' }) : h('span', { class: 'cf-doc' }, h('i', { class: 'ico s', html: svg('doc') }), h('span', {}, f.name)),
    h('button', { type: 'button', class: 'cf-x', title: 'Remove', 'aria-label': 'Remove ' + f.name, html: svg('x'), onclick: () => dropFile(f) })));
}
V('hpClip').onclick = () => V('hpFileIn').click();
V('hpFileIn').onchange = () => { addFiles([...V('hpFileIn').files]); V('hpFileIn').value = ''; };
const editable = el => el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));
document.addEventListener('paste', e => { // Ctrl+V: pictures and files anywhere on the page, text into the field when nothing else takes it
  if (S.view !== 'helper' || (editable(e.target) && e.target !== prompt)) return;
  const files = [...((e.clipboardData && e.clipboardData.files) || [])];
  if (files.length) { e.preventDefault(); return addFiles(files); }
  if (e.target !== prompt) { const t = e.clipboardData && e.clipboardData.getData('text/plain'); if (t) { e.preventDefault(); insert(t); } }
});
function insert(t) { prompt.focus(); prompt.setRangeText(t, prompt.selectionStart, prompt.selectionEnd, 'end'); grow(); }
let depth = 0;
const hasFiles = e => [...(e.dataTransfer && e.dataTransfer.types || [])].includes('Files');
view.addEventListener('dragenter', e => { if (hasFiles(e)) { depth++; view.classList.add('cf-drop'); } });
view.addEventListener('dragleave', () => { if (depth && !--depth) view.classList.remove('cf-drop'); });
view.addEventListener('dragover', e => { if (hasFiles(e) || (e.dataTransfer && [...e.dataTransfer.types].includes('text/plain'))) e.preventDefault(); });
view.addEventListener('drop', e => {
  depth = 0; view.classList.remove('cf-drop');
  const files = [...(e.dataTransfer.files || [])];
  if (files.length) { e.preventDefault(); return addFiles(files); }
  const t = e.dataTransfer.getData('text/plain'); if (t && e.target !== prompt) { e.preventDefault(); insert(t); }
});

/* ── copy: buttons, the right-click menu, pictures ── */
function copyText(t, msg = 'Copied') {
  if (navigator.clipboard) navigator.clipboard.writeText(t).then(() => toast(msg, 'ok'), () => toast('Copy not available', 'bad'));
  else toast('Copy needs the desktop app, HTTPS or localhost', 'bad');
}
async function copyImage(src) {
  try {
    const blob = await (await fetch(src, { credentials: 'same-origin' })).blob();
    let png = blob;
    if (blob.type !== 'image/png') { const bmp = await createImageBitmap(blob), c = document.createElement('canvas'); c.width = bmp.width; c.height = bmp.height; c.getContext('2d').drawImage(bmp, 0, 0); png = await new Promise(r => c.toBlob(r, 'image/png')); }
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]); toast('Picture copied', 'ok');
  } catch (e) { toast('Could not copy the picture: ' + e.message, 'bad'); }
}
log.addEventListener('click', e => {
  const b = e.target.closest('[data-a="copy-code"]'); if (!b) return;
  copyText(b.closest('.code').querySelector('code').textContent, 'Code copied');
});
log.addEventListener('contextmenu', e => {
  const sel = String(getSelection() || '').trim(), el = e.target.closest('[data-id]'), m = el && msgs().find(x => x.id === el.dataset.id);
  const img = e.target.closest('img'), link = e.target.closest('a[href]');
  const items = [];
  if (sel) items.push({ label: 'Copy', fn: () => copyText(sel) });
  if (img && !img.closest('.avatar')) items.push({ label: 'Copy picture', fn: () => copyImage(img.src) }, { label: 'Open picture', fn: () => window.open(img.src, '_blank') });
  if (link && !img) items.push({ label: 'Copy link', fn: () => copyText(link.href, 'Link copied') });
  if (m && m.role !== 'event') items.push({ label: 'Copy whole message', fn: () => copyText(plain(m), 'Message copied') }, { label: 'Quote in reply', fn: () => { insert((sel || plain(m)).split('\n').map(l => '> ' + l).join('\n') + '\n\n'); } });
  if (!items.length) return;
  ctxMenu(e, items);
});
prompt.addEventListener('contextmenu', e => {
  const s = prompt.value.slice(prompt.selectionStart, prompt.selectionEnd);
  ctxMenu(e, [s ? { label: 'Cut', fn: () => { copyText(s, 'Cut'); prompt.setRangeText('', prompt.selectionStart, prompt.selectionEnd, 'end'); grow(); } } : null, s ? { label: 'Copy', fn: () => copyText(s) } : null,
    { label: 'Paste', fn: () => pasteFromClipboard() }, { label: 'Add pictures or files…', fn: () => V('hpFileIn').click() }]);
});
async function pasteFromClipboard() {
  try {
    if (navigator.clipboard.read) {
      const files = [];
      for (const it of await navigator.clipboard.read()) { const t = it.types.find(x => x.startsWith('image/')); if (t) { const b = await it.getType(t); files.push(new File([b], 'pasted.' + (t.split('/')[1] || 'png'), { type: t })); } }
      if (files.length) return addFiles(files);
    }
    const t = await navigator.clipboard.readText(); if (t) insert(t);
  } catch { toast('Paste with Ctrl+V', 'bad'); }
}

/* ── sending ── */
function grow() { prompt.style.height = 'auto'; prompt.style.height = Math.min(prompt.scrollHeight, 220) + 'px'; }
prompt.addEventListener('input', grow);
prompt.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && !isMobile()) { e.preventDefault(); V('hpComposer').requestSubmit(); } });
V('hpComposer').addEventListener('submit', e => { e.preventDefault(); sendText(prompt.value.trim(), true); });
let sending = false;
async function sendText(text, withFiles) {
  const files = withFiles ? HP.files : [];
  if (files.some(f => f.state === 'up')) return toast('One moment, the files are still being saved', 'bad');
  const ready = files.filter(f => f.state === 'ok').map(({ id, name, type, size }) => ({ id, name, type, size }));
  if (sending || (!text && !ready.length)) return;
  if (HP.old && (HP.mode === 'chat' || ready.length)) return toast('Restart Chorus once (also from the tray) for Chat mode and attachments', 'bad');
  const cur = current();
  if (HP.mode === 'chat' && !cur.provider) { toast('Connect a model first', 'bad'); return go('providers'); }
  sending = true;
  try {
    if (!HP.chat) {
      HP.chat = await api('/api/helper/chats', { method: 'POST', body: { cwd: LS.get('hpCwd', '') || undefined, model: HP.mode === 'work' ? cur.model : undefined, mode: HP.mode } });
      LS.set('hpChat', HP.chat.id); log.replaceChildren(); head();
    }
    if (withFiles) { prompt.value = ''; grow(); for (const f of HP.files) if (f.url) URL.revokeObjectURL(f.url); HP.files = []; drawFiles(); }
    const m = await api('/api/helper/chats/' + HP.chat.id + '/send', { method: 'POST', body: { text, files: ready, mode: HP.mode, ...cur } });
    add(m);
  } catch (e) { toast(e.message, 'bad'); if (withFiles && !prompt.value) { prompt.value = text; grow(); } }
  finally { sending = false; }
}
V('hpStop').onclick = () => HP.chat && api('/api/helper/chats/' + HP.chat.id + '/stop', { method: 'POST' }).catch(e => toast(e.message, 'bad'));
function busyUi() {
  const c = HP.chat, busy = !!(c && c.busy), working = c ? Object.values(c.runs || {}).reduce((n, r) => n + r.agents.filter(a => a.state === 'working' || a.state === 'quiet').length, 0) : 0;
  V('hpStop').hidden = !busy;
  const a = working ? working + ' agent' + (working === 1 ? '' : 's') + ' working' : '';
  const waits = !!c && Object.values(c.runs || {}).some(r => r.pending);
  V('hpMeta').textContent = busy ? (HP.mode === 'work' || working ? 'On it…' : 'Writing…') + (a ? ' · ' + a : '') : a ? a + ' · you can keep talking' : waits ? 'Agents are waiting for you to press Start' : '';
}
function nav() {
  const working = HP.list.reduce((n, c) => n + (c.working || 0), 0), busy = HP.list.some(c => c.busy);
  const b = navBtn.querySelector('.hp-count'); b.hidden = !working; b.textContent = working;
  navBtn.classList.toggle('hp-busy', busy); for (const x of [navBtn, bnBtn]) x.classList.toggle('hp-unread', HP.unread && S.view !== 'helper');
}

/* ── live events ── */
function add(m) {
  if (!HP.chat) return;
  const i = msgs().findIndex(x => x.id === m.id);
  if (i >= 0) { msgs()[i] = { ...msgs()[i], ...m }; return stick(() => repaint(m.id)); }
  if (!msgs().length) log.replaceChildren();
  const open = m.role === 'user' ? msgs().filter(x => x.role === 'assistant' && /```choices/.test(x.text || '') && !log.querySelector('[data-id="' + x.id + '"] .hp-choices.answered')) : []; // their options now count as answered
  msgs().push(m); stick(() => { log.append(msgEl(m)); for (const x of open) repaint(x.id); });
}
function onHelper(m) {
  if (m.list) { HP.list = m.list; return nav(); }
  const c = HP.chat;
  if (m.type === 'end' && (S.view !== 'helper' || !c || c.id !== m.chat)) { HP.unread = true; nav(); if (S.view !== 'helper') toast('The Helper answered' + (m.msg && m.msg.text ? ': ' + m.msg.text.replace(/```choices[\s\S]*/, '').replace(/[#*`>|_-]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 90) : ''), 'ok'); }
  if (!c || c.id !== m.chat) return;
  const msg = m.id && msgs().find(x => x.id === m.id);
  switch (m.type) {
    case 'msg': add(m.msg); break;
    case 'delta': if (msg) { msg.text += m.d; if (!HP.raf.has(msg.id)) HP.raf.set(msg.id, requestAnimationFrame(() => { HP.raf.delete(msg.id); stick(() => repaint(msg.id)); })); } break;
    case 'step': if (msg) { (msg.steps = msg.steps || []).push(m.step); stick(() => repaint(msg.id)); } break;
    case 'end': { const i = msgs().findIndex(x => x.id === m.msg.id); if (i >= 0) msgs()[i] = m.msg; else msgs().push(m.msg); c.busy = false; render(); break; }
    case 'drop': c.messages = msgs().filter(x => x.id !== m.id); repaint(m.id); break;
    case 'busy': c.busy = m.busy; busyUi(); { const last = msgs()[msgs().length - 1]; if (last) repaint(last.id); } break;
    case 'unqueue': if (msg) { delete msg.queued; repaint(msg.id); } break;
    case 'stopped': for (const x of msgs()) if (x.queued) delete x.queued; render(); break;
    case 'runs': c.runs = m.runs; if (msg && m.msgRuns) msg.runs = m.msgRuns; stick(render); busyUi(); break;
    case 'meta': Object.assign(c, { cwd: m.cwd, model: m.model, title: m.title, ...(m.mode ? { mode: m.mode } : {}) }); if (m.mode && m.mode !== HP.mode) setMode(m.mode, false); head(); break;
  }
}
// "waiting · may need you" appears after a while without any event: look again now and then
setInterval(() => { if (S.view === 'helper' && HP.chat && Object.values(HP.chat.runs || {}).some(r => r.agents.some(a => a.state === 'quiet'))) stick(render); }, 5000);

const _onMsg = onMsg;
onMsg = function (m) {
  _onMsg(m);
  if (m.t === 'helper') onHelper(m);
  if (m.t === 'accounts' || m.t === 'hello') pills();
  if (m.t === 'hello' && HP.loaded) { // reconnected: catch up on whatever happened meanwhile
    api('/api/helper').then(j => { HP.list = j.chats; nav(); }).catch(() => {});
    if (HP.chat) open(HP.chat.id);
  }
};
const _go = go;
go = function (v) {
  const r = _go.apply(this, arguments);
  if (v === 'helper') { HP.unread = false; nav(); if (!HP.loaded) load(); else { if (typeof loadProviders === 'function') loadProviders().then(pills); head(); } setTimeout(() => !isMobile() && prompt.focus(), 30); }
  else nav();
  return r;
};
setMode(HP.mode, false);
window.BFHelper = { HP, open, load, sendText, setMode, addFiles, current };
})();
