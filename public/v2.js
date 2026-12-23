/* Chorus v2: workspace tabs, accounts, API Studio, usage, voice, synced chats, PWA. */
'use strict';
(function () {
const ICO = {
  mic: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>',
  move: '<path d="M4 7h13l-3-3M20 17H7l3 3"/>',
  history: '<path d="M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5M12 7v5l3 2"/>',
  down: '<path d="m6 9 6 6 6-6"/>',
  download: '<path d="M12 3v12m-5-5 5 5 5-5M4 21h16"/>',
  eye: '<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  install: '<rect x="3" y="4" width="18" height="13" rx="2"/><path d="M8 21h8M12 8v5m-2-2 2 2 2-2"/>',
};
const ico = n => '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' + ICO[n] + '</svg>';
const E = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const frag = html => { const t = document.createElement('template'); t.innerHTML = html.trim(); return t.content; };
const fmtN = n => n >= 1e6 ? (n / 1e6).toFixed(n >= 1e7 ? 0 : 1) + 'M' : n >= 1e3 ? (n / 1e3).toFixed(n >= 1e4 ? 0 : 1) + 'k' : String(Math.round(n || 0));
const fmt$ = c => c == null ? '—' : c === 0 ? '$0' : c < 0.01 ? '<$0.01' : '$' + c.toFixed(c < 10 ? 2 : 0);
const rid = () => Math.random().toString(36).slice(2, 12);
const NEW_VIEWS = ['accounts', 'studio', 'usage'];

S.tabs = [{ id: 'main', name: 'Workspace 1', layout: 'auto' }];
S.tab = localStorage.bfTab || 'main';
S.accounts = {};
const curTab = () => S.tabs.find(t => t.id === S.tab) || S.tabs[0];
const paneTab = p => p.meta.tab && S.tabs.some(t => t.id === p.meta.tab) ? p.meta.tab : S.tabs[0].id;
const visibleIds = () => S.order.filter(id => { const p = S.panes.get(id); return p && paneTab(p) === S.tab; });

/* ── DOM additions ── */
function inject() {
  $('#nav').append(frag(`<button class="install-btn" id="installBtn" hidden><i class="ico">${ico('install')}</i><span>Install app</span></button>`));

  // workspace
  $('#layoutSeg [data-layout="2"]').after(frag('<button data-layout="3" title="1 large + 2 stacked">3</button>'));
  $('#newTermBtn').before(frag(`<button class="btn sm acc-pill" id="accPill" title="Switch account (Ctrl+Shift+A)"><span class="dot"></span><span id="accPillText">Accounts</span><i class="ico s">${ico('down')}</i></button>`));
  $('#tabstrip').before(frag('<div class="wstabs" id="wsTabs" role="tablist"></div>'));
  $('#cmdline button[type=submit]').before(frag(`<button type="button" class="icon-btn mic" id="cmdMic" title="Voice input" aria-label="Voice input">${ico('mic')}</button>`));
  // chat
  $('#sendBtn').before(frag(`<button type="button" class="icon-btn mic" id="micBtn" title="Dictate (Ctrl+M)" aria-label="Dictate">${ico('mic')}</button>`));
  $('#newChat').before(frag(`<button class="btn ghost sm" id="histBtn" type="button"><i class="ico s">${ico('history')}</i><span class="hide-m">History</span></button>`));
  // launcher
  $('#launchCount').closest('.field').after(frag(`
    <label class="field acc-field"><span>Claude account</span><select id="launchAcc-claude"></select></label>
    <label class="field acc-field"><span>Codex account</span><select id="launchAcc-codex"></select></label>`));
  // settings
  $('#signinPanel').before(frag(`
    <div class="panel" id="v2Settings">
      <h3>Sessions</h3>
      <label class="toggle"><input type="checkbox" id="setRestore"><span class="track"></span><span><b>Keep sessions open</b><br><span class="muted sm">Terminals keep running when you close the window. After a restart of Chorus or the PC they come back with their scrollback; Claude Code resumes with --continue, Codex with resume --last.</span></span></label>
      <div class="row end"><button class="btn primary sm" id="saveV2">Save</button></div>
    </div>
    <div class="panel" id="voicePanel">
      <h3>Chorus Voice</h3>
      <p class="muted sm vx-lead" id="voiceHelp">Speak instead of typing. Your speech is turned into text on this computer: no API key, no account, nothing is sent to the internet. English, German and 23 more European languages are recognised by themselves.</p>
      <div class="v7-vstat" id="voiceStat"><i></i><span id="voiceStatT">Checking…</span><button type="button" class="btn sm" id="voiceGet" hidden>Download now</button></div>
      <label class="field"><span>Microphone</span><select id="micPick"><option value="">Automatic</option></select>
        <span class="muted sm" id="micNow">Automatic takes the system's microphone. If that one is silent (a virtual device, a muted headset), Chorus switches to the microphone that hears you and remembers it.</span></label>
      <div class="field"><span>Try it</span>
        <div class="vx-test"><button type="button" class="btn sm" id="voiceTry"><span class="a">Test microphone</span><span class="b">Stop</span></button><div class="vx-meter" title="How loud the microphone hears you"><i></i></div></div>
        <textarea id="voiceTryText" rows="2" readonly placeholder="Press “Test microphone” and say a sentence. What Chorus understood appears here."></textarea></div>
      <div id="voiceMore"></div>
      <label class="toggle"><input type="checkbox" id="micClean"><span class="track"></span><span><b>Filter background noise</b><br><span class="muted sm">Takes fans, the keyboard and the sound of your speakers out of the recording. Switch it off if quiet words get lost.</span></span></label>
      <label class="toggle"><input type="checkbox" id="micLevel"><span class="track"></span><span><b>Even out the volume</b><br><span class="muted sm">Makes a quiet voice louder by itself, so you do not have to sit close to the microphone.</span></span></label>
      <p class="muted sm vx-foot">Everything here is saved right away. The microphone and its two switches are remembered on this device.</p>
    </div>`));

  // views
  $('#view-settings').after(frag(`
  <section class="view" id="view-accounts">
    <header class="topbar"><div class="title"><h2>Accounts</h2><span class="muted">Several Claude / ChatGPT logins, switch in one click</span></div></header>
    <div class="scroll"><div class="wrap" id="accBody"></div></div>
  </section>
  <section class="view" id="view-studio">
    <header class="topbar"><div class="title"><h2>API Studio</h2><span class="muted">Paste any API key. The code around it is written for you.</span></div></header>
    <div class="scroll"><div class="wrap studio">
      <div class="panel">
        <label class="field"><span>API key</span>
          <div class="keyrow"><input id="stKey" type="password" placeholder="sk-…, sk-ant-…, AIza…, gsk_…, xai-…" autocomplete="off" spellcheck="false"><button class="icon-btn" id="stEye" type="button" title="Show key">${ico('eye')}</button></div></label>
        <div class="detect" id="stDetect"></div>
        <div class="grid3">
          <label class="field"><span>Provider</span><select id="stProvider"></select></label>
          <label class="field"><span>Model</span><input id="stModel" list="stModels" spellcheck="false"><datalist id="stModels"></datalist></label>
          <label class="field"><span>Environment variable</span><input id="stEnv" spellcheck="false"></label>
        </div>
        <label class="field"><span>Endpoint (base URL)</span><input id="stBase" spellcheck="false"></label>
        <label class="field"><span>Prompt in the example</span><input id="stPrompt" value="Explain what an API key is in one sentence."></label>
        <label class="toggle compact"><input type="checkbox" id="stInline"><span class="track"></span><span>Write the key directly into the code (otherwise it is read from the environment / .env)</span></label>
        <div class="row wrapgap">
          <button class="btn sm" id="stTest">Test key</button>
          <button class="btn sm" id="stSave">Save as provider</button>
          <button class="btn primary sm" id="stRun">Run in terminal</button>
          <button class="btn ghost sm" id="stAsk">Ask AI to extend…</button>
          <span class="muted sm" id="stStatus"></span>
        </div>
      </div>
      <div class="panel codepanel">
        <div class="seg" id="stLang">${[['node', 'Node.js'], ['python', 'Python'], ['curl', 'cURL'], ['powershell', 'PowerShell'], ['csharp', 'C#']].map(([v, n], i) => `<button data-lang="${v}" class="${i ? '' : 'active'}">${n}</button>`).join('')}</div>
        <div class="filetabs" id="stFiles"></div>
        <pre class="code" id="stCode"></pre>
        <div class="row"><span class="muted sm mono" id="stRunHint"></span><span class="spacer"></span><button class="btn sm" id="stCopy">Copy</button><button class="btn sm" id="stDl"><i class="ico s">${ico('download')}</i>Download</button></div>
      </div>
    </div></div>
  </section>
  <section class="view" id="view-usage">
    <header class="topbar"><div class="title"><h2>Usage</h2><span class="muted" id="usageSub">Tokens, cost and terminal time</span></div>
      <div class="actions"><div class="seg" id="usageRange"><button data-d="7">7 days</button><button data-d="30" class="active">30 days</button><button data-d="90">90 days</button></div>
      <button class="btn sm hide-m" id="usagePop">Open in window</button><button class="btn ghost sm" id="usageReset">Reset</button></div></header>
    <div class="scroll"><div class="wrap" id="usageBody"></div></div>
  </section>`));
  document.body.append(frag(`<div class="popover" id="popover" hidden></div>`));
}

/* ── workspace tabs ── */
function renderWsTabs() {
  const bar = $('#wsTabs'); if (!bar) return;
  bar.innerHTML = '';
  for (const t of S.tabs) {
    const n = [...S.panes.values()].filter(p => paneTab(p) === t.id).length;
    const live = [...S.panes.values()].filter(p => paneTab(p) === t.id && p.meta.status === 'running').length;
    const sub = t.parent && S.tabs.some(x => x.id === t.parent); // an agent's helpers (lib/subagents.js), under its workspace
    if (S.freshTabs && t.id === S.tab) S.freshTabs.delete(t.id);
    const b = h('button', { class: 'wstab' + (sub ? ' sub' : '') + (S.freshTabs && S.freshTabs.has(t.id) ? ' fresh' : '') + (t.id === S.tab ? ' active' : ''), role: 'tab', 'data-tab': t.id, title: sub ? 'Sub-agents of “' + S.tabs.find(x => x.id === t.parent).name + '”' : 'Double-click or right-click to rename' });
    b.innerHTML = (sub ? '<span class="wssub" aria-hidden="true">↳</span>' : '') + `<span class="wsname">${E(t.name)}</span><span class="wscount${live ? ' live' : ''}">${n}</span>` + (S.tabs.length > 1 ? '<span class="wsx" title="Close tab">✕</span>' : '');
    const close = () => {
      if (n && S.settings && S.settings.confirmClose && !confirm('Close “' + t.name + '” and its ' + n + ' terminal(s)?')) return;
      send({ t: 'tab-close', tab: t.id });
    };
    b.onclick = e => { if (e.target.classList.contains('wsx')) return close(); switchTab(t.id); };
    onDouble(b, 'tab:' + t.id, e => { if (!e.target.classList.contains('wsx')) renameTab(t.id); });
    b.oncontextmenu = e => ctxMenu(e, [{ label: 'Rename', fn: () => renameTab(t.id) }, ...(S.tabs.length > 1 ? [{ sep: true }, { label: 'Close tab', danger: true, fn: close }] : [])]);
    b.ondragover = e => { e.preventDefault(); b.classList.add('drop'); };
    b.ondragleave = () => b.classList.remove('drop');
    b.ondrop = e => { e.preventDefault(); b.classList.remove('drop'); const id = e.dataTransfer.getData('text/bf-term'); if (id) send({ t: 'move', id, tab: t.id }); };
    bar.append(b);
  }
  const add = h('button', { class: 'wstab add', title: 'New tab (Ctrl+Shift+T)' }, '+');
  add.onclick = newTab;
  bar.append(add);
}
function newTab() { S.pendingTab = rid(); send({ t: 'tab-new', req: S.pendingTab }); }
// the bar is rebuilt on every click, so the name is looked up by id at the moment the editor opens
async function renameTab(id) {
  const t = S.tabs.find(x => x.id === id); if (!t) return;
  const name = await editName($('#wsTabs [data-tab="' + id + '"] .wsname'), { value: t.name, max: 40, label: 'Workspace name' });
  if (name) send({ t: 'tab-rename', tab: id, name });
}
function switchTab(id) {
  if (!S.tabs.some(t => t.id === id)) return;
  S.tab = id; localStorage.bfTab = id;
  if (S.maxed) { const mp = S.panes.get(S.maxed); if (mp) { mp.el.classList.remove('max'); mp.maxBtn.innerHTML = svg('max'); } S.maxed = null; }
  const vis = visibleIds();
  if (vis.length && !vis.includes(S.active)) setActive(vis[0]);
  renderWsTabs(); renderLayout(); renderTabs();
}

updateCounts = function () {
  const n = visibleIds().length;
  $('#termCount').textContent = S.panes.size;
  $('#emptyTerms').hidden = n > 0;
  $('#grid').hidden = n === 0;
  $('#keybar').classList.toggle('off', n === 0);
};
renderLayout = function () {
  const g = $('#grid'); const tab = curTab(); const layout = tab.layout || 'auto';
  const vis = visibleIds(); const n = vis.length;
  for (const [id, p] of S.panes) { p.el.classList.toggle('off-tab', !vis.includes(id)); p.el.classList.remove('lead'); p.el.style.gridRow = ''; }
  let c;
  if (layout === 'auto') c = n <= 1 ? 1 : n <= 4 ? 2 : 3;
  else if (layout === '3') c = n <= 1 ? 1 : 'lead';
  else c = { 1: 1, 2: 2, 4: 2, 6: 3 }[layout] || 2;
  g.className = 'grid c' + c + (S.maxed ? ' has-max' : '');
  if (c === 'lead' && !S.maxed && !isMobile()) {
    const R = Math.max(1, n - 1);
    g.style.gridTemplateRows = 'repeat(' + R + ', minmax(0,1fr))';
    const lead = S.panes.get(vis[0]); lead.el.classList.add('lead'); lead.el.style.gridRow = '1 / span ' + R;
    // DOM order: make sure the lead pane is first among the visible panes
  } else {
    const rows = layout === '1' ? n : Math.ceil(n / (typeof c === 'number' ? c : 2));
    g.style.gridTemplateRows = S.maxed || isMobile() ? '1fr' : 'repeat(' + Math.max(1, rows) + ', minmax(' + (layout === '1' ? '320px' : '0') + ',1fr))';
  }
  g.style.overflowY = layout === '1' && n > 1 && !S.maxed ? 'auto' : '';
  $$('#layoutSeg button').forEach(b => b.classList.toggle('active', b.dataset.layout === layout));
  updateCounts();
  requestAnimationFrame(fitAll);
};
renderTabs = function () {
  const strip = $('#tabstrip'); if (!strip) return; strip.innerHTML = '';
  for (const id of visibleIds()) {
    const p = S.panes.get(id);
    const pr = presetOf(p.meta.preset);
    const b = h('button', { class: 'tab' + (id === S.active ? ' active' : ''), draggable: 'true' }, toolBadge(pr), p.meta.name, p.meta.status === 'exited' ? ' · exited' : '');
    b.onclick = () => setActive(id);
    onDouble(b, 'term:' + id, () => p.rename());
    b.oncontextmenu = e => { setActive(id); p.menu(e); };
    b.ondragstart = e => e.dataTransfer.setData('text/bf-term', id);
    strip.append(b);
  }
  if (S.tabs) renderWsTabs();
};
const _addPane = addPane;
addPane = function (meta, focus) {
  const had = S.panes.has(meta.id);
  _addPane(meta, focus && (meta.tab || S.tabs[0].id) === S.tab);
  const p = S.panes.get(meta.id); if (!p || had) return;
  const head = p.el.querySelector('.pane-head');
  head.setAttribute('draggable', 'true');
  head.addEventListener('dragstart', e => e.dataTransfer.setData('text/bf-term', meta.id));
  const mv = h('button', { class: 'icon-btn hide-m', title: 'Move to tab', 'aria-label': 'Move to tab', html: ico('move') });
  mv.onclick = e => { e.stopPropagation(); openMenu(mv, S.tabs.filter(t => t.id !== paneTab(p)).map(t => ({ label: t.name, fn: () => send({ t: 'move', id: meta.id, tab: t.id }) })).concat([{ label: '+ New tab', fn: () => { S.moveAfterTab = meta.id; newTab(); } }])); };
  head.querySelector('.icon-btn').before(mv);
  if (meta.accounts && (meta.preset === 'claude' || meta.preset === 'codex')) {
    const lab = meta.accounts[meta.preset];
    if (lab && lab !== 'Default') p.subEl.textContent = lab + ' · ' + (meta.cwd || '');
  }
};

function bindLayout() { $$('#layoutSeg button').forEach(b => b.onclick = () => {
  const L = b.dataset.layout; curTab().layout = L;
  send({ t: 'tab-layout', tab: S.tab, layout: L });
  S.maxed = null; for (const p of S.panes.values()) p.el.classList.remove('max');
  renderLayout();
}); }

/* ── messages ── */
const _onMsg = onMsg;
onMsg = function (m) {
  switch (m.t) {
    case 'hello':
      S.tabs = m.tabs && m.tabs.length ? m.tabs : S.tabs;
      if (!S.tabs.some(t => t.id === S.tab)) S.tab = S.tabs[0].id;
      if (m.accounts) { S.accounts = m.accounts; renderAccPill(); }
      _onMsg(m);
      { const vis = visibleIds(); if (vis.length && !vis.includes(S.active)) setActive(vis[0]); }
      renderWsTabs(); renderLayout(); return;
    case 'tabs':
      S.tabs = m.tabs;
      if (m.created && m.req && m.req === S.pendingTab) {
        S.pendingTab = null;
        if (S.moveAfterTab) { send({ t: 'move', id: S.moveAfterTab, tab: m.created }); S.moveAfterTab = null; }
        S.tab = m.created; localStorage.bfTab = S.tab;
      }
      if (!S.tabs.some(t => t.id === S.tab)) S.tab = S.tabs[0].id;
      switchTab(S.tab); return;
    case 'subagents': { // an agent started helpers: say where they are, one click away
      toast(m.lead + ' started ' + m.count + (m.count === 1 ? ' sub-agent' : ' sub-agents') + ' in “' + m.tabName + '”', 'ok');
      (S.freshTabs = S.freshTabs || new Set()).add(m.tab); renderWsTabs(); // marked until you look at it
      return;
    }
    case 'moved': { const p = S.panes.get(m.id); if (p) p.meta.tab = m.tab; if (m.tab === S.tab || S.active === m.id) { if (S.active === m.id && m.tab !== S.tab) switchTab(m.tab); } renderWsTabs(); renderLayout(); renderTabs(); return; }
    case 'replaced': {
      const idx = S.order.indexOf(m.old); const old = S.panes.get(m.old);
      const next = old ? old.el.nextSibling : null; const wasActive = S.active === m.old;
      removePane(m.old); addPane(m.meta, wasActive);
      const np = S.panes.get(m.meta.id);
      if (np && next && next.parentNode === $('#grid')) $('#grid').insertBefore(np.el, next);
      if (idx >= 0) { S.order = S.order.filter(x => x !== m.meta.id); S.order.splice(idx, 0, m.meta.id); }
      if (wasActive) setActive(m.meta.id);
      renderLayout(); renderTabs(); return;
    }
    case 'created': {
      const mine = m.req && S.pending.has(m.req);
      _onMsg(m);
      if (mine && m.meta.tab && m.meta.tab !== S.tab) switchTab(m.meta.tab);
      if (mine) setActive(m.meta.id);
      renderLayout(); renderTabs(); return;
    }
    case 'accounts':
      S.accounts = m.accounts; renderAccPill();
      if (m.switched) toast(S.accounts[m.switched.tool].name + ' → ' + m.switched.label + (m.switched.restarted ? ' · ' + m.switched.restarted + ' terminal(s) restarted' : ''), 'ok');
      if (S.view === 'accounts') renderAccounts();
      return;
    case 'presets': S.presets = m.presets; renderPresets(); return;
    case 'providers': if (S.view === 'providers') loadProviders(); return;
    case 'chat-sync': if (m.id === C.id && !C.ctrl && m.updated > (C.updated || 0)) openChat(m.id, true); return;
    case 'voice': voiceState(m); return;
  }
  _onMsg(m);
  if (m.t === 'exit' || m.t === 'closed' || m.t === 'renamed') { renderWsTabs(); if (m.t === 'closed') renderLayout(); }
};

/* ── launching (tab, accounts, {ask:} values) ── */
function launcherAccounts() {
  const out = {};
  for (const t of ['claude', 'codex']) { const s = $('#launchAcc-' + t); if (s && s.value) out[t] = s.value; }
  return out;
}
launch = function (preset, opts = {}) {
  const p = presetOf(preset);
  let cmd = opts.cmd;
  if (p.ask && !(cmd && cmd.trim() && !/\{ask:/.test(cmd))) {
    let cancelled = false;
    cmd = String(p.cmd).replace(/\{ask:([^}|]+)(?:\|([^}]*))?\}/g, (_, label, def) => { if (cancelled) return ''; const v = prompt(label, def || ''); if (v == null) cancelled = true; return v || ''; });
    if (cancelled) return;
  }
  const count = Math.max(1, Math.min(8, opts.count | 0 || 1));
  const accounts = opts.accounts || launcherAccounts();
  for (let i = 0; i < count; i++) {
    const req = Math.random().toString(36).slice(2);
    S.pending.add(req);
    const name = opts.name || (count > 1 ? p.name + ' ' + (i + 1) : undefined);
    send({ t: 'create', req, preset, cmd, cwd: opts.cwd || undefined, name, injectKeys: opts.injectKeys, cols: 100, rows: 30, tab: opts.tab || S.tab, accounts, env: opts.env, model: opts.model || undefined });
  }
  for (const t of ['claude', 'codex']) { const s = $('#launchAcc-' + t); if (s && S.accounts[t]) s.value = S.accounts[t].active; }
  go('terminals');
};

/* ── account switcher ── */
// who is signed in, as the login itself says (name or e-mail); the label only for an account nobody has signed in to yet
const accName = x => x && x.user ? x.user.name || x.user.email || x.label || 'Default' : x && x.label || 'Default';
// a login in a terminal changes who is signed in: look again every half minute, and redraw only when it did change
setInterval(async () => {
  if (document.hidden || !S.accounts || !S.accounts.claude) return;
  try { const r = await api('/api/accounts'), k = o => JSON.stringify(o, (n, v) => n === 'dir' ? undefined : v); if (k(r.accounts) !== k(S.accounts)) { S.accounts = r.accounts; renderAccPill(); if (S.view === 'accounts') renderAccounts(); } } catch {}
}, 30000);
function renderAccPill() {
  const a = S.accounts; if (!a || !a.claude) return;
  const cl = a.claude.list.find(x => x.id === a.claude.active) || {};
  const multi = a.claude.list.length > 1 || (a.codex && a.codex.list.length > 1);
  $('#accPillText').textContent = accName(cl);
  $('#accPill').title = (cl.user ? 'Claude: ' + [cl.user.email, cl.user.planName].filter(Boolean).join(' · ') + '\n' : '') + 'Switch account (Ctrl+Shift+A)';
  $('#accPill').classList.toggle('multi', multi);
  for (const t of ['claude', 'codex']) {
    const s = $('#launchAcc-' + t); if (!s || !a[t]) continue;
    s.innerHTML = a[t].list.map(x => `<option value="${E(x.id)}">${E(x.label)}${x.user && x.user.email ? ' · ' + E(x.user.email) : ''}${x.id === a[t].active ? ' (active)' : ''}</option>`).join('');
    s.value = a[t].active;
    s.closest('.field').hidden = a[t].list.length < 2;
  }
}
function openMenu(anchor, items, title) {
  const pop = $('#popover');
  pop.innerHTML = (title ? `<div class="pop-title">${E(title)}</div>` : '') + items.map((it, i) => it.sep ? `<div class="pop-sep">${E(it.sep)}</div>` : `<button data-i="${i}" class="${it.active ? 'on' : ''}">${it.dot ? `<span class="dot" style="background:${it.dot}"></span>` : ''}<span>${E(it.label)}</span>${it.hint ? `<small>${E(it.hint)}</small>` : ''}</button>`).join('');
  const r = anchor.getBoundingClientRect();
  pop.hidden = false;
  const w = pop.offsetWidth;
  pop.style.left = Math.max(8, Math.min(innerWidth - w - 8, r.right - w)) + 'px';
  pop.style.top = (r.bottom + 6) + 'px';
  pop.querySelectorAll('button[data-i]').forEach(b => b.onclick = () => { pop.hidden = true; items[b.dataset.i].fn(); });
  setTimeout(() => document.addEventListener('mousedown', function off(e) { if (!pop.contains(e.target)) { pop.hidden = true; document.removeEventListener('mousedown', off); } }), 0);
}
async function switchAccount(tool, id) {
  const running = [...S.panes.values()].filter(p => p.meta.preset === tool && p.meta.status === 'running').length;
  const restart = running ? confirm(running + ' ' + S.accounts[tool].name + ' terminal(s) are running. Restart them with the new account?\n\nOK = restart now (the conversation resumes), Cancel = only new terminals') : false;
  try { await api('/api/accounts/' + tool + '/' + id + '/activate', { method: 'POST', body: { restart } }); }
  catch (e) { toast(e.message, 'bad'); }
}
function accMenu() {
  const items = [];
  for (const t of ['claude', 'codex']) {
    const a = S.accounts[t]; if (!a) continue;
    items.push({ sep: a.name });
    for (const x of a.list) items.push({ label: accName(x), hint: x.user ? x.user.planName || '' : x.signedIn ? '' : 'not signed in', dot: x.id === a.active ? a.color : 'transparent', active: x.id === a.active, fn: () => x.id !== a.active && switchAccount(t, x.id) });
  }
  items.push({ sep: '' }, { label: 'Manage accounts…', fn: () => go('accounts') });
  openMenu($('#accPill'), items);
}
function cycleClaude() {
  const a = S.accounts.claude; if (!a || a.list.length < 2) return toast('Add a second Claude account under Accounts first');
  const i = a.list.findIndex(x => x.id === a.active);
  switchAccount('claude', a.list[(i + 1) % a.list.length].id);
}

/* ── accounts view ── */
async function renderAccounts() {
  try { const r = await api('/api/accounts'); S.accounts = r.accounts; renderAccPill(); } catch (e) { return toast(e.message, 'bad'); }
  const body = $('#accBody'); body.innerHTML = '';
  body.append(frag(`<div class="note"><b>How it works:</b> each account gets its own private login folder. Add an account, press <b>Sign in</b> once (the login happens in a terminal), then switch with the pill in the Workspace or with <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>A</kbd>. Running terminals can restart on the new account and continue the conversation.</div>`));
  for (const t of ['claude', 'codex']) {
    const a = S.accounts[t];
    const card = h('div', { class: 'panel acc-card' });
    card.innerHTML = `<div class="row">${presetOf(t).logo ? toolBadgeHtml(presetOf(t)) : `<span class="badge" style="background:${a.color}">${t === 'claude' ? 'CC' : 'CX'}</span>`}<h3 style="margin:0">${E(a.name)}</h3><span class="muted sm">${E(a.env)}</span></div>
      <div class="acc-list">${a.list.map(x => `<div class="acc-row${x.id === a.active ? ' on' : ''}" data-id="${E(x.id)}">
        <button class="radio" data-act="use" title="Use this account"></button>
        <div class="acc-main"><b>${E(x.label)}</b>${x.id === a.active ? ' <span class="pill ok">active</span>' : ''}<br>${x.user && (x.user.email || x.user.name) ? `<span class="sm">${E([x.user.name, x.user.email].filter(Boolean).join(' · '))}</span><br>` : ''}<span class="muted sm mono">${E(x.dir)}</span></div>
        <span class="pill ${x.signedIn ? 'ok' : ''}">${x.user && x.user.planName ? E(x.user.planName) : x.signedIn ? 'signed in' : 'not signed in'}</span>
        <button class="btn sm" data-act="login">Sign in</button>
        ${x.id === 'default' ? '' : '<button class="btn ghost sm" data-act="rename">Rename</button><button class="btn ghost sm danger" data-act="del">Remove</button>'}
      </div>`).join('')}</div>
      <form class="row acc-add"><input placeholder="New account name, e.g. Work or Private" maxlength="40"><button class="btn primary sm">Add account</button></form>
      <p class="muted sm">Sign in: ${E(a.loginHint)}.</p>`;
    card.querySelectorAll('.acc-row').forEach(row => {
      const id = row.dataset.id, x = a.list.find(y => y.id === id), nameEl = row.querySelector('.acc-main b');
      const rename = async () => { const v = await editName(nameEl, { value: x.label, max: 40, label: 'Account name' }); if (v) await api('/api/accounts/' + t + '/' + id, { method: 'PUT', body: { label: v } }).catch(err => toast(err.message, 'bad')); };
      row.onclick = async e => {
        const act = e.target.dataset.act;
        if (act === 'use' && id !== a.active) switchAccount(t, id);
        if (act === 'login') launch('custom', { cmd: a.login, accounts: { [t]: id }, name: 'Sign in · ' + x.label });
        if (act === 'rename') rename();
        if (act === 'del' && confirm('Remove “' + x.label + '”? Its login folder is deleted too.')) await api('/api/accounts/' + t + '/' + id, { method: 'DELETE', body: { wipe: true } }).catch(err => toast(err.message, 'bad'));
      };
      if (id !== 'default') { nameEl.title = 'Double-click to rename'; onDouble(nameEl, 'acc:' + t + id, rename); }
    });
    card.querySelector('.acc-add').onsubmit = async e => {
      e.preventDefault(); const inp = e.target.querySelector('input');
      try { const r = await api('/api/accounts/' + t, { method: 'POST', body: { label: inp.value } }); inp.value = ''; S.accounts = r.accounts; renderAccounts(); toast('Account added. Press “Sign in” to log in once.', 'ok'); }
      catch (err) { toast(err.message, 'bad'); }
    };
    body.append(card);
  }
  // API key accounts
  const pr = await api('/api/providers').catch(() => null);
  const list = pr ? (pr.providers || []).filter(p => !p.sub && (p.configured || (p.accounts && p.accounts.length))) : [];
  const kc = h('div', { class: 'panel' });
  kc.innerHTML = `<h3>API key accounts</h3><p class="muted sm">Several keys per provider (e.g. company and private). The active key is used by chat, API Studio and injected into new terminals.</p>` +
    (list.length ? list.map(p => `<div class="row keyacc" data-id="${E(p.id)}"><span class="badge" style="background:${E(p.color || '#888')}">${E(p.glyph || p.name[0])}</span><b class="kname">${E(p.name)}</b>
      <select>${(p.accounts || []).map(k => `<option value="${E(k.id)}" ${k.active ? 'selected' : ''}>${E(k.label)} · ${E(k.hint)}</option>`).join('')}</select>
      <button class="btn sm" data-act="add">Add key</button><button class="btn ghost sm danger" data-act="forget">Remove selected</button></div>`).join('') : '<p class="muted">Connect a provider first.</p>');
  kc.querySelectorAll('.keyacc').forEach(row => {
    const id = row.dataset.id, sel = row.querySelector('select');
    sel.onchange = async () => { try { await api('/api/providers/' + id + '/switch', { method: 'POST', body: { account: sel.value } }); toast('Switched key', 'ok'); refreshChatProviders && loadProviders(); } catch (e) { toast(e.message, 'bad'); } };
    row.onclick = async e => {
      const act = e.target.dataset.act; if (!act) return;
      if (act === 'add') { const label = prompt('Name for this key (e.g. Private)'); if (!label) return; const key = prompt('Paste the API key'); if (!key) return; try { await api('/api/providers/' + id, { method: 'PUT', body: { apiKey: key, label, newAccount: true } }); renderAccounts(); } catch (err) { toast(err.message, 'bad'); } }
      if (act === 'forget' && confirm('Remove the selected key?')) { try { await api('/api/providers/' + id + '/forget', { method: 'POST', body: { account: sel.value } }); renderAccounts(); } catch (err) { toast(err.message, 'bad'); } }
    };
  });
  body.append(kc);
}

/* ── API Studio ── */
const ST = { lang: 'node', out: null, file: 0, showKey: false, touched: {} };
const ST_PROVIDERS = [['auto', 'Detect from key'], ['openai', 'OpenAI'], ['anthropic', 'Anthropic'], ['google', 'Google Gemini'], ['xai', 'xAI'], ['mistral', 'Mistral'], ['deepseek', 'DeepSeek'], ['groq', 'Groq'], ['openrouter', 'OpenRouter'], ['ollama', 'Ollama'], ['custom', 'Custom (OpenAI-compatible)']];
function initStudio() {
  $('#stProvider').innerHTML = ST_PROVIDERS.map(([v, n]) => `<option value="${v}">${n}</option>`).join('');
  let t = 0; const regen = () => { clearTimeout(t); t = setTimeout(genCode, 200); };
  ['#stKey', '#stModel', '#stEnv', '#stBase', '#stPrompt'].forEach(s => $(s).addEventListener('input', () => { ST.touched[s] = !!$(s).value; regen(); }));
  $('#stProvider').onchange = () => { ST.touched = { '#stPrompt': ST.touched['#stPrompt'] }; $('#stModel').value = ''; $('#stBase').value = ''; $('#stEnv').value = ''; genCode(); };
  $('#stInline').onchange = genCode;
  $('#stEye').onclick = () => { ST.showKey = !ST.showKey; $('#stKey').type = ST.showKey ? 'text' : 'password'; showFile(); };
  $$('#stLang button').forEach(b => b.onclick = () => { ST.lang = b.dataset.lang; ST.file = 0; $$('#stLang button').forEach(x => x.classList.toggle('active', x === b)); genCode(); });
  $('#stCopy').onclick = async () => { const f = ST.out && ST.out.files[ST.file]; if (!f) return; try { await navigator.clipboard.writeText(f.content); toast('Copied ' + f.name, 'ok'); } catch { toast('Copy blocked by the browser', 'bad'); } };
  $('#stDl').onclick = () => { const f = ST.out && ST.out.files[ST.file]; if (!f) return; const a = h('a', { href: URL.createObjectURL(new Blob([f.content], { type: 'text/plain' })), download: f.name }); document.body.append(a); a.click(); a.remove(); };
  $('#stTest').onclick = async () => {
    const key = $('#stKey').value.trim(); if (!key && ST.out.provider !== 'ollama') return toast('Paste a key first');
    $('#stStatus').textContent = 'Testing…';
    const r = await api('/api/codegen/test', { method: 'POST', body: { key, provider: ST.out.provider, baseUrl: $('#stBase').value.trim() || undefined } }).catch(e => ({ ok: false, error: e.message }));
    if (r.ok) { $('#stStatus').innerHTML = `<span class="okc">✓ Key works · ${r.models.length} models · ${r.ms} ms</span>`; $('#stModels').innerHTML = r.models.map(m => `<option value="${E(m)}">`).join(''); }
    else $('#stStatus').innerHTML = `<span class="badc">✕ ${E(r.error)}</span>`;
  };
  $('#stSave').onclick = async () => {
    const key = $('#stKey').value.trim(); if (!key) return toast('Paste a key first');
    const id = ST.out.provider; const prov = (await api('/api/providers').catch(() => ({ providers: [] }))).providers.find(p => p.id === id);
    let label, newAccount = false;
    if (prov && prov.configured) { label = prompt(prov.name + ' already has a key. Name for this additional key account:', 'Account ' + ((prov.accounts || []).length + 1)); if (!label) return; newAccount = true; }
    try { await api('/api/providers/' + id, { method: 'PUT', body: { apiKey: key, model: $('#stModel').value.trim() || ST.out.model, baseUrl: id === 'custom' || $('#stBase').value.trim() ? (ST.out.base) : undefined, label, newAccount } }); toast('Saved as ' + ST.out.providerName + ' provider', 'ok'); loadProviders(); }
    catch (e) { toast(e.message, 'bad'); }
  };
  $('#stRun').onclick = async () => {
    if (!ST.out) return;
    const key = $('#stKey').value.trim();
    const dir = prompt('Save the files to this folder and run them:', (S.settings.defaultCwd || '~').replace(/[\\/]+$/, '') + (S.settings.defaultCwd && S.settings.defaultCwd.includes('\\') ? '\\' : '/') + 'chorus-' + ST.out.provider + '-demo');
    if (!dir) return;
    try {
      const r = await api('/api/codegen/save', { method: 'POST', body: { dir, files: ST.out.files } });
      const cmd = (ST.out.install ? ST.out.install + '; ' : '') + ST.out.run;
      launch('custom', { cwd: r.dir, cmd, name: 'API · ' + ST.out.providerName, env: key ? { [ST.out.envName]: key } : undefined, accounts: {} });
      toast('Saved ' + r.files.length + ' files to ' + r.dir, 'ok');
    } catch (e) { toast(e.message, 'bad'); }
  };
  $('#stAsk').onclick = () => {
    const what = prompt('What should the code do? (e.g. “a CLI chatbot with history”, “summarize every .txt in a folder”)'); if (!what) return;
    const f = ST.out.files[0];
    const safe = f.content.split($('#stKey').value.trim() || '\u0000').join('<API_KEY>');
    go('chat');
    $('#prompt').value = `Extend this ${ST.out.providerName} ${ST.lang} code so that it does: ${what}\nKeep the key handling as it is (environment variable ${ST.out.envName}). Return complete files.\n\n\`\`\`\n${safe}\`\`\``;
    $('#prompt').dispatchEvent(new Event('input')); $('#prompt').focus();
  };
  genCode();
}
async function genCode() {
  const key = $('#stKey').value.trim();
  const sel = $('#stProvider').value;
  try {
    const det = await api('/api/codegen/detect', { method: 'POST', body: { key } });
    const conf = { high: 'ok', medium: 'warn', low: 'warn', none: '' }[det.confidence];
    $('#stDetect').innerHTML = key ? `<span class="pill ${conf}">${E(det.name)}</span> <span class="muted sm">${E(det.why)}${sel !== 'auto' ? ' · overridden: ' + E(sel) : ''}</span>` : '<span class="muted sm">Paste a key and the provider is detected automatically.</span>';
    const out = await api('/api/codegen', { method: 'POST', body: { key, provider: sel === 'auto' ? undefined : sel, lang: ST.lang, inline: $('#stInline').checked, model: $('#stModel').value.trim() || undefined, baseUrl: $('#stBase').value.trim() || undefined, envName: $('#stEnv').value.trim() || undefined, prompt: $('#stPrompt').value } });
    ST.out = out;
    if (!ST.touched['#stModel']) $('#stModel').placeholder = out.model;
    if (!ST.touched['#stBase']) $('#stBase').placeholder = out.base;
    if (!ST.touched['#stEnv']) $('#stEnv').placeholder = out.envName;
    if (ST.file >= out.files.length) ST.file = 0;
    $('#stRunHint').textContent = (out.install ? out.install + '  →  ' : '') + out.run;
    showFile();
  } catch (e) { $('#stCode').textContent = e.message; }
}
function showFile() {
  const out = ST.out; if (!out) return;
  $('#stFiles').innerHTML = out.files.map((f, i) => `<button class="${i === ST.file ? 'active' : ''}" data-i="${i}">${E(f.name)}</button>`).join('');
  $$('#stFiles button').forEach(b => b.onclick = () => { ST.file = +b.dataset.i; showFile(); });
  const key = $('#stKey').value.trim();
  let txt = out.files[ST.file].content;
  if (key && !ST.showKey) txt = txt.split(key).join(key.slice(0, 4) + '•'.repeat(8) + key.slice(-4));
  $('#stCode').innerHTML = highlight(txt);
}
function highlight(src) {
  return E(src)
    .replace(/(&quot;[^\n]*?&quot;|&#39;[^\n]*?&#39;|`[^`]*`)/g, '<span class="s">$1</span>')
    .replace(/(^|\n)(\s*(?:#|\/\/)[^\n]*)/g, '$1<span class="c">$2</span>')
    .replace(/\b(import|from|const|let|await|async|for|in|if|throw|new|with|as|var|using|print|return|def)\b/g, '<span class="k">$1</span>');
}

/* ── usage dashboard ── */
const U = { days: 30, timer: 0 };
async function loadUsage() {
  clearInterval(U.timer);
  U.timer = setInterval(() => { if (S.view === 'usage' && !document.hidden) drawUsage(); }, 15000);
  drawUsage();
}
async function drawUsage() {
  let r; try { r = await api('/api/usage?days=' + U.days); } catch (e) { return toast(e.message, 'bad'); }
  const T = r.totals;
  const live = [...S.panes.values()].filter(p => p.meta.status === 'running').length;
  const max = Math.max(1, ...r.daily.map(d => d.tokens));
  const W = 720, H = 180, bw = W / r.daily.length;
  const bars = r.daily.map((d, i) => { const bh = d.tokens ? Math.max(3, d.tokens / max * (H - 24)) : 0; return `<g><rect x="${(i * bw + bw * 0.18).toFixed(1)}" y="${(H - 18 - bh).toFixed(1)}" width="${(bw * 0.64).toFixed(1)}" height="${bh.toFixed(1)}" rx="3" fill="url(#ug)"><title>${d.date}: ${fmtN(d.tokens)} tokens · ${d.requests} requests · ${fmt$(d.cost)} · ${d.terms} terminals</title></rect></g>`; }).join('');
  const labels = r.daily.map((d, i) => (i % Math.ceil(r.daily.length / 8) === 0) ? `<text x="${(i * bw + bw / 2).toFixed(1)}" y="${H - 3}" text-anchor="middle">${d.date.slice(5)}</text>` : '').join('');
  const table = (rows, cols) => rows.length ? `<table class="utable"><thead><tr>${cols.map(c => `<th class="${c[2] || ''}">${c[0]}</th>`).join('')}</tr></thead><tbody>${rows.map(x => `<tr>${cols.map(c => `<td class="${c[2] || ''}">${c[1](x)}</td>`).join('')}</tr>`).join('')}</tbody></table>` : '<p class="muted sm">Nothing yet.</p>';
  const share = r.byProvider.length ? r.byProvider.map(p => { const pct = (p.input + p.output) / Math.max(1, T.input + T.output) * 100; return `<div class="share"><span>${E(p.name)}</span><div class="bar"><i style="width:${pct.toFixed(1)}%"></i></div><b>${pct.toFixed(0)}%</b></div>`; }).join('') : '<p class="muted sm">No requests yet. Send a chat message and it shows up here.</p>';
  $('#usageBody').innerHTML = `
    <div class="kpis">
      <div class="kpi"><span>Requests</span><b>${fmtN(T.requests)}</b><small>${T.errors ? T.errors + ' failed' : 'all good'}</small></div>
      <div class="kpi"><span>Tokens</span><b>${fmtN(T.input + T.output)}</b><small>${fmtN(T.input)} in · ${fmtN(T.output)} out</small></div>
      <div class="kpi accent"><span>Est. cost</span><b>${fmt$(T.cost)}</b><small>list prices, API keys only</small></div>
      <div class="kpi"><span>Avg. latency</span><b>${(T.avgMs / 1000).toFixed(1)}s</b><small>per answer</small></div>
      <div class="kpi"><span>Terminals</span><b>${fmtN(T.terminals)}</b><small>${T.termHours.toFixed(1)} h run time · ${live} live</small></div>
    </div>
    <div class="panel"><div class="row"><h3 style="margin:0">Tokens per day</h3><span class="spacer"></span><span class="muted sm">${T.estimated ? T.estimated + ' requests estimated (provider sent no usage)' : ''}</span></div>
      <svg class="uchart" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none"><defs><linearGradient id="ug" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#D4D4D8" stop-opacity=".5"/><stop offset="1" stop-color="#D4D4D8" stop-opacity=".05"/></linearGradient></defs>
      <line x1="0" x2="${W}" y1="${H - 18}" y2="${H - 18}" stroke="rgba(255,255,255,.08)"/>${bars}${labels}</svg></div>
    <div class="ugrid">
      <div class="panel"><h3>By provider</h3>${share}${table(r.byProvider, [['Provider', x => E(x.name)], ['Req.', x => x.requests, 'n'], ['Tokens', x => fmtN(x.input + x.output), 'n'], ['Cost', x => fmt$(x.cost), 'n'], ['Avg', x => (x.avgMs / 1000).toFixed(1) + 's', 'n']])}</div>
      <div class="panel"><h3>Top models</h3>${table(r.byModel, [['Model', x => '<span class="mono">' + E(x.model) + '</span>'], ['Req.', x => x.requests, 'n'], ['In', x => fmtN(x.input), 'n'], ['Out', x => fmtN(x.output), 'n'], ['Cost', x => fmt$(x.cost), 'n']])}</div>
      <div class="panel"><h3>Terminals</h3>${table(r.terminals, [['Agent / tool', x => E(x.name)], ['Launched', x => x.launched, 'n'], ['Run time', x => (x.ms / 36e5).toFixed(1) + ' h', 'n']])}<p class="muted sm">Claude Code and Codex with a subscription login are billed by Anthropic/OpenAI. Check <code>/usage</code> or <code>/status</code> inside the agent for plan limits.</p></div>
      <div class="panel"><h3>Recent requests</h3>${table(r.recent, [['When', x => ago(x.ts)], ['Model', x => '<span class="mono">' + E(x.model) + '</span>'], ['Tokens', x => fmtN(x.input + x.output) + (x.estimated ? '*' : ''), 'n'], ['Cost', x => fmt$(x.cost), 'n'], ['', x => x.ok ? '<span class="okc">✓</span>' : '<span class="badc">✕</span>', 'n']])}</div>
    </div>`;
  $('#usageSub').textContent = 'Last ' + r.days + ' days · updated ' + new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

/* ── chats synced to the server (all devices, survives restarts) ── */
C.id = localStorage.bfChatId || (localStorage.bfChatId = rid());
C.lastSync = '';
function chatSnapshot() { return JSON.stringify(C.messages.map(m => [m.role, m.content, !!m.error])); }
async function syncChat() {
  if (C.ctrl || !C.messages.length) return;
  const snap = chatSnapshot(); if (snap === C.lastSync) return;
  C.lastSync = snap;
  try { const r = await api('/api/chats/' + C.id, { method: 'PUT', body: { messages: C.messages, provider: $('#chatProvider').value, model: $('#chatModel').value, system: C.system } }); C.updated = r.updated; }
  catch { C.lastSync = ''; }
}
setInterval(syncChat, 2000);
async function openChat(id, quiet) {
  try {
    const r = await api('/api/chats/' + id);
    if (C.ctrl) C.ctrl.abort();
    C.id = id; localStorage.bfChatId = id; C.messages = r.chat.messages || []; C.updated = r.chat.updated; C.lastSync = chatSnapshot();
    localStorage.bfChat = JSON.stringify(C.messages.slice(-200));
    renderChat(); if (!quiet) go('chat');
  } catch (e) { if (!quiet) toast(e.message, 'bad'); }
}
function initChats() {
  $('#newChat').addEventListener('click', () => { C.id = rid(); localStorage.bfChatId = C.id; C.lastSync = ''; });
  $('#histBtn').onclick = async () => {
    const r = await api('/api/chats').catch(() => ({ chats: [] }));
    if (!r.chats.length) return toast('No saved chats yet');
    openMenu($('#histBtn'), r.chats.slice(0, 25).map(c => ({ label: c.title, hint: ago(c.updated) + ' · ' + c.count + ' msgs', active: c.id === C.id, fn: () => openChat(c.id) })), 'Chat history');
  };
  api('/api/chats/' + C.id).then(r => { if (r.chat && r.chat.updated > (C.updated || 0) && (!C.messages.length || r.chat.messages.length >= C.messages.length)) openChat(C.id, true); }).catch(() => {});
}

/* ── voice to prompt: recorded here, turned into text on this computer (lib/voice.js). No key, nothing leaves the PC. ── */
const V = { on: false, st: null };
const NEAR = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname); // the live preview is free on this computer and costs upload from a phone
const SEG = 24 * 16000, CUT = 10 * 16000; // a long take is locked in piece by piece, each cut at a pause
function setText(el, v) { el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); }
const voiceLine = st => !st ? 'Checking…' : st.state === 'old' ? 'Restart Chorus once to switch this on' : st.state === 'ready' ? 'On this computer · ' + st.model + ' · ready' : st.state === 'downloading' ? 'Downloading the speech model… ' + Math.round(st.progress * 100) + '%' : st.state === 'error' ? st.error : 'Speech model not downloaded yet (' + st.mb + ' MB, one time)';
function voiceState(st) {
  const was = V.st && V.st.state; V.st = st;
  if (was === 'downloading' && st.state === 'ready') toast('Voice is ready. It now works without internet.', 'ok');
  if (was === 'downloading' && st.state === 'error') toast(st.error, 'bad');
  const t = $('#voiceStatT');
  if (t) { t.textContent = voiceLine(st); $('#voiceStat').dataset.state = st.state; $('#voiceGet').hidden = !['missing', 'error'].includes(st.state); }
  return st;
}
const voiceAsk = warm => api('/api/voice' + (warm ? '/warm' : ''), warm ? { method: 'POST' } : {}).then(voiceState, e => voiceState({ state: 'old', error: e.message }));
function pcm64(f) { // floats → 16-bit → base64
  const i = new Int16Array(f.length); for (let k = 0; k < f.length; k++) { const s = Math.max(-1, Math.min(1, f[k])); i[k] = s < 0 ? s * 32768 : s * 32767; }
  const u = new Uint8Array(i.buffer); let s = ''; for (let k = 0; k < u.length; k += 32768) s += String.fromCharCode.apply(null, u.subarray(k, k + 32768));
  return btoa(s);
}
function quietAt(x, from, to) { // the middle of the quietest 0.3 s: a pause between words
  let best = Infinity, at = to;
  for (let i = from; i + 4800 <= to; i += 800) { let e = 0; for (let k = i; k < i + 4800; k += 4) e += x[k] * x[k]; if (e < best) { best = e; at = i + 2400; } }
  return at;
}
// opens the microphone and hands over 16 kHz blocks; returns the function that closes it again.
// It also makes sure that the microphone hears you. The system's default is often a virtual device (Voicemod, DroidCam, a muted headset)
// that only delivers silence: then the other microphones listen along for a moment, the one that hears you takes over and is remembered.
const MIC = {
  get pick() { return localStorage.bfMic || ''; }, set pick(v) { if (v) localStorage.bfMic = v; else localStorage.removeItem('bfMic'); }, // chosen by hand in Settings; empty = automatic
  get found() { try { return JSON.parse(localStorage.bfMicFound || 'null'); } catch { return null; } }, // what “automatic” settled on; { id: '' } is the system's own
  set found(v) { if (v) localStorage.bfMicFound = JSON.stringify(v); else localStorage.removeItem('bfMicFound'); },
  get clean() { return localStorage.bfMicClean !== '0'; }, set clean(v) { localStorage.bfMicClean = v ? '1' : '0'; }, // filter background noise and the speakers
  get level() { return localStorage.bfMicLevel !== '0'; }, set level(v) { localStorage.bfMicLevel = v ? '1' : '0'; }, // even out the volume
};
const micName = l => String(l || '').replace(/^[^-()]{1,24} - /, '').replace(/\s*\([0-9a-f]{4}:[0-9a-f]{4}\)\s*$/i, '').trim() || 'Microphone';
const micList = async () => { try { return (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'audioinput' && d.deviceId && !/^(default|communications)$/.test(d.deviceId)); } catch { return []; } };
async function fillMics() {
  const sel = $('#micPick'); if (!sel || !navigator.mediaDevices) return;
  const devs = await micList(), pick = MIC.pick, f = MIC.found;
  sel.innerHTML = `<option value="">Automatic${f && f.id ? ' · ' + E(micName(f.label)) : ''}</option>` + devs.map((d, i) => `<option value="${E(d.deviceId)}">${E(d.label ? micName(d.label) : 'Microphone ' + (i + 1))}</option>`).join('')
    + (pick && !devs.some(d => d.deviceId === pick) ? `<option value="${E(pick)}">Not plugged in right now</option>` : '');
  sel.value = pick;
  const c = $('#micClean'), l = $('#micLevel'), now = $('#micNow');
  if (c) c.checked = MIC.clean; if (l) l.checked = MIC.level;
  if (now) now.textContent = pick ? (devs.some(d => d.deviceId === pick) ? 'Chorus always listens on this microphone. Go back to Automatic if it stays silent.' : 'This microphone is not plugged in. Until it is back, Chorus takes the system\'s own.')
    : f && f.id ? 'Automatic: the system\'s microphone was silent, so Chorus listens on “' + micName(f.label) + '”. It looks again when that one is unplugged or silent.'
    : f ? 'Automatic: the system\'s microphone (“' + micName(f.label) + '”) hears you.'
    : 'Automatic takes the system\'s microphone. If that one is silent (a virtual device, a muted headset), Chorus switches to the microphone that hears you and remembers it.';
}
async function openMic(onBlock, on = {}) {
  const AU = { channelCount: 1, echoCancellation: MIC.clean, noiseSuppression: MIC.clean, autoGainControl: MIC.level };
  const get = id => navigator.mediaDevices.getUserMedia({ audio: id ? { ...AU, deviceId: { exact: id } } : AU });
  const pick = MIC.pick; let known = pick ? null : MIC.found, id = pick || (known && known.id) || '', auto = !pick, stream;
  try { stream = await get(id); }
  catch (e) { // the microphone from last time is not plugged in: back to the system's own
    if (!id || /NotAllowed|Security/.test(e.name)) throw e;
    if (!pick) MIC.found = null; known = null; id = ''; auto = true; stream = await get('');
  }
  const taps = new Set(); let ctx, shut = false, tick = 0, last = () => {};
  const hangUp = () => { if (!shut) last(); shut = true; clearInterval(tick); for (const t of [...taps]) t.stop(); if (ctx) ctx.close().catch(() => {}); };
  try {
    const AC = window.AudioContext || window.webkitAudioContext; let src0;
    try { ctx = on.ctx || new AC({ sampleRate: 16000 }); src0 = ctx.createMediaStreamSource(stream); } // on.ctx: made inside the tap (iOS only lets audio run when it was started by a gesture)
    catch { if (ctx) ctx.close().catch(() => {}); ctx = new AC(); src0 = ctx.createMediaStreamSource(stream); } // Firefox only takes the microphone's own rate
    const step = ctx.sampleRate / 16000;
    let worklet = true; try { await ctx.audioWorklet.addModule('/voice-worklet.js'); } catch { worklet = false; }
    const mute = ctx.createGain(); mute.gain.value = 0; mute.connect(ctx.destination); // keeps the audio graph running without playing you back to yourself
    const DEAD = 0.0003, HEAR = 0.004, VOICE = 0.01; // a peak below DEAD: nothing comes out of this microphone · a loudness from HEAR on: it hears the room · a block from VOICE on: somebody is speaking
    // one microphone on the line: its blocks, how loud it is, and the way to hang up
    const tap = (stream, cb, src = ctx.createMediaStreamSource(stream)) => {
      let pos = 0, acc = 0, cnt = 0, node;
      const t = { label: (stream.getAudioTracks()[0] || {}).label || '', peak: 0, e: 0, n: 0, e0: 0, n0: 0, k: 0, lo: 1, hi: 0, v: 0, stop() { taps.delete(t); try { src.disconnect(); node.disconnect(); } catch {} stream.getTracks().forEach(x => x.stop()); } };
      const got = x => {
        if (shut || !taps.has(t) || !x.length) return;
        let p = t.peak, e = 0; for (let i = 0; i < x.length; i++) { const v = x[i]; e += v * v; if (v > p) p = v; else if (-v > p) p = -v; }
        t.peak = p; t.e += e; t.n += x.length;
        const r = Math.sqrt(e / x.length); // this block: the quietest one is the noise of the microphone, the loudest one the voice
        if (++t.k > 4 && r < t.lo) t.lo = r; if (r > t.hi) t.hi = r; if (r >= VOICE) t.v++;
        cb(x, t);
      };
      const feed = x => {
        if (step === 1) return got(x);
        const out = new Float32Array(Math.ceil(x.length / step) + 1); let o = 0;
        for (let i = 0; i < x.length; i++) { acc += x[i]; cnt++; if (++pos >= step) { out[o++] = acc / cnt; acc = cnt = 0; pos -= step; } }
        got(out.subarray(0, o));
      };
      if (worklet) { node = new AudioWorkletNode(ctx, 'chorus-mic'); node.port.onmessage = e => feed(e.data); }
      else { node = ctx.createScriptProcessor(4096, 1, 1); node.onaudioprocess = e => feed(new Float32Array(e.inputBuffer.getChannelData(0))); }
      src.connect(node); node.connect(mute); taps.add(t); return t;
    };
    const loud = t => Math.sqrt((t.e - t.e0) / Math.max(1, t.n - t.n0));
    const hears = t => loud(t) >= HEAR || t.v >= 4;
    const clear = t => t.hi / Math.max(t.lo < 1 ? t.lo : 0, 0.0001); // how far the voice stands out from the noise: the microphone you speak into beats the one across the room
    const t0 = performance.now(); let main, others = null, at = 0, since = 0, settled = false;
    const settle = () => { settled = true; clearInterval(tick); for (const o of others || []) o.stop(); others = null; };
    const keep = () => { if (auto) MIC.found = { id, label: main.label }; settle(); fillMics(); };
    const swap = (to, sure) => {
      const old = main; main = to; id = to.id; others = others.filter(o => o !== to); settle(); old.stop();
      if (auto) MIC.found = sure ? { id, label: to.label } : null; // only a microphone that heard a voice is remembered
      const blocks = to.blocks; to.blocks = null;
      if (on.swap) on.swap(blocks);
      if (on.say) on.say('Listening on “' + micName(to.label) + '” now, because “' + micName(old.label) + '” is silent.', 'ok');
      fillMics();
    };
    const heard = (x, t) => {
      if (t === main) onBlock(x);
      else if (t.blocks) { t.blocks.push(x); t.held += x.length; while (t.held > 10 * 16000) t.held -= t.blocks.shift().length; } // waits in the wings with what it has heard
      judge();
    };
    // the other microphones listen along
    const listen = async () => {
      others = []; at = performance.now(); main.e0 = main.e; main.n0 = main.n;
      const tr = stream.getAudioTracks()[0], s = tr && tr.getSettings ? tr.getSettings() : {};
      const devs = (await micList()).filter(d => d.deviceId !== s.deviceId && !(s.groupId && d.groupId === s.groupId)).slice(0, 6);
      await Promise.all(devs.map(async d => {
        try {
          const st = await get(d.deviceId);
          if (shut || settled || !others) return st.getTracks().forEach(x => x.stop());
          const t = tap(st, heard); t.id = d.deviceId; t.label = d.label || t.label; t.blocks = []; t.held = 0; others.push(t);
        } catch {}
      }));
    };
    function judge(final) {
      if (settled || shut) return;
      const now = performance.now();
      if (!others) { // only the microphone that worked before
        if (final) return;
        if (hears(main)) return keep();
        if (main.peak < DEAD && now - t0 > 900) {
          if (auto) listen();
          else if (now - t0 > 3000) { settle(); if (on.say) on.say('“' + micName(main.label) + '” is silent. Choose another microphone in Settings, or set it to Automatic.', 'bad'); }
        } else if (now - t0 > 8000) settle();
        return;
      }
      if (now - at < 600 && !final) return;
      if (hears(main)) return keep();
      const best = others.filter(o => o.v >= (final ? 2 : 4)).sort((a, b) => clear(b) - clear(a))[0]; // a voice on another microphone, and none on this one
      if (best) { if (!since) since = now; if (final || now - since >= 450) return swap(best, best.v >= 4); } // it has to hold for a moment: one microphone is always a few milliseconds ahead of the other
      else since = 0;
      if (now - at > 4000 && !since && !final) { // nobody has said anything yet: at least leave a dead microphone for one that is alive
        const alive = others.filter(o => o.peak >= DEAD * 4).sort((a, b) => b.hi - a.hi)[0];
        if (main.peak < DEAD && alive) return swap(alive, false);
        settle();
        if (main.peak < DEAD && on.say) on.say('No microphone hears anything. Check that one is plugged in and not muted.', 'bad');
      }
    }
    last = () => judge(true); // a short word and the key is up again: decide now, with what was heard
    main = tap(stream, heard, src0);
    if (auto && !known) listen(); // never checked on this device: all microphones listen along from the first word, so nothing is lost
    tick = setInterval(judge, 250);
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});
    return hangUp;
  } catch (e) { hangUp(); stream.getTracks().forEach(t => t.stop()); throw e; }
}
async function voice(btn, el) {
  if (V.on) { V.stop && V.stop(); return; }
  if (!window.isSecureContext || !navigator.mediaDevices) return toast('Voice needs a secure connection: use http://localhost on this computer, or the Tailscale HTTPS address (tailscale serve 7777) on your phone.', 'bad');
  const base = el.value ? el.value.replace(/\s*$/, ' ') : '';
  const meter = btn.closest('.v4-voice, .vx-test') || btn;
  let live = true, cancelled = false, close = () => {}, wake = () => {}, cap = 0, chunks = [], held = 0, peak = 0;
  const done = () => { V.on = false; V.stop = V.cancel = null; clearTimeout(cap); btn.classList.remove('rec', 'busy'); meter.style.removeProperty('--mic'); };
  const quit = () => { live = false; close(); wake(); };
  V.on = true; btn.classList.add('rec');
  V.stop = () => { if (!live || btn.classList.contains('busy')) return; btn.classList.remove('rec'); btn.classList.add('busy'); setTimeout(quit, 220); }; // listens a moment longer, so the last word is not cut off
  V.cancel = () => { cancelled = true; quit(); };
  const ready = voiceAsk(true); // the model loads while you start talking
  try {
    close = await openMic(x => {
      if (!live) return;
      chunks.push(x); held += x.length;
      let e = 0; for (let i = 0; i < x.length; i += 4) e += x[i] * x[i];
      const lvl = Math.min(1, Math.sqrt(e / (x.length / 4)) * 6); peak = Math.max(peak, lvl); meter.style.setProperty('--mic', lvl.toFixed(2));
    }, { swap: b => { chunks = b; held = b.reduce((n, c) => n + c.length, 0); }, say: toast }); // swap: another microphone took over, with what it has heard so far
  } catch (e) { done(); return toast(e && e.name === 'NotFoundError' ? 'No microphone found on this device.' : 'Microphone blocked. Allow it in the browser settings.', 'bad'); }
  const st = await ready;
  if (st.state !== 'ready') {
    quit(); done();
    return toast(st.state === 'old' ? (/not found/i.test(st.error) ? 'Restart Chorus once to switch on voice (tray icon → Quit, then open Chorus again).' : st.error)
      : st.state === 'downloading' ? 'Getting voice ready: the speech model is downloading once (' + st.mb + ' MB, ' + Math.round(st.progress * 100) + '% done). After that it works without internet.'
      : st.state === 'error' ? st.error : 'The speech model is not on this computer. Run “npm run voice:model” in the Chorus folder.', st.state === 'downloading' ? '' : 'bad');
  }
  if (!live) { close(); return done(); } // stopped before the microphone was even open
  cap = setTimeout(() => V.stop && V.stop(), 10 * 60000);

  // from here on it runs by itself: voice() returns as soon as the recording is on, V.on goes off when the text is in
  let text = '', pre = '', preN = -1, lastMs = 0, fails = 0; const t0 = performance.now();
  const flat = () => { const a = new Float32Array(held); let o = 0; for (const c of chunks) { a.set(c, o); o += c.length; } return a; };
  const join = (a, b) => (a + ' ' + b).replace(/\s+/g, ' ').trim();
  const show = () => { if (!cancelled) setText(el, base + join(text, pre)); };
  const tx = (x, partial) => api('/api/transcribe', { method: 'POST', body: { pcm: pcm64(x), rate: 16000, partial } });
  const run = async () => {
    while (!cancelled) {
      try {
        if (held > SEG) { // lock in everything up to the last pause, carry on with the rest
          const all = flat(), k = chunks.length, at = quietAt(all, CUT, SEG);
          const r = await tx(all.subarray(0, at), false);
          text = join(text, r.text || ''); pre = ''; preN = -1; fails = 0;
          chunks = [all.slice(at), ...chunks.slice(k)]; held = chunks.reduce((n, c) => n + c.length, 0);
          show(); continue;
        }
        if (!live) { // finished: the last piece once more, complete
          if (held > 1600 && preN !== held) pre = (await tx(flat(), false)).text || '';
          text = join(text, pre); pre = ''; show(); break;
        }
        if (held !== preN && held >= 6400) { // live preview of what you have said so far
          const n = held, t = performance.now(), r = await tx(flat(), true);
          lastMs = performance.now() - t;
          if (!r.skipped) { pre = r.text || ''; preN = n; show(); }
        }
        fails = 0;
      } catch (e) {
        if (++fails > 2 || !live) { text = join(text, pre); pre = ''; show(); if (!cancelled) toast(e.message, 'bad'); break; }
      }
      if (live) await new Promise(r => { wake = r; setTimeout(r, Math.max(NEAR ? 350 : 2000, lastMs * 2)); });
    }
  };
  run().catch(e => toast(e.message, 'bad')).then(() => { close(); if (!cancelled && !el.readOnly) el.focus(); done(); });
}

/* ── settings, PWA, keys ── */
const _loadSettings = loadSettings;
loadSettings = async function () {
  await _loadSettings();
  $('#setRestore').checked = S.settings.restoreSessions !== false;
  voiceAsk(); fillMics();
};
function initMisc() {
  $('#saveV2').onclick = async () => {
    try { const r = await api('/api/settings', { method: 'PUT', body: { restoreSessions: $('#setRestore').checked } }); S.settings = r.settings; toast('Saved', 'ok'); }
    catch (e) { toast(e.message, 'bad'); }
  };
  $('#voiceGet').onclick = () => voiceAsk(true);
  $('#micPick').onchange = () => { const s = $('#micPick'); MIC.pick = s.value; MIC.found = null; toast('Microphone: ' + (s.value ? s.selectedOptions[0].textContent : 'automatic'), 'ok'); fillMics(); };
  if (navigator.mediaDevices && navigator.mediaDevices.addEventListener) navigator.mediaDevices.addEventListener('devicechange', fillMics);
  $('#voiceTry').onclick = () => { if (!V.on) $('#voiceTryText').value = ''; voice($('#voiceTry'), $('#voiceTryText')); }; // the same way a prompt is spoken, only into this box
  $('#micClean').onchange = () => { MIC.clean = $('#micClean').checked; };
  $('#micLevel').onchange = () => { MIC.level = $('#micLevel').checked; };
  $('#accPill').onclick = accMenu;
  $('#micBtn').onclick = () => voice($('#micBtn'), $('#prompt'));
  $('#cmdMic').onclick = () => voice($('#cmdMic'), $('#cmdInput'));
  $$('#usageRange button').forEach(b => b.onclick = () => { U.days = +b.dataset.d; $$('#usageRange button').forEach(x => x.classList.toggle('active', x === b)); drawUsage(); });
  $('#usagePop').onclick = () => window.open('/?popup=1#usage', 'bfusage', 'width=1180,height=820');
  $('#usageReset').onclick = async () => { if (confirm('Delete all usage history?')) { await api('/api/usage', { method: 'DELETE', body: {} }); drawUsage(); } };
  document.addEventListener('keydown', e => {
    if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 'a') { e.preventDefault(); cycleClaude(); }
    if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 't') { e.preventDefault(); newTab(); }
    if (e.ctrlKey && !e.shiftKey && e.key.toLowerCase() === 'm' && S.view === 'chat') { e.preventDefault(); $('#micBtn').click(); }
    if (e.altKey && /^[1-9]$/.test(e.key) && S.view === 'terminals') { const t = S.tabs[+e.key - 1]; if (t) { e.preventDefault(); switchTab(t.id); } }
  }, true);
  // PWA install
  let deferred = null;
  window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); deferred = e; $('#installBtn').hidden = false; });
  $('#installBtn').onclick = async () => { if (!deferred) return; deferred.prompt(); await deferred.userChoice; deferred = null; $('#installBtn').hidden = true; };
  if ('serviceWorker' in navigator && window.isSecureContext) navigator.serviceWorker.register('/sw.js').catch(() => {});
  if (new URLSearchParams(location.search).has('popup')) document.body.classList.add('popup');
}

const _go = go;
go = function (view) {
  if (!document.getElementById('view-' + view)) view = 'terminals';
  _go(view);
  if (view === 'accounts') renderAccounts();
  if (view === 'usage') loadUsage();
  if (view === 'studio') setTimeout(() => $('#stKey').focus(), 30);
};
const _start = start;
start = async function () {
  await _start();
  initChats();
  api('/api/accounts').then(r => { S.accounts = r.accounts; renderAccPill(); }).catch(() => {});
  const v = location.hash.slice(1);
  if (NEW_VIEWS.includes(v)) go(v);
};

window.BFv2 = { voice, V, C, openChat, syncChat, setText, switchTab, openMic };
inject(); bindLayout(); initStudio(); initMisc();
})();
