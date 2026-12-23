/* Chorus v4: quiet close, chat rename, push-to-talk voice hotkey, task board, command palette, snippets, agent-done notifications */
(() => {
'use strict';
const E = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fr = html => { const t = document.createElement('template'); t.innerHTML = html.trim(); return t.content; };
const SV = p => '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' + p + '</svg>';
const IC = {
  pen: SV('<path d="M4 20h4L19 9l-4-4L4 16z"/>'), play: SV('<path d="M7 5l12 7-12 7z"/>'), next: SV('<path d="M5 12h14M13 6l6 6-6 6"/>'), x: SV('<path d="M6 6l12 12M18 6L6 18"/>'),
  expand: SV('<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>'), mic: SV('<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>'),
  search: SV('<circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/>'), plus: SV('<path d="M12 5v14M5 12h14"/>'), check: SV('<path d="M5 12.5l4.5 4.5L19 7.5"/>'),
  bomb: SV('<circle cx="10" cy="14.5" r="6.5"/><path d="M14.6 9.9l1.6-1.6M16.2 8.3c.9-1.6 2.4-2.1 3.6-1.5M20.5 3.5v1.6M22 5.6h-1.5"/>')
};
const ago = ts => { const s = (Date.now() - ts) / 1000; return s < 60 ? 'now' : s < 3600 ? Math.floor(s / 60) + 'm' : s < 86400 ? Math.floor(s / 3600) + 'h' : Math.floor(s / 86400) + 'd'; };
const set = () => S.settings || {};
const V2 = () => window.BFv2 || {};

/* ── 1. settings: confirm-close, voice trigger, notifications ── */
const L = { get sendWord() { return localStorage.bfVoiceSendWord !== '0'; }, set sendWord(v) { localStorage.bfVoiceSendWord = v ? '1' : '0'; } }; // per-device voice prefs
function injectSettings() {
  const p = $('#v2Settings'); if (!p) return;
  p.querySelector('.row.end').before(fr(`
    <label class="toggle"><input type="checkbox" id="setConfirm"><span class="track"></span><span><b>Ask before closing a running terminal</b><br><span class="muted sm">Off: the ✕ closes right away, without a warning.</span></span></label>
    <label class="toggle"><input type="checkbox" id="setNotify"><span class="track"></span><span><b>Notify me when an agent is done</b><br><span class="muted sm">Desktop notification when a terminal goes quiet after working (while you are in another window or tab).</span></span></label>`));
  const vm = $('#voiceMore'), vb = fr(`
    <div class="field"><span>Voice trigger (hold to talk, tap to toggle)</span>
      <div class="hk-rec" id="hkRec"><kbd id="hkShow">Ctrl+Space</kbd><button type="button" class="btn sm" id="hkBtn">Change…</button><button type="button" class="btn ghost sm" id="hkReset">Reset</button></div>
      <span class="muted sm" id="hkHelp">Any combo (Ctrl / Alt / Shift + a key), a single F-key, or a mouse button such as the side buttons. Saved right away.</span></div>
    <label class="toggle"><input type="checkbox" id="setAutoSend"><span class="track"></span><span><b>Send after speaking</b><br><span class="muted sm">Presses Enter for you as soon as you stop talking.</span></span></label>
    <label class="toggle"><input type="checkbox" id="setSendWord"><span class="track"></span><span><b>Say “send it” to submit</b><br><span class="muted sm">End with “send it”, “send”, “senden” or “abschicken” and the prompt is sent without touching the keyboard.</span></span></label>`);
  if (vm) vm.append(vb); else p.querySelector('.row.end').before(vb); // voice has its own panel in Settings
  ($('#voicePanel') || p).after(fr(`<div class="panel" id="dcPanel">
      <h3>Discord</h3>
      <label class="toggle"><input type="checkbox" id="setDc"><span class="track"></span><span><b>Show Chorus in my Discord status</b><br><span class="muted sm">Friends see Chorus on your profile, with the card below.</span></span></label>
      <div class="dcc" id="dcCard">
        <div class="dcc-head"><b>What friends see</b><span class="dcc-live" id="dccLive"></span></div>
        <div class="dcp" aria-live="polite">
          <div class="dcp-k">Playing</div>
          <div class="dcp-row">
            <div class="dcp-img" id="dcpImg"><img src="/brand/app-128.png" alt=""><i class="dcp-dot"></i></div>
            <div class="dcp-txt"><b>Chorus</b><span id="dcpL1"></span><span id="dcpL2"></span><small id="dcpT"></small></div>
          </div>
          <div class="dcp-hover" id="dcpHover"></div>
        </div>
        <div class="dcc-styles" role="radiogroup" aria-label="Card style">
          <button type="button" role="radio" data-st="minimal"><i><svg viewBox="0 0 24 24"><path d="M5 12h14"/></svg></i><b>Minimal</b><small>just the vibe</small></button>
          <button type="button" role="radio" data-st="stats"><i><svg viewBox="0 0 24 24"><path d="M6 19V11M12 19V5M18 19v-5"/></svg></i><b>Stats</b><small>agents + tokens</small></button>
          <button type="button" role="radio" data-st="detailed"><i><svg viewBox="0 0 24 24"><path d="M5 7h14M5 12h14M5 17h9"/></svg></i><b>Detailed</b><small>agents + tools</small></button>
          <button type="button" role="radio" data-st="name"><i><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="6"/></svg></i><b>Just Chorus</b><small>only the name</small></button>
          <button type="button" role="radio" data-st="custom"><i><svg viewBox="0 0 24 24"><path d="M4 20h4L19 9l-4-4L4 16v4zM13.5 6.5l4 4"/></svg></i><b>Custom</b><small>pick each line</small></button>
        </div>
        <div class="dcc-pick">
          <label><span>Line 1</span><select data-k="line1"></select></label>
          <label><span>Line 2</span><select data-k="line2"></select></label>
          <label><span>On hover</span><select data-k="hover"></select></label>
          <label><span>Timer</span><select data-k="timer"><option value="app">Since Chorus started</option><option value="agents">Since the first agent started</option><option value="off">No timer</option></select></label>
          <label class="dcc-party"><input type="checkbox" data-k="party"><span>Show “(1 of 58)” after line 2 while agents work</span></label>
        </div>
        <p class="muted sm">Changes save on their own; Discord updates within about 15 seconds. Folder names, prompts and output are never sent.</p>
      </div>
      <label class="field"><span>Discord Application ID</span><input id="setDcId" inputmode="numeric" placeholder="e.g. 1234567890123456789" spellcheck="false" autocomplete="off"></label>
      <p class="muted sm" id="dcHelp">One-time setup: open <a href="https://discord.com/developers/applications" target="_blank" rel="noopener">discord.com/developers/applications</a>, click <b>New Application</b>, name it <b>Chorus</b>, and paste its <b>Application ID</b> here. Optional: under Rich Presence → Art Assets, upload the icon with the name <b>chorus</b>.</p>
      <div class="row end"><span class="muted sm" id="dcState"></span><button class="btn primary sm" id="saveDc">Save</button></div>
    </div>`));
  $('#saveDc').onclick = async () => {
    const id = $('#setDcId').value.trim(); if (id && !/^\d{15,22}$/.test(id)) return toast('The Application ID is a number with 17 to 20 digits', 'bad');
    try { const r = await api('/api/settings', { method: 'PUT', body: { discordPresence: $('#setDc').checked, discordClientId: id } }); S.settings = r.settings; toast('Saved', 'ok'); }
    catch (e) { return toast(e.message, 'bad'); }
    setTimeout(dcState, 1200);
  };
  dcCardWire();
  $('#hkBtn').onclick = recordHK;
  $('#hkReset').onclick = () => saveHK('Ctrl+Space');
  $('#setSendWord').onchange = () => { L.sendWord = $('#setSendWord').checked; };
  $('#setAutoSend').onchange = async () => { // the Voice panel has no Save button
    try { const r = await api('/api/settings', { method: 'PUT', body: { voiceAutoSend: $('#setAutoSend').checked } }); S.settings = r.settings; }
    catch (e) { toast(e.message, 'bad'); }
  };
  const _save = $('#saveV2').onclick;
  $('#saveV2').onclick = async () => {
    try { const r = await api('/api/settings', { method: 'PUT', body: { confirmClose: $('#setConfirm').checked, notifyDone: $('#setNotify').checked, voiceAutoSend: $('#setAutoSend').checked } }); S.settings = r.settings; }
    catch (e) { return toast(e.message, 'bad'); }
    if ($('#setNotify').checked && window.Notification && Notification.permission === 'default') Notification.requestPermission();
    if (_save) _save();
    hint();
  };
}
function fillSettings() {
  if (!$('#setConfirm')) return; const s = set();
  $('#setConfirm').checked = !!s.confirmClose; $('#setNotify').checked = s.notifyDone !== false;
  $('#setAutoSend').checked = !!s.voiceAutoSend; $('#setSendWord').checked = L.sendWord; hint();
  if ($('#setDc')) { $('#setDc').checked = s.discordPresence !== false; $('#setDcId').value = s.discordClientId || ''; dcState(); dcCardFill(s.discordCard); }
}
/* The Discord card editor: a style (or your own pick per line), a Discord-like preview drawn from /api/discord/preview, saved as you go. */
const DCC_STATS = [['activity', 'What you’re doing'], ['agents', 'Agents · working'], ['working', 'Only who’s working'], ['tools', 'Which tools (Claude Code + Codex)'], ['tokens', 'Tokens today'], ['cost', 'Token value today ($)'], ['messages', 'Messages today'], ['version', 'Chorus version'], ['none', 'Nothing']];
const DCC = { card: null, t: 0, poll: 0, act: null, at: 0 };
function dcCardWire() {
  const box = $('#dcCard'); if (!box || box.dataset.wired) return; box.dataset.wired = '1';
  box.querySelectorAll('select[data-k]').forEach(sel => { if (sel.dataset.k !== 'timer') sel.innerHTML = DCC_STATS.map(([v, l]) => `<option value="${v}">${l}</option>`).join(''); });
  box.querySelectorAll('.dcc-styles button').forEach(b => b.onclick = () => dcCardSet({ style: b.dataset.st }));
  box.querySelectorAll('[data-k]').forEach(el => el.onchange = () => { // touching a line makes it your own style, starting from what shows now
    const c = { ...DCC.card, style: 'custom' }; c[el.dataset.k] = el.type === 'checkbox' ? el.checked : el.value; dcCardSet(c);
  });
  const hov = $('#dcpImg'); hov.onmouseenter = hov.onfocus = () => $('#dcpHover').classList.add('on'); hov.onmouseleave = hov.onblur = () => $('#dcpHover').classList.remove('on');
  // keep the preview live while Settings is open (agents start and stop, tokens grow)
  DCC.poll = setInterval(() => { if (box.offsetParent) dcPreview(); }, 4000);
  setInterval(dcTimer, 1000);
}
function dcCardFill(c) { if (!$('#dcCard')) return; dcCardWire(); dcPreview(c || { style: 'stats' }); }
function dcCardSet(c) {
  dcPreview(c);
  clearTimeout(DCC.t);
  DCC.t = setTimeout(async () => { try { const r = await api('/api/settings', { method: 'PUT', body: { discordCard: DCC.card } }); S.settings = r.settings; } catch (e) { toast(e.message, 'bad'); } }, 350);
}
async function dcPreview(c) {
  const n = DCC.n = (DCC.n || 0) + 1; if (c) DCC.card = c; // a poll sends your current choice, so it never undoes one that is still being saved
  let d; try { d = await api('/api/discord/preview', { method: 'POST', body: { card: DCC.card || undefined } }); } catch { return; }
  if (n !== DCC.n) return; // a newer choice is on its way
  DCC.card = d.card; DCC.act = d.activity; DCC.at = Date.now();
  const box = $('#dcCard'); if (!box) return;
  box.querySelectorAll('.dcc-styles button').forEach(b => { const on = b.dataset.st === d.card.style; b.classList.toggle('on', on); b.setAttribute('aria-checked', on); });
  box.querySelectorAll('[data-k]').forEach(el => { const v = d.card[el.dataset.k]; if (el.type === 'checkbox') el.checked = !!v; else el.value = v; });
  box.classList.toggle('custom', d.card.style === 'custom');
  const a = d.activity || {};
  $('#dcpL1').textContent = a.details || ''; $('#dcpL1').hidden = !a.details;
  $('#dcpL2').textContent = (a.state || '') + (a.party ? ` (${a.party.size[0]} of ${a.party.size[1]})` : ''); $('#dcpL2').hidden = !a.state;
  $('#dcpHover').textContent = (a.assets && a.assets.large_text) || '';
  $('#dccLive').textContent = !d.enabled ? 'Off' : !d.hasId ? 'Preview · add an Application ID below' : d.connected ? '● Live on Discord' : 'Preview · Discord isn’t open';
  $('#dccLive').className = 'dcc-live' + (d.enabled && d.connected ? ' ok' : '');
  dcTimer();
}
function dcTimer() {
  const el = $('#dcpT'); if (!el || !DCC.act) return;
  const st = DCC.act.timestamps && DCC.act.timestamps.start; el.hidden = !st; if (!st) return;
  const s = Math.max(0, Math.floor((Date.now() - st) / 1000)), h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, sec = s % 60;
  el.textContent = (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(sec).padStart(2, '0') + ' elapsed';
}
async function dcState() {
  const el = $('#dcState'); if (!el) return;
  let d; try { d = await api('/api/discord'); } catch { el.textContent = 'Restart Chorus once to switch this on.'; return; }
  el.textContent = !d.enabled ? 'Off' : !d.hasId ? 'Waiting for an Application ID' : d.connected ? 'Connected' + (d.user ? ' as ' + d.user : '') + ' · ' + d.activity.details : (d.error || 'Connecting to Discord…');
  el.style.color = d.connected ? 'var(--green)' : '';
}
const _ls = loadSettings;
loadSettings = async function () { await _ls.apply(this, arguments); fillSettings(); };

/* ── 2. chat rename ── */
function injectChatName() {
  const t = $('#view-chat .topbar .title'); if (!t) return;
  t.querySelector('.muted').replaceWith(fr(`<button class="chat-name" id="chatName" title="Rename chat"><span id="chatNameT">New chat</span><i>${IC.pen}</i></button>`));
  $('#chatName').onclick = renameChat;
  const log = $('#chatLog'); let tm; new MutationObserver(() => { clearTimeout(tm); tm = setTimeout(refreshChatName, 700); }).observe(log, { childList: true });
  $('#newChat').addEventListener('click', () => setTimeout(() => { $('#chatNameT').textContent = 'New chat'; }, 50));
}
async function refreshChatName() {
  const C = V2().C; if (!C || !$('#chatNameT')) return;
  try { const r = await api('/api/chats/' + C.id); $('#chatNameT').textContent = r.chat.title || 'New chat'; } catch { $('#chatNameT').textContent = 'New chat'; }
}
async function renameChat(id, current) {
  const C = V2().C; id = typeof id === 'string' ? id : C.id;
  if (id === C.id && $('#chatName') && !current) {
    const b = $('#chatName'), old = $('#chatNameT').textContent;
    const inp = document.createElement('input'); inp.className = 'chat-name-in'; inp.value = old === 'New chat' ? '' : old; inp.placeholder = 'Chat name'; inp.maxLength = 70;
    b.replaceWith(inp); inp.focus(); inp.select();
    let done = false;
    const fin = async ok => { if (done) return; done = true; inp.replaceWith(b); const v = inp.value.trim(); if (ok && v && v !== old) await doRename(id, v); };
    inp.onkeydown = e => { if (e.key === 'Enter') fin(true); if (e.key === 'Escape') fin(false); };
    inp.onblur = () => fin(true);
    return;
  }
  const v = await editName(null, { value: current || '', max: 70, label: 'Chat name' }); if (v) await doRename(id, v);
}
async function doRename(id, v) {
  const C = V2().C;
  try {
    try { await api('/api/chats/' + id, { method: 'PATCH', body: { title: v } }); }
    catch (e) { if (id !== C.id) throw e; await V2().syncChat(); await api('/api/chats/' + id, { method: 'PUT', body: { messages: C.messages || [], title: v } }); await api('/api/chats/' + id, { method: 'PATCH', body: { title: v } }); }
    if (id === C.id && $('#chatNameT')) $('#chatNameT').textContent = v;
    toast('Chat renamed', 'ok'); return true;
  } catch (e) { toast(e.message, 'bad'); return false; }
}
async function chatsMenu(anchor) {
  const r = await api('/api/chats').catch(() => ({ chats: [] }));
  if (!r.chats.length) return toast('No saved chats yet');
  return r.chats;
}

/* ── 3. voice: your own key combo or mouse button, push-to-talk, works in every view ── */
const VK = { down: 0, holding: false, target: null, cancelled: false, active: false, rec: false };
const MB = { 0: 'Mouse1', 1: 'Mouse3', 2: 'Mouse2', 3: 'Mouse4', 4: 'Mouse5' }; // left, middle, right, back, forward
const ALONE = /^(F\d+|Pause|ScrollLock|Insert|ContextMenu|Numpad\w+|Mouse[345])$/; // fine without Ctrl/Alt/Shift
const TAKEN = /^Ctrl\+(C|V|X|Z|A|K)$/;
function hk() { return set().voiceHotkey || 'Ctrl+Space'; }
function parseHK() {
  const parts = hk().split('+'), key = parts.pop();
  return { key, ctrl: parts.includes('Ctrl'), shift: parts.includes('Shift'), alt: parts.includes('Alt'), mouse: /^Mouse\d$/.test(key), code: /^[A-Z]$/i.test(key) ? 'Key' + key.toUpperCase() : /^\d$/.test(key) ? 'Digit' + key : key };
}
const modsOf = e => (e.ctrlKey || e.metaKey ? 'Ctrl+' : '') + (e.altKey ? 'Alt+' : '') + (e.shiftKey ? 'Shift+' : '');
const modsOk = (e, h) => !!(e.ctrlKey || e.metaKey) === h.ctrl && e.shiftKey === h.shift && e.altKey === h.alt;
function hint() {
  const k = hk(); $$('.v4-hk').forEach(x => x.textContent = k);
  if ($('#hkShow') && !VK.rec) $('#hkShow').textContent = k;
  const mb = $('#micBtn'); if (mb) mb.title = 'Voice input (' + k + ')';
  $$('.v4-pmic').forEach(b => b.title = 'Speak to this terminal (' + k + ')');
}
async function saveHK(v) {
  try { const r = await api('/api/settings', { method: 'PUT', body: { voiceHotkey: v } }); S.settings = r.settings; if (hk() !== v) throw new Error('That trigger can’t be saved'); toast('Voice trigger: ' + v, 'ok'); }
  catch (e) { toast(e.message, 'bad'); }
  hint();
}
function recordHK() {
  if (VK.rec) return; VK.rec = true;
  const show = $('#hkShow'), box = $('#hkRec'), help = $('#hkHelp'), helpT = help.textContent;
  show.textContent = 'Press keys or a mouse button…'; box.classList.add('on'); $('#hkBtn').blur();
  const done = v => { VK.rec = false; box.classList.remove('on'); help.textContent = helpT; help.classList.remove('warn'); window.removeEventListener('keydown', kd, true); window.removeEventListener('mousedown', md, true); if (v) saveHK(v); else hint(); };
  const warn = t => { help.textContent = t; help.classList.add('warn'); };
  const kd = e => {
    e.preventDefault(); e.stopPropagation();
    if (e.key === 'Escape') return done(null);
    if (['Control', 'Shift', 'Alt', 'Meta', 'AltGraph'].includes(e.key)) { show.textContent = modsOf(e) + '…'; return; }
    const tok = e.code.replace(/^Key|^Digit/, ''), v = modsOf(e) + tok;
    if (!/^[A-Za-z0-9]+$/.test(tok)) return warn('That key can’t be used. Try another one.');
    if (!modsOf(e) && !ALONE.test(tok)) return warn('“' + tok + '” alone would block typing. Hold Ctrl, Alt or Shift with it, or use an F-key or a mouse side button.');
    if (TAKEN.test(v)) return warn(v + ' is already used for something else. Pick another combo.');
    done(v);
  };
  const md = e => {
    const v = modsOf(e) + MB[e.button];
    if (!MB[e.button] || !ALONE.test(MB[e.button]) && !modsOf(e)) { if (e.button === 0 && !e.target.closest('#hkRec')) done(null); return; } // a plain click elsewhere cancels
    e.preventDefault(); e.stopPropagation(); done(v);
  };
  window.addEventListener('keydown', kd, true); window.addEventListener('mousedown', md, true);
}
function injectVoice() {
  // Chorus Voice: a quiet panel. The wave follows the real microphone level (--mic, set by v2.js), the words appear once you stop.
  const wave = Array.from({ length: 36 }, (_, i) => `<i style="--k:${(0.35 + 0.65 * Math.sin(Math.PI * (i + 0.5) / 36) * (0.7 + 0.3 * Math.sin(i * 2.3))).toFixed(2)};--d:${(i * 73 % 360) / 360}"></i>`).join('');
  document.body.append(fr(`<div class="v4-voice cv" id="v4Voice" hidden>
    <div class="cv-head"><span class="cv-brand">Chorus Voice</span><span class="cv-time" id="cvTime">0:00</span></div>
    <div class="cv-to"><span class="v4-vtitle" id="v4VTitle">Listening…</span><span class="v7-to" id="v4VTo"></span></div>
    <div class="cv-main"><button type="button" class="v4-orb" id="v4Orb" title="Stop and insert" aria-label="Stop and insert"><span class="cv-stop"></span><span class="v4-ring"></span></button><div class="cv-wave" aria-hidden="true">${wave}</div><span class="cv-busy">Writing it down…</span></div>
    <textarea id="v4VText" rows="2" placeholder="Speak now" readonly></textarea>
    <div class="v4-vhint"><span id="v4VHint">Release to insert</span><span id="v4VSend"></span> · <kbd>Esc</kbd> cancel</div></div>`));
  $('#v4Orb').onclick = () => stopVoice();
  const cm = $('#cmdline'); if (cm) cm.setAttribute('data-hk', '');
  // the always-visible mic: sidebar card on desktop, floating button on phones
  const foot = $('.side-foot');
  if (foot) foot.before(fr(`<button class="v6-talk" id="v6Talk" type="button"><span class="v6-talk-orb">${IC.mic}</span><span class="v6-talk-t"><b id="v6TalkT">Chorus Voice</b><small id="v6TalkS">to the active agent</small></span><kbd class="v4-hk">Ctrl+Space</kbd></button>`));
  document.body.append(fr(`<button class="v6-fab" id="v6Fab" type="button" aria-label="Speak a prompt">${IC.mic}</button>`));
  for (const b of [$('#v6Talk'), $('#v6Fab')]) if (b) { b.onmousedown = e => e.preventDefault(); b.onclick = () => toggleVoice(); } // keep focus where it is, so dictation lands there
  setInterval(talkCard, 800);

  const press = () => { if (VK.active) return stopVoice(); VK.down = Date.now(); VK.holding = true; startVoice(); };
  const release = () => {
    VK.holding = false;
    if (Date.now() - VK.down > 450) stopVoice(); // held = push-to-talk; quick tap = keeps listening until next tap
    else $('#v4VHint').textContent = 'Press ' + hk() + ' again to insert';
  };
  window.addEventListener('keydown', e => {
    if (VK.rec) return;
    if (VK.active && e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); VK.cancelled = true; stopVoice(); return; }
    const h = parseHK(); if (h.mouse || e.code !== h.code || !modsOk(e, h)) return;
    e.preventDefault(); e.stopPropagation();
    if (!e.repeat) press();
  }, true);
  window.addEventListener('keyup', e => {
    if (!VK.holding) return; const h = parseHK(); if (h.mouse) return;
    if (e.code !== h.code && !['Control', 'Meta', 'Alt', 'Shift'].includes(e.key)) return;
    e.preventDefault(); e.stopPropagation(); release();
  }, true);
  const isBtn = e => { const h = parseHK(); return h.mouse && MB[e.button] === h.key && (e.type !== 'mousedown' || modsOk(e, h)); };
  window.addEventListener('mousedown', e => { if (VK.rec || !isBtn(e)) return; e.preventDefault(); e.stopPropagation(); press(); }, true);
  window.addEventListener('mouseup', e => { if (!isBtn(e)) return; e.preventDefault(); e.stopPropagation(); if (VK.holding) release(); }, true); // also stops back/forward navigation on side buttons
  for (const t of ['auxclick', 'contextmenu']) window.addEventListener(t, e => { if (isBtn(e)) { e.preventDefault(); e.stopPropagation(); } }, true);
}
function pickTarget() {
  const a = document.activeElement, term =id => { const p = S.panes.get(id); return p ? { kind: 'term', id, name: p.meta.name } : null; };
  if (a && /^(INPUT|TEXTAREA)$/.test(a.tagName) && !a.classList.contains('xterm-helper-textarea') && a.id !== 'v4VText' && !a.readOnly && !/^(checkbox|radio|range|color|file|password)$/.test(a.type)) return { kind: 'field', el: a };
  if (S.view === 'chat') return { kind: 'field', el: $('#prompt') };
  return (S.active && term(S.active)) || { kind: 'field', el: $('#prompt'), go: 'chat' };
}
// who gets the words: with several agents open, the name alone is not enough, so the folder (and the tab, if it is another one) goes with it
function where(tg) {
  if (!tg) return null;
  if (tg.kind !== 'term') return tg.el.id === 'cmdInput' && S.active ? where({ kind: 'term', id: S.active }) : { name: tg.el.id === 'prompt' ? 'Chat' : 'this field' };
  const p = S.panes.get(tg.id); if (!p) return { term: true, name: tg.name || 'terminal' };
  const pr = presetOf(p.meta.preset), tabs = S.tabs || [], tab = tabs.find(t => t.id === p.meta.tab) || tabs[0];
  return { term: true, name: p.meta.name, glyph: pr.glyph, color: pr.color, pr, dir: String(p.meta.cwd || '').replace(/[\\/]+$/, '').split(/[\\/]/).pop(), tab: tab && tabs.length > 1 && (tab.id !== S.tab || S.view !== 'terminals') ? tab.name : '' };
}
const targetLabel = tg => { const w = where(tg); return !w ? 'nothing selected' : w.term ? 'to ' + w.name + (w.dir ? ' · ' + w.dir : '') : 'into ' + w.name; };
function talkCard() {
  const c = $('#v6Talk'); if (!c) return;
  const st = V2().V && V2().V.st, getting = st && st.state === 'downloading';
  c.classList.toggle('rec', VK.active); $('#v6Fab').classList.toggle('rec', VK.active);
  $('#v6TalkT').textContent = VK.active ? 'Listening…' : getting ? 'Setting up Chorus Voice' : 'Chorus Voice';
  const s = VK.active ? 'click to finish' : getting ? Math.round(st.progress * 100) + '% of the speech model' : targetLabel(pickTarget());
  $('#v6TalkS').textContent = s; c.title = VK.active || getting ? '' : 'Your voice goes ' + s;
}
function toggleVoice(tg) { if (VK.active) stopVoice(); else startVoice(tg); }
async function startVoice(given) {
  const v = V2(); if (!v.voice) return toast('Voice not available', 'bad');
  if (v.V.on) return;
  const tg = given && given.kind ? given : pickTarget();
  if (!tg) return toast('Nothing to speak to yet', 'bad');
  if (tg.go) go(tg.go);
  VK.target = tg; VK.cancelled = false; VK.active = true;
  const box = $('#v4Voice'), ta = $('#v4VText'); ta.value = '';
  const w = where(tg);
  $('#v4VTitle').textContent = w.term ? 'Speaking to' : 'Dictating into';
  $('#v4VTo').innerHTML = (w.pr ? toolBadgeHtml(w.pr) : '') + '<b>' + E(w.name) + '</b>' + [w.dir, w.tab].filter(Boolean).map(x => '<small>' + E(x) + '</small>').join('');
  $('#v4VHint').textContent = VK.holding ? 'Release to insert' : 'Click the mic or press ' + hk() + ' to insert';
  $('#v4VSend').textContent = L.sendWord && !(tg.enter || set().voiceAutoSend) ? ' · say “send it” to submit' : '';
  $('#cvTime').textContent = '0:00';
  box.hidden = false; requestAnimationFrame(() => box.classList.add('on'));
  const orb = $('#v4Orb'); orb.classList.remove('busy');
  const el = tg.kind === 'field' ? tg.el : ta;
  if (tg.kind === 'field') { VK.base = el.value; const sync = () => { ta.value = el.value.slice(VK.base.length).trim() || ''; ta.scrollTop = ta.scrollHeight; }; VK.sync = setInterval(sync, 120); }
  if (tg.kind === 'term') { const p = S.panes.get(tg.id); if (p) { VK.pane = p.el; p.el.classList.add('v6-rec'); } }
  talkCard();
  await v.voice(orb, el);
  if (!v.V.on) return closeVoice(); // failed to start
  VK.t0 = Date.now();
  VK.watch = setInterval(() => { if (!v.V.on) return finishVoice(); if (tg.kind === 'term') ta.scrollTop = ta.scrollHeight; const s = (Date.now() - VK.t0) / 1000 | 0; $('#cvTime').textContent = (s / 60 | 0) + ':' + String(s % 60).padStart(2, '0'); }, 120);
}
function stopVoice() {
  const v = V2(), on = v.V && v.V.on;
  $('#v4VHint').textContent = VK.cancelled ? 'Cancelled' : 'Finishing…'; $('#v4VSend').textContent = '';
  if (on && VK.cancelled && v.V.cancel) v.V.cancel(); else if (on && v.V.stop) v.V.stop(); else finishVoice();
}
const SEND_RE = /(?:^|[\s,.;:!?])(send it|send|senden|abschicken|absenden)[.!]?\s*$/i;
function finishVoice() {
  clearInterval(VK.watch); clearInterval(VK.sync);
  const tg = VK.target; if (!tg) return closeVoice();
  let text = (tg.kind === 'term' ? $('#v4VText').value : tg.el.value.slice((VK.base || '').length)).trim();
  let enter = !!(tg.enter || set().voiceAutoSend);
  if (L.sendWord && SEND_RE.test(text)) { text = text.replace(SEND_RE, '').replace(/[\s,;:]+$/, ''); enter = true; if (tg.kind === 'field') V2().setText(tg.el, (VK.base ? VK.base.replace(/\s*$/, ' ') : '') + text); }
  if (VK.cancelled) { if (tg.kind === 'field') V2().setText(tg.el, VK.base); }
  else if (text || enter && tg.kind === 'field' && tg.el.value.trim()) {
    if (tg.kind === 'term') { send({ t: 'input', id: tg.id, d: text }); if (enter) setTimeout(() => send({ t: 'input', id: tg.id, d: '\r' }), 60); const p = S.panes.get(tg.id); if (p && p.term && S.view === 'terminals') p.term.focus(); }
    else { tg.el.focus(); if (enter) { const f = tg.el.closest('form'); if (f) f.requestSubmit ? f.requestSubmit() : f.submit(); else tg.el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true })); } }
  }
  closeVoice();
}
function closeVoice() { clearInterval(VK.watch); clearInterval(VK.sync); VK.active = false; VK.target = null; if (VK.pane) { VK.pane.classList.remove('v6-rec'); VK.pane = null; } const b = $('#v4Voice'); b.classList.remove('on'); setTimeout(() => { if (!VK.active) b.hidden = true; }, 250); talkCard(); }
// a mic on every terminal: click it and talk to that agent
function paneMics() {
  for (const p of S.panes.values()) {
    if (p._v4mic || !p.statusEl) continue; p._v4mic = true;
    const b = document.createElement('button'); b.className = 'icon-btn v4-pmic'; b.title = 'Speak to this terminal (' + hk() + ')'; b.setAttribute('aria-label', 'Speak to this terminal'); b.innerHTML = IC.mic;
    b.onmousedown = e => e.stopPropagation();
    b.onclick = e => { e.stopPropagation(); setActive(p.meta.id); toggleVoice({ kind: 'term', id: p.meta.id, name: p.meta.name }); };
    p.statusEl.after(b);
  }
}
setInterval(paneMics, 900);

/* ── 4. task board in the dashboard ── */
const COLS = [['todo', 'To do', '#8E8E93'], ['progress', 'In progress', '#D4D4D8'], ['review', 'Review', '#FF9F0A'], ['done', 'Done', '#30D158']];
const T = { tasks: [], snippets: [], tab: localStorage.bfInsTab || 'usage', board: false, drag: null };
async function loadTasks() { try { const r = await api('/api/tasks'); T.tasks = r.tasks; T.snippets = r.snippets; renderTasks(); } catch {} }
function injectTasks() {
  const ins = $('#insights'); if (!ins) return setTimeout(injectTasks, 200);
  if ($('#insTabs')) return;
  $('#insBody').before(fr(`<div class="ins-tabs" id="insTabs" role="tablist"><button data-t="usage">Usage</button><button data-t="tasks">Tasks <b id="taskCount"></b></button><span class="ins-tab-pill"></span></div>`));
  $('#insBody').after(fr(`<div class="ins-scroll tasks-wrap" id="insTasks" hidden></div>`));
  $('#insTabs').onclick = e => { const b = e.target.closest('button[data-t]'); if (b) setInsTab(b.dataset.t); }; // dashweb.js adds its tab later
  document.body.append(fr(`<div class="v4-modal" id="boardModal" hidden><div class="v4-board-card"><div class="v4-board-h"><div><span class="ins-eyebrow">Workspace</span><h3>Task board</h3></div><span class="spacer"></span><button class="icon-btn" id="boardClose" title="Close (Esc)">${IC.x}</button></div><div class="tasks-wrap board" id="boardBody"></div></div></div>`));
  $('#boardClose').onclick = () => openBoard(false);
  $('#boardModal').onclick = e => { if (e.target.id === 'boardModal') openBoard(false); };
  for (const box of [$('#insTasks'), $('#boardBody')]) bindBoard(box);
  setInsTab(T.tab);
  loadTasks();
}
function setInsTab(t) {
  T.tab = localStorage.bfInsTab = t;
  $$('#insTabs button').forEach(b => b.classList.toggle('on', b.dataset.t === t));
  $('#insTabs').dataset.on = t;
  $('#insBody').hidden = t !== 'usage'; $('#insTasks').hidden = t !== 'tasks';
  const f = $('#insFoot'); if (f) f.hidden = t !== 'usage';
  if (t === 'tasks') renderTasks();
}
function openBoard(on) { T.board = on; $('#boardModal').hidden = !on; if (on) { renderTasks(); setTimeout(() => $('#boardBody .t-add input').focus(), 50); } }
function cardHtml(t) {
  const p = t.term && S.panes.get(t.term);
  return `<div class="t-card p-${t.priority}${t.status === 'done' ? ' is-done' : ''}" draggable="true" data-id="${t.id}">
    <div class="t-title" title="Double-click to edit">${E(t.title)}</div>
    ${t.notes ? `<div class="t-notes">${E(t.notes)}</div>` : ''}
    <div class="t-meta">${window.BFBomb ? BFBomb.chip(t.id) : ''}${t.priority === 'high' ? '<span class="t-prio">High</span>' : ''}${t.termName ? `<span class="t-term${p ? ' live' : ''}">${E(t.termName)}</span>` : ''}<span class="t-age">${ago(t.updated || t.created)}</span>
      <span class="t-act">${t.status !== 'done' ? `<button data-a="timer" title="Timer (a bomb that burns down)">${IC.bomb}</button><button data-a="run" title="Send to the active agent">${IC.play}</button><button data-a="next" title="Move to next column">${t.status === 'review' ? IC.check : IC.next}</button>` : ''}<button data-a="edit" title="Edit">${IC.pen}</button><button data-a="del" title="Delete">${IC.x}</button></span></div></div>`;
}
function renderTasks() {
  const open = T.tasks.filter(t => t.status !== 'done').length;
  const c = $('#taskCount'); if (c) c.textContent = open || '';
  const sorted = [...T.tasks].sort((a, b) => (a.order || 0) - (b.order || 0));
  const html = board => `<form class="t-add"><input placeholder="Add a task…  (! = high priority)" maxlength="200"><button class="icon-btn" title="Add">${IC.plus}</button>${board ? '' : `<button type="button" class="icon-btn" data-a="board" title="Open full board">${IC.expand}</button>`}</form>
    <div class="t-cols">${COLS.map(([k, n, col]) => { const list = sorted.filter(t => t.status === k);
      return `<section class="t-col" data-s="${k}" style="--c:${col}"><header><i></i><b>${n}</b><span>${list.length}</span>${k === 'done' && list.length ? '<button class="t-clear" data-a="clear">Clear</button>' : ''}</header>
      <div class="t-list" data-s="${k}">${list.map(cardHtml).join('') || `<div class="t-empty">${k === 'todo' ? 'Nothing to do. Add a task above.' : 'Drop tasks here'}</div>`}</div></section>`; }).join('')}</div>`;
  const side = $('#insTasks'); if (side && !side.hidden) side.innerHTML = html(false);
  if (T.board) $('#boardBody').innerHTML = html(true);
}
const task = id => T.tasks.find(t => t.id === id);
const patch = (id, body) => api('/api/tasks/' + id, { method: 'PATCH', body }).catch(e => toast(e.message, 'bad'));
const NEXT = { todo: 'progress', progress: 'review', review: 'done' };
function runTask(t) {
  const p = S.active && S.panes.get(S.active);
  if (!p) return toast('Open or select an agent terminal first', 'bad');
  const text = t.title + (t.notes ? '\n\n' + t.notes : '');
  send({ t: 'input', id: p.meta.id, d: text.replace(/\n/g, '\r') === text ? text : text });
  setTimeout(() => send({ t: 'input', id: p.meta.id, d: '\r' }), 80);
  patch(t.id, { status: 'progress', term: p.meta.id, termName: p.meta.name });
  toast('Sent to ' + p.meta.name, 'ok');
  if (T.board) openBoard(false);
  if (S.view !== 'terminals') go('terminals');
}
function bindBoard(box) {
  box.addEventListener('submit', async e => {
    e.preventDefault(); const inp = e.target.querySelector('input'); let v = inp.value.trim(); if (!v) return;
    const high = /^!|!$/.test(v); v = v.replace(/^!\s*|\s*!$/g, '');
    inp.value = ''; try { await api('/api/tasks', { method: 'POST', body: { title: v, priority: high ? 'high' : 'normal' } }); } catch (err) { toast(err.message, 'bad'); }
    inp.focus();
  });
  box.addEventListener('click', async e => {
    const b = e.target.closest('[data-a]'); if (!b) return;
    const a = b.dataset.a, card = b.closest('.t-card'), t = card && task(card.dataset.id);
    if (a === 'board') return openBoard(true);
    if (a === 'clear') return api('/api/tasks/clear-done', { method: 'POST', body: {} });
    if (!t) return;
    if (a === 'timer' && window.BFBomb) return BFBomb.pick(b, t); // public/bomb.js
    if (a === 'run') runTask(t);
    if (a === 'next') patch(t.id, { status: NEXT[t.status] });
    if (a === 'del') { await api('/api/tasks/' + t.id, { method: 'DELETE', body: {} }); toast('Task deleted'); }
    if (a === 'edit') editTask(card, t);
  });
  box.addEventListener('dblclick', e => { const c = e.target.closest('.t-card'); if (c) editTask(c, task(c.dataset.id)); });
  box.addEventListener('dragstart', e => { const c = e.target.closest('.t-card'); if (!c) return; T.drag = c.dataset.id; c.classList.add('dragging'); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/bf-task', c.dataset.id); });
  box.addEventListener('dragend', e => { const c = e.target.closest('.t-card'); if (c) c.classList.remove('dragging'); $$('.t-list.over').forEach(x => x.classList.remove('over')); });
  box.addEventListener('dragover', e => {
    const l = e.target.closest('.t-list'); if (!l || !T.drag) return; e.preventDefault();
    $$('.t-list.over').forEach(x => x !== l && x.classList.remove('over')); l.classList.add('over');
    const dragging = box.querySelector('.t-card.dragging'); if (!dragging) return;
    const after = [...l.querySelectorAll('.t-card:not(.dragging)')].find(c => { const r = c.getBoundingClientRect(); return e.clientY < r.top + r.height / 2; });
    const empty = l.querySelector('.t-empty'); if (empty) empty.remove();
    if (after) l.insertBefore(dragging, after); else l.appendChild(dragging);
  });
  box.addEventListener('drop', e => {
    const l = e.target.closest('.t-list'); if (!l || !T.drag) return; e.preventDefault(); l.classList.remove('over');
    const ids = [...l.querySelectorAll('.t-card')].map(c => c.dataset.id); const s = l.dataset.s; T.drag = null;
    const t = task(ids.find(Boolean)); ids.forEach((id, i) => { const x = task(id); if (x) { x.order = i; x.status = s; } });
    api('/api/tasks/order', { method: 'POST', body: { ids, status: s } }).catch(err => toast(err.message, 'bad'));
  });
}
function editTask(card, t) {
  if (!t || card.querySelector('.t-edit')) return;
  card.draggable = false;
  card.innerHTML = `<form class="t-edit"><input name="title" value="${E(t.title)}" maxlength="200"><textarea name="notes" rows="3" placeholder="Notes / details for the agent">${E(t.notes)}</textarea>
    <div class="t-edit-row"><select name="priority">${['low', 'normal', 'high'].map(p => `<option value="${p}"${p === t.priority ? ' selected' : ''}>${p[0].toUpperCase() + p.slice(1)} priority</option>`).join('')}</select><span class="spacer"></span><button type="button" class="btn ghost sm" data-cancel>Cancel</button><button class="btn primary sm">Save</button></div></form>`;
  const f = card.querySelector('form'); f.title.focus(); f.title.select();
  f.onsubmit = async e => { e.preventDefault(); e.stopPropagation(); if (!f.title.value.trim()) return; await patch(t.id, { title: f.title.value, notes: f.notes.value, priority: f.priority.value }); };
  f.querySelector('[data-cancel]').onclick = e => { e.stopPropagation(); renderTasks(); };
  f.onkeydown = e => { if (e.key === 'Escape') { e.stopPropagation(); renderTasks(); } if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) f.requestSubmit(); };
}

/* ── 5. agent-done notifications + tasks follow terminals ── */
const ACT = new Map(); // id -> {first, last, bytes, notified}
function trackOut(id, d) {
  const now = Date.now(); let a = ACT.get(id);
  if (!a || now - a.last > 8000) a = { first: now, last: now, bytes: 0 };
  a.last = now; a.bytes += d.length; ACT.set(id, a);
}
setInterval(() => {
  const now = Date.now();
  for (const [id, a] of ACT) {
    if (now - a.last < 6000) continue;
    ACT.delete(id);
    if (now - a.first < 9000 || a.bytes < 1500) continue; // short bursts (typing, prompts) don't count
    const p = S.panes.get(id); if (!p) continue;
    const away = document.hidden || !document.hasFocus() || S.view !== 'terminals' || S.active !== id;
    if (!away || set().notifyDone === false || (window.BFRemote && BFRemote.notifies)) continue; // on a phone public/remote.js notifies (per device, never twice)
    const name = p.meta.name, secs = Math.round((a.last - a.first) / 1000);
    toast(name + ' is waiting for you (' + secs + ' s of work)', 'ok');
    p.el && p.el.classList.add('v4-attn'); setTimeout(() => p.el && p.el.classList.remove('v4-attn'), 6000);
    if (window.Notification && Notification.permission === 'granted' && (document.hidden || !document.hasFocus())) {
      try { const n = new Notification('Chorus · ' + name, { body: 'Finished working or waiting for input (' + secs + ' s).', tag: 'bf-' + id, icon: '/brand/app-192.png', badge: '/brand/badge-96.png' }); n.onclick = () => { window.focus(); go('terminals'); setActive(id); n.close(); }; } catch {}
    }
  }
}, 2000);

/* ── 6. command palette (Ctrl+K) + snippets ── */
const P = { items: [], sel: 0 };
function injectPalette() {
  document.body.append(fr(`<div class="v4-modal pal-modal" id="palModal" hidden><div class="v4-pal" role="dialog" aria-label="Command palette"><div class="v4-pal-in">${IC.search}<input id="palIn" placeholder="Search commands, terminals, chats, snippets…" spellcheck="false" autocomplete="off"><kbd>Esc</kbd></div><div class="v4-pal-list" id="palList"></div>
    <div class="v4-pal-foot"><span><kbd>↑</kbd><kbd>↓</kbd> navigate</span><span><kbd>↵</kbd> run</span><span>Voice <kbd class="v4-hk">Ctrl+Space</kbd></span></div></div></div>`));
  $('#palModal').onclick = e => { if (e.target.id === 'palModal') closePal(); };
  $('#palIn').oninput = () => { P.sel = 0; drawPal(); };
  $('#palIn').onkeydown = e => {
    const vis = P.vis || [];
    if (e.key === 'ArrowDown') { e.preventDefault(); P.sel = Math.min(vis.length - 1, P.sel + 1); drawPal(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); P.sel = Math.max(0, P.sel - 1); drawPal(); }
    else if (e.key === 'Enter') { e.preventDefault(); const it = vis[P.sel]; if (it) { closePal(); it.run(); } }
    else if (e.key === 'Escape') { e.preventDefault(); closePal(); }
  };
  $('#palList').onclick = e => { const b = e.target.closest('[data-i]'); if (!b) return; const it = P.vis[+b.dataset.i]; closePal(); it.run(); };
  window.addEventListener('keydown', e => {
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'k') { e.preventDefault(); e.stopPropagation(); $('#palModal').hidden ? openPal() : closePal(); }
    if (e.key === 'Escape' && T.board) openBoard(false);
  }, true);
  const top = $('#view-terminals .topbar .actions') || $('#view-terminals .topbar');
  const ins = $('#insBtn') || $('#newTermBtn');
  if (ins && ins.parentNode) ins.parentNode.insertBefore(fr(`<button class="v4-palbtn" id="palBtn" title="Command palette (Ctrl+K)">${IC.search}<span>Search</span><kbd>Ctrl K</kbd></button>`), ins);
  if ($('#palBtn')) $('#palBtn').onclick = openPal;
}
async function openPal() {
  const views = [['terminals', 'Workspace'], ['chat', 'Chat'], ['settings', 'Settings'], ['providers', 'Providers'], ['accounts', 'Accounts'],['studio', 'API Studio'], ['usage', 'Usage'], ['remote', 'Remote (phone)']];
  const it = [];
  it.push({ g: 'Actions', label: 'New task', hint: 'Board', run: () => { go('terminals'); openIns(); setInsTab('tasks'); setTimeout(() => { const i = $('#insTasks .t-add input'); if (i) i.focus(); }, 300); } });
  it.push({ g: 'Actions', label: 'Open task board', hint: 'Todo · In progress · Review · Done', run: () => openBoard(true) });
  it.push({ g: 'Actions', label: 'Voice to prompt', hint: hk(), run: () => setTimeout(() => startVoice(), 80) });
  it.push({ g: 'Actions', label: 'Toggle dashboard', hint: 'Ctrl+Shift+D', run: () => { go('terminals'); $('#insBtn') && $('#insBtn').click(); } });
  it.push({ g: 'Actions', label: 'New terminal', hint: 'Ctrl+Shift+T', run: () => { go('terminals'); $('#newTermBtn').click(); } });
  it.push({ g: 'Actions', label: 'Rename current chat', run: () => { go('chat'); setTimeout(() => renameChat(), 100); } });
  it.push({ g: 'Actions', label: 'Save a prompt snippet…', run: newSnippet });
  for (const x of (window.BFPaletteExtra ? window.BFPaletteExtra() : [])) it.push(x); // more actions from other files (public/devkit.js)
  for (const p of (S.presets || []).slice(0, 12)) it.push({ g: 'Launch', label: 'Launch ' + p.name, hint: p.cmd || '', run: () => { go('terminals'); launch(p.id, {}); } });
  for (const p of S.panes.values()) it.push({ g: 'Terminals', label: p.meta.name, hint: p.meta.status === 'running' ? 'running' : 'exited', run: () => { go('terminals'); setActive(p.meta.id); } });
  for (const s of T.snippets) it.push({ g: 'Snippets', label: s.name, hint: 'Insert into active terminal', run: () => insertSnippet(s), del: () => api('/api/snippets/' + s.id, { method: 'DELETE', body: {} }) });
  for (const [v, n] of views) it.push({ g: 'Go to', label: n, hint: v !== 'settings' && SETTINGS_VIEWS.includes(v) ? 'Settings' : '', run: () => go(v) });
  P.items = it; P.sel = 0; $('#palIn').value = ''; $('#palModal').hidden = false; drawPal(); setTimeout(() => $('#palIn').focus(), 20);
  const r = await api('/api/chats').catch(() => ({ chats: [] }));
  for (const c of r.chats.slice(0, 15)) {
    const x = { g: 'Chats', label: c.title, hint: ago(c.updated) + ' · ' + c.count + ' msgs', run: () => V2().openChat(c.id) };
    x.ren = async el => { // renamed right in the list, the palette stays open
      const v = await editName(el, { value: x.label, max: 70, label: 'Chat name', refocus: () => $('#palIn').focus() });
      if (v && await doRename(c.id, v)) x.label = v;
      if (!$('#palModal').hidden) drawPal();
    };
    it.push(x);
  }
  if (!$('#palModal').hidden) drawPal();
}
function closePal() { $('#palModal').hidden = true; }
function score(q, s) { s = s.toLowerCase(); if (!q) return 1; if (s.includes(q)) return 3 - s.indexOf(q) / 100; let i = 0; for (const ch of s) if (ch === q[i]) i++; return i === q.length ? 1 : 0; }
function drawPal() {
  const q = $('#palIn').value.trim().toLowerCase();
  const vis = P.items.map(x => ({ x, s: score(q, x.label + ' ' + x.g) })).filter(o => o.s > 0).sort((a, b) => q ? b.s - a.s : 0).map(o => o.x).slice(0, 40);
  P.vis = vis; let g = '';
  $('#palList').innerHTML = vis.length ? vis.map((x, i) => { const head = x.g !== g ? `<div class="pal-g">${E(g = x.g)}</div>` : ''; return head + `<button data-i="${i}" class="${i === P.sel ? 'sel' : ''}"><span>${E(x.label)}</span>${x.hint ? `<small>${E(x.hint)}</small>` : ''}${x.ren ? `<em data-ren="${i}" title="Rename">${IC.pen}</em>` : ''}${x.del ? `<em data-del="${i}" title="Delete">${IC.x}</em>` : ''}</button>`; }).join('') : '<div class="pal-none">No matches</div>';
  $$('#palList [data-ren]').forEach(b => b.onclick = e => { e.stopPropagation(); vis[+b.dataset.ren].ren(b.parentNode.querySelector('span')); });
  $$('#palList [data-del]').forEach(b => b.onclick = e => { e.stopPropagation(); vis[+b.dataset.del].del(); P.items = P.items.filter(x => x !== vis[+b.dataset.del]); drawPal(); });
  const s = $('#palList .sel'); if (s) s.scrollIntoView({ block: 'nearest' });
}
function insertSnippet(s) {
  const a = document.activeElement;
  if (S.view === 'chat') { const el = $('#prompt'); V2().setText(el, (el.value ? el.value + ' ' : '') + s.text); el.focus(); return; }
  if (!S.active) return toast('Select a terminal first', 'bad');
  go('terminals'); send({ t: 'input', id: S.active, d: s.text }); const p = S.panes.get(S.active); if (p && p.term) p.term.focus();
}
async function newSnippet() {
  const name = prompt('Snippet name (e.g. “Review my code”)'); if (!name) return;
  const text = prompt('Prompt text'); if (!text) return;
  try { await api('/api/snippets', { method: 'POST', body: { name, text } }); toast('Snippet saved: find it with Ctrl+K', 'ok'); } catch (e) { toast(e.message, 'bad'); }
}
function openIns() { if (!document.body.classList.contains('ins-open') && $('#insBtn')) $('#insBtn').click(); }

/* ── hooks ── */
const _on = onMsg;
onMsg = function (m) {
  if (m.t === 'tasks') { T.tasks = m.tasks; T.snippets = m.snippets; renderTasks(); return; }
  if (m.t === 'chat-renamed') { const C = V2().C; if (C && m.id === C.id && $('#chatNameT')) $('#chatNameT').textContent = m.title; return; }
  if (m.t === 'out') trackOut(m.id, m.d || '');
  if (m.t === 'exit') for (const t of T.tasks) if (t.term === m.id && t.status === 'progress') patch(t.id, { status: 'review' });
  if (m.t === 'hello') setTimeout(loadTasks, 100);
  if (m.t === 'created' || m.t === 'hello') setTimeout(paneMics, 40);
  return _on(m);
};
const _go = go;
go = function (v) { const r = _go.apply(this, arguments); if (v === 'chat') refreshChatName(); return r; };

injectSettings(); injectChatName(); injectVoice(); injectPalette(); injectTasks(); fillSettings(); hint();
window.BFv4 = { T, openBoard, openPal, startVoice, stopVoice, toggleVoice, renameChat, setInsTab };
})();
