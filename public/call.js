/* Calls and "Hey Chorus" (public/call.css, lib/call.js).
   - "Hey Chorus": on this computer the microphone stays open and a small local model waits for the two words; nothing is recorded or
     sent anywhere until it hears them. Then a call starts, and what you said right after the name is already part of it.
   - Call Chorus: the button in the sidebar (and in the Helper). You talk, the Chorus Helper answers aloud, you can talk over it.
   - The call is a Helper conversation: everything said is there afterwards, and the Helper can start agents while you talk.
   - Settings → General → Calls: voice, speed, language, who answers, the models, your own pronunciation of the wake word, Discord.
   One connection (/ws/call) carries the microphone (16 kHz, 16-bit) up and the spoken answers down. */
'use strict';
(function () {
const KEY = 'chorusCall';
const LOCAL = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname); // "always listening" is for the computer Chorus runs on; a phone has to ask for it
let P = { ear: LOCAL, sounds: true }; try { P = { ...P, ...JSON.parse(localStorage[KEY] || '{}') }; } catch {}
const save = () => { try { localStorage[KEY] = JSON.stringify(P); } catch {} };
const E = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const SV = p => '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + p + '</svg>';
const IC = {
  call: SV('<path d="M5.5 3.5h3l1.6 4.2-2 1.3a12 12 0 0 0 6.9 6.9l1.3-2 4.2 1.6v3a2 2 0 0 1-2.2 2A17 17 0 0 1 3.5 5.700a2 2 0 0 1 2-2.200Z"/>'),
  end: SV('<path d="M3.5 14.500c-.7-1.600-.300-3.300 1-4.300a12.500 12.500 0 0 1 15 0c1.300 1 1.700 2.700 1 4.300l-.4.900-4.300-1.100-.3-2.600a9 9 0 0 0-7 0l-.3 2.600-4.300 1.100Z"/>'),
  ear: SV('<path d="M7 9.500a5.500 5.500 0 1 1 10.300 2.700c-.9 1.500-2.300 2.100-2.800 3.800-.5 1.800-1.700 3.500-3.800 3.500A3.200 3.200 0 0 1 7.500 16.300"/><path d="M10 10a2.500 2.500 0 1 1 4.300 1.700c-.8.800-1.600 1.100-1.900 2.100"/>'),
  mic: SV('<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>'),
  micOff: SV('<path d="M15 10V6a3 3 0 0 0-5.700-1.300M9 9v2a3 3 0 0 0 4.600 2.500M5 11a7 7 0 0 0 11.500 5.400M19 11a7 7 0 0 1-.6 2.800M12 18v3M4 4l16 16"/>'),
  open: SV('<path d="M20 12a8 8 0 0 1-11.600 7.100L4 20l1-4.200A8 8 0 1 1 20 12Z"/>'),
};
const signedIn = () => { const a = document.getElementById('app'); return !!a && !a.hidden; };
const post = (path, body, method = 'POST') => api(path, { method, body });
const mmss = ms => { const s = Math.max(0, Math.floor(ms / 1000)); return (s / 60 | 0) + ':' + String(s % 60).padStart(2, '0'); };
const TAP_SOUND = matchMedia('(pointer: coarse)').matches ? 'Tap anywhere to turn the sound on' : 'Click anywhere to turn the sound on';
const STATE = { connecting: 'Connecting…', listening: 'Listening', thinking: 'Thinking…', speaking: 'Speaking', ringing: 'Ringing on Discord…' };

const C = { ws: null, delay: 500, info: null, earOn: false, earOther: false, mic: null, micOpening: null, call: null, remote: null, muted: false, level: 0, side: null, panel: null, timer: 0, held: false };

/* ───────────── sound out: the spoken answers, one after the other ───────────── */
const A = { ctx: null, next: 0, live: new Set() };
function actx() {
  if (!A.ctx) { const AC = window.AudioContext || window.webkitAudioContext; A.ctx = new AC(); }
  if (A.ctx.state === 'suspended') A.ctx.resume().catch(() => {});
  return A.ctx;
}
function play(seq, rate, pcm) {
  const ctx = actx(), n = pcm.length, buf = ctx.createBuffer(1, n, rate), ch = buf.getChannelData(0);
  for (let i = 0; i < n; i++) ch[i] = pcm[i] / 32768;
  const src = ctx.createBufferSource(); src.buffer = buf; src.connect(ctx.destination);
  const at = Math.max(ctx.currentTime + 0.03, A.next); A.next = at + buf.duration + 0.12; // a breath between sentences
  src.onended = () => { A.live.delete(src); send({ t: 'played', seq }); };
  A.live.add(src); src.start(at);
  if (ctx.state !== 'running') note(TAP_SOUND);
}
function hush() { for (const s of [...A.live]) { try { s.onended = null; s.stop(); } catch {} } A.live.clear(); A.next = 0; }
function chime(up) { // two soft notes: up when a call starts, down when it ends
  if (!P.sounds) return;
  try {
    const ctx = actx(), t = ctx.currentTime + 0.01, g = ctx.createGain(); g.connect(ctx.destination);
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.09, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0008, t + 0.42);
    (up ? [523.25, 783.99] : [659.25, 440]).forEach((f, i) => { const o = ctx.createOscillator(); o.type = 'sine'; o.frequency.value = f; o.connect(g); o.start(t + i * 0.13); o.stop(t + 0.45); });
  } catch {}
}

/* ───────────── the line to the server ───────────── */
const send = m => { if (C.ws && C.ws.readyState === 1) C.ws.send(JSON.stringify(m)); };
function connect() {
  if (C.ws || !signedIn() || C.old) return;
  const ws = C.ws = new WebSocket((location.protocol === 'https:' ? 'wss' : 'ws') + '://' + location.host + '/ws/call');
  ws.binaryType = 'arraybuffer';
  ws.onopen = () => { C.delay = 500; send({ t: 'ear', on: wantEar() }); };
  ws.onmessage = e => {
    if (typeof e.data !== 'string') { const v = new DataView(e.data); if (C.call) play(v.getUint32(0, true), v.getUint32(4, true), new Int16Array(e.data, 8)); return; }
    let m; try { m = JSON.parse(e.data); } catch { return; }
    on(m);
  };
  ws.onclose = () => {
    if (C.ws !== ws) return; C.ws = null; C.earOn = false;
    if (C.call) ended({ reason: 'error', text: 'Lost the connection to Chorus.' });
    mic(); paint();
    setTimeout(connect, C.delay); C.delay = Math.min(C.delay * 2, 8000);
  };
  ws.onerror = () => {};
}
const wantEar = () => !!P.ear && !!navigator.mediaDevices && window.isSecureContext;
function on(m) {
  if (m.t === 'hello') { C.info = m; paintSettings(); }
  else if (m.t === 'ear') { C.earOn = !!m.on; C.earOther = !m.on && m.wanted && m.enabled && m.ready && !m.busy; C.earReady = m.ready; mic(); }
  else if (m.t === 'wake') { begin(true); }
  else if (m.t === 'pilot') { if (!C.call) start(true); } // Kite on by its hotkey (lib/pilot.js): this page listens for it
  else if (m.t === 'state') { if (!C.call) begin(!!m.wake, true); C.call.state = m.state; if (m.state === 'listening' && !C.call.t0) { C.call.t0 = Date.now(); } }
  else if (m.t === 'chat') { if (C.call) { C.call.chat = m.chat; C.call.pilot = !!m.pilot; } }
  else if (m.t === 'hearing') { if (C.call) C.call.hearing = m.on; }
  else if (m.t === 'heard') { if (C.call) line('you', m.text, m.part); }
  else if (m.t === 'say') { if (C.call && !m.filler) line('chorus', m.text); }
  else if (m.t === 'step') { if (C.call) C.call.step = m.label; }
  else if (m.t === 'note') { note(m.text); }
  else if (m.t === 'stop') { hush(); }
  else if (m.t === 'ended') { ended(m); }
  paint();
}
function line(who, text, part) {
  const L = C.call.lines, last = L[L.length - 1];
  if (who === 'you' && last && last.who === 'you' && last.part) { last.text = text; last.part = !!part; }
  else if (who === 'chorus' && last && last.who === 'chorus' && Date.now() - last.at < 15000) { last.text += ' ' + text; last.at = Date.now(); }
  else L.push({ who, text, part: !!part, at: Date.now() });
  while (L.length > 40) L.shift();
  C.call.step = '';
}
function note(text) { if (C.call) { C.call.note = text; paint(); } else toast(text, 'bad'); }

/* ───────────── the microphone: open while this page is the ear, or in a call ───────────── */
async function mic() {
  const need = !!C.ws && C.ws.readyState === 1 && (C.earOn || !!C.call);
  if (!need) { const m = C.mic; C.mic = null; C.level = 0; if (m) try { m(); } catch {} return; }
  if (C.mic || C.micOpening) return;
  const open = window.BFv2 && BFv2.openMic;
  if (!open) return;
  C.micOpening = open(x => {
    if (!C.ws || C.ws.readyState !== 1 || (C.muted && C.call)) { C.level = 0; return; }
    const b = new Int16Array(x.length); let e = 0;
    for (let i = 0; i < x.length; i++) { const v = x[i]; e += v * v; b[i] = v < -1 ? -32768 : v > 1 ? 32767 : v * 32767; }
    C.level = Math.min(1, Math.sqrt(e / Math.max(1, x.length)) * 7);
    if (C.ws.bufferedAmount < 65536) C.ws.send(b.buffer); // a stuck line drops audio instead of delivering it late
  }, { ctx: takeCtx(), say: (t, k) => { if (C.call) toast(t, k); } }).then(close => { C.micOpening = null; C.mic = close; mic(); }, e => {
    C.micOpening = null;
    const why = e && e.name === 'NotFoundError' ? 'No microphone found on this device.' : 'The microphone is blocked. Allow it for Chorus, then try again.';
    if (C.call) { toast(why, 'bad'); hangup(); } else if (P.ear) { P.ear = false; save(); send({ t: 'ear', on: false }); toast('“Hey Chorus” is off: ' + why, 'bad'); paint(); }
  });
}

// iPhone: audio only runs in a context started by the tap itself, so the microphone's context is made right in start() and
// handed to openMic; while the call runs, the page asks for a record-and-play session (speaker, echo cancelling).
function micCtx() { try { const AC = window.AudioContext || window.webkitAudioContext; let x; try { x = new AC({ sampleRate: 16000 }); } catch { x = new AC(); } x.resume().catch(() => {}); return x; } catch { return null; } }
function takeCtx() { const x = C.micCtx; C.micCtx = null; return x && x.state !== 'closed' ? x : undefined; }
function audioSession(on) { try { if (navigator.audioSession) navigator.audioSession.type = on ? 'play-and-record' : 'auto'; } catch {} }

/* ───────────── a call ───────────── */
function begin(wake, quiet) {
  if (C.call) return;
  C.call = { state: 'connecting', wake, lines: [], t0: 0, chat: '', hearing: false, step: '', note: '' }; C.muted = false;
  if (!wake) chime(true); // not after the wake word: you are still talking, and the echo filter would take your next word away with the sound
  hold(true); mic(); paint();
}
function start(pilot) { // pilot === true: Chorus Kite (public/pilot.js), Claude works the PC while you talk
  pilot = pilot === true;
  if (C.call) return showPanel();
  if (C.remote) return toast(C.remote.via === 'element' ? 'Chorus is on a call with your phone. Hang up there first.' : 'Chorus is on a Discord call. Hang up there first.', 'bad');
  if (!window.isSecureContext || !navigator.mediaDevices) return toast('Calls need a secure connection: use http://localhost on this computer, or the HTTPS address on your phone.', 'bad');
  if (C.old) return toast(RESTART, 'bad');
  if (!C.ws || C.ws.readyState !== 1) return toast('Chorus is not reachable right now.', 'bad');
  const miss = C.info && (C.info.models || []).filter(m => !m.installed && m.id !== 'wake');
  if (miss && miss.length) { toast('Calls need the voice models first (Settings → General → Calls).', 'bad'); return go('settings'); }
  actx(); C.micCtx = micCtx(); audioSession(true); begin(false);
  const hp = window.BFHelper && S.view === 'helper' && BFHelper.HP && BFHelper.HP.chat; // called from an open conversation: the call carries on with it
  send(pilot ? { t: 'call', chat: '', pilot: true } : { t: 'call', chat: hp ? hp.id : '' });
  if (pilot) C.call.pilot = true;
}
function hangup() {
  if (C.remote && !C.call) return post('/api/call/hangup').catch(e => toast(e.message, 'bad'));
  send({ t: 'hangup' }); if (C.call) ended({ reason: 'you' });
}
function ended(m) {
  if (!C.call) return;
  const c = C.call; C.call = null; hush(); chime(false); hold(false); mic(); audioSession(false); const k = takeCtx(); if (k) k.close().catch(() => {});
  if (m.reason === 'error' && m.text) toast(m.text, 'bad');
  else if (m.reason === 'moved') toast(m.text || 'The call continues on another device.', '');
  if (c.chat && window.BFHelper && S.view === 'helper' && BFHelper.HP && BFHelper.HP.chat && BFHelper.HP.chat.id === c.chat) BFHelper.open(c.chat).catch(() => {});
  paint();
}
// while you talk with Chorus: the music pauses and Discord mutes you, like while dictating (same switches, Settings → Music / Discord)
function hold(on) {
  if (on === C.held) return; C.held = on;
  let M = {}; try { M = JSON.parse(localStorage.chorusMedia || '{}'); } catch {}
  const what = on ? 'hold' : 'release';
  if (M.holdMusic !== false) post('/api/media', { cmd: what }).catch(() => {});
  if (M.holdDiscord !== false) api('/api/discord').then(d => { if (d.voice && d.voice.setup) return post('/api/discord/mute', { auto: what }); }).catch(() => {});
}
window.addEventListener('pagehide', () => { if (C.held) hold(false); });

/* ───────────── what you see: the row in the sidebar, the call card ───────────── */
function mount() {
  if (C.side) return true;
  const nav = document.getElementById('nav'); if (!nav) return false;
  C.side = h('div', { class: 'cl-side', html: `
    <button type="button" class="cl-go" id="clGo" title="Talk with Chorus">${IC.call}<span>Call Chorus</span></button>
    <button type="button" class="cl-ear" id="clEar" aria-pressed="false">${IC.ear}</button>` });
  nav.after(C.side);
  C.side.querySelector('#clGo').onclick = () => C.call || C.remote ? showPanel() : start();
  C.side.querySelector('#clEar').onclick = () => setEar(!P.ear);
  C.panel = h('div', { class: 'cl-panel', id: 'clPanel', hidden: true, role: 'dialog', 'aria-label': 'Call with Chorus', html: `
    <div class="cl-head"><div class="cl-orb" id="clOrb"><i></i></div><div class="cl-who"><b>Chorus</b><small id="clState"></small></div><span class="cl-time" id="clTime"></span></div>
    <div class="cl-log" id="clLog"></div>
    <div class="cl-note" id="clNote" hidden></div>
    <div class="cl-row">
      <button type="button" class="cl-b" id="clMute" aria-pressed="false" title="Mute your microphone">${IC.mic}</button>
      <button type="button" class="cl-b" id="clOpen" title="Open this conversation in the Helper">${IC.open}</button>
      <button type="button" class="cl-b cl-hang" id="clHang" title="Hang up">${IC.end}<span>Hang up</span></button>
    </div>` });
  document.body.append(C.panel);
  C.panel.querySelector('#clHang').onclick = hangup;
  C.panel.querySelector('#clMute').onclick = () => { C.muted = !C.muted; send({ t: 'mute', on: C.muted }); paint(); };
  C.panel.querySelector('#clOpen').onclick = () => { const id = (C.call && C.call.chat) || (C.remote && C.remote.chat); if (id && window.BFHelper) { go('helper'); BFHelper.open(id).catch(() => {}); } };
  const hpBar = document.querySelector('#view-helper .topbar .actions');
  if (hpBar) hpBar.prepend(h('button', { class: 'btn ghost sm cl-hp', type: 'button', title: 'Talk with Chorus about this conversation', html: '<i>' + IC.call + '</i><span>Call</span>', onclick: start }));
  setInterval(tick, 120);
  return true;
}
function showPanel() { if (C.panel) { C.panel.classList.remove('cl-min'); paint(); } }
function setEar(v) {
  if (v && (!window.isSecureContext || !navigator.mediaDevices)) return toast('“Hey Chorus” needs a secure connection (http://localhost, or HTTPS).', 'bad');
  if (v && C.info && !(C.info.models.find(m => m.id === 'wake') || {}).installed) { toast('Get the wake word model first (Settings → General → Calls).', 'bad'); return go('settings'); }
  P.ear = !!v; save(); send({ t: 'ear', on: wantEar() }); paint(); paintSettings();
  toast(v ? 'Chorus listens for “Hey Chorus” on this device' : '“Hey Chorus” is off on this device', 'ok');
}
function paint() {
  if (!C.side) return;
  const c = C.call || (C.remote ? { state: C.remote.state === 'connecting' ? 'connecting' : C.remote.state, lines: [], t0: C.remote.since, remote: true } : null);
  const ear = C.side.querySelector('#clEar'), go_ = C.side.querySelector('#clGo');
  ear.classList.toggle('on', C.earOn && !c); ear.classList.toggle('want', !!P.ear && !C.earOn);
  ear.setAttribute('aria-pressed', P.ear ? 'true' : 'false');
  ear.title = !P.ear ? 'Listen for “Hey Chorus” on this device' : C.earOn ? 'Listening for “Hey Chorus” · click to stop' : C.earOther ? '“Hey Chorus”: another Chorus window is listening' : C.earReady === false ? '“Hey Chorus”: the wake word model is missing (Settings → Calls)' : '“Hey Chorus”: starting…';
  go_.classList.toggle('live', !!c);
  const onPhone = !!(C.remote && C.remote.via === 'element');
  go_.querySelector('span').textContent = c ? (c.remote ? (onPhone ? 'On your phone' : 'On Discord') : 'On a call') : 'Call Chorus';
  go_.title = c ? 'Show the call' : C.earOn ? 'Talk with Chorus · or just say “Hey Chorus”' : 'Talk with Chorus';
  C.panel.hidden = !c;
  if (!c) return;
  C.panel.dataset.state = c.state; C.panel.classList.toggle('cl-remote', !!c.remote); C.panel.classList.toggle('cl-pilot', !!c.pilot);
  C.panel.querySelector('.cl-who b').textContent = c.pilot ? 'Kite' : 'Chorus';
  C.panel.querySelector('#clState').textContent = c.remote ? (onPhone ? 'On your phone · ' : 'On a Discord call · ') + (STATE[c.state] || c.state).toLowerCase() : C.muted ? 'You are muted' : c.step && c.state === 'thinking' ? c.step : c.hearing && c.state === 'listening' ? 'Hearing you…' : STATE[c.state] || c.state;
  const m = C.panel.querySelector('#clMute'); m.hidden = !!c.remote; m.classList.toggle('on', C.muted); m.innerHTML = C.muted ? IC.micOff : IC.mic; m.setAttribute('aria-pressed', C.muted ? 'true' : 'false');
  C.panel.querySelector('#clOpen').hidden = !c.chat && !(C.remote && C.remote.chat);
  const log = C.panel.querySelector('#clLog'), html = (c.lines || []).slice(-6).map(l => `<p class="cl-${l.who}${l.part ? ' part' : ''}">${E(l.text)}</p>`).join('') || `<p class="cl-hint">${c.remote ? (onPhone ? 'Chorus is talking with you on your phone (Element).' : 'Chorus is talking with you in Discord.') : c.state === 'connecting' ? 'One moment…' : c.pilot ? 'Say what to do on your PC. You can talk over it at any time.' : c.wake ? 'Yes? Go ahead.' : 'Just talk. You can interrupt at any time.'}</p>`;
  if (log.dataset.h !== html) { log.dataset.h = html; log.innerHTML = html; log.scrollTop = log.scrollHeight; }
  const n = C.panel.querySelector('#clNote'); n.hidden = !c.note; n.textContent = c.note || '';
  tick();
}
function tick() {
  const c = C.call; if (!C.panel || C.panel.hidden) return;
  const t0 = c ? c.t0 : C.remote && C.remote.since;
  C.panel.querySelector('#clTime').textContent = t0 ? mmss(Date.now() - t0) : '';
  if (c) C.panel.querySelector('#clOrb').style.setProperty('--lv', (c.state === 'listening' && !C.muted ? C.level : 0).toFixed(2));
}

/* ───────────── Settings → General → Calls ───────────── */
let DCbusy = false, MXbusy = false;
function settings() {
  const wrap = document.querySelector('#view-settings .wrap');
  if (!wrap) return false; if (document.getElementById('clSet')) return true;
  const tg = (id, title, sub) => `<label class="toggle"><input type="checkbox" id="${id}"><span class="track"></span><span><b>${title}</b><br><span class="muted sm">${sub}</span></span></label>`;
  const el = h('div', { class: 'panel', id: 'clSet', html: `<h3>Calls and “Hey Chorus”</h3>
    <p class="muted sm">Talk with Chorus like on the phone: say <b>Hey Chorus</b>, or press <b>Call Chorus</b> in the sidebar. The Helper answers aloud and can start agents while you talk; you can interrupt it at any time. Hearing the wake word, understanding you and speaking all run on this computer.</p>
    ${tg('clSetEar', 'Listen for “Hey Chorus” on this device', 'The microphone stays open and a small local model waits for the two words. Nothing is recorded or sent until it hears them.')}
    <div class="cl-st" id="clSetEarState"></div>
    ${tg('clSetSounds', 'Play a sound when a call starts and ends', '')}
    <div class="cl-models" id="clModels"></div>
    <div class="cl-grid">
      <label class="field"><span>Voice</span><select id="clVoice"></select></label>
      <label class="field"><span>Language it speaks</span><select id="clLang"></select></label>
      <label class="field"><span>Speed <b id="clSpeedV"></b></span><input id="clSpeed" type="range" min="0.8" max="1.4" step="0.05"></label>
      <label class="field"><span>Who answers</span><select id="clBrain"></select></label>
      <label class="field"><span>Wake word sensitivity</span><select id="clSens"><option value="low">Low: fewer false starts</option><option value="normal">Normal</option><option value="high">High: hears it more easily</option></select></label>
    </div>
    <div class="row end"><span class="muted sm" id="clTeachState"></span><button class="btn ghost sm" id="clForget" hidden>Forget my pronunciation</button><button class="btn ghost sm" id="clTeach" title="Say “Hey Chorus” once after pressing; Chorus then also wakes on the way you say it">Teach my “Hey Chorus”</button><button class="btn ghost sm" id="clSample">Play the voice</button></div>
    <div class="cl-dc" id="clMx">
      <h4>Chorus calls your phone</h4>
      <p class="muted sm">Your phone rings like a real call, <b>“Chorus · incoming audio call”</b>, also on the lock screen. It works through <b>Element</b>, a free chat app for Android and iPhone on the open Matrix network: no phone number, nothing to pay. You can also write <b>call</b> to Chorus in that chat.</p>
      <ol class="muted sm cl-steps">
        <li>Install <b>Element</b> on your phone and create an account on matrix.org. Allow its notifications (on Android also “full-screen notifications”, so the call shows on the lock screen).</li>
        <li>Chorus needs a Matrix account of its own: create a second one at <a href="https://account.matrix.org/register" target="_blank" rel="noopener">account.matrix.org</a> and enter it here. Chorus keeps an encrypted login, never the password.</li>
        <li>Enter your own account below. Chorus invites you to a chat: accept it in Element. Then press <b>Call my phone now</b>.</li>
      </ol>
      <div class="cl-grid" id="clMxLogin">
        <label class="field"><span>Chorus’s Matrix account</span><input id="clMxBot" placeholder="@chorus-calls:matrix.org" spellcheck="false" autocomplete="off"></label>
        <label class="field"><span>Its password</span><input id="clMxPass" type="password" placeholder="used once to log in" spellcheck="false" autocomplete="new-password"></label>
      </div>
      <div class="row end"><span class="muted sm" id="clMxState"></span><button class="btn ghost sm" id="clMxOff" hidden>Disconnect</button><button class="btn primary sm" id="clMxGo">Connect</button></div>
      <div id="clMxMore" hidden>
        <div class="cl-grid"><label class="field"><span>Your Matrix account (the one in Element)</span><input id="clMxUser" placeholder="@you:matrix.org" spellcheck="false" autocomplete="off"></label></div>
        <p class="muted sm" id="clMxChat"></p>
        <div class="row end"><button class="btn ghost sm" id="clMxRing">Call my phone now</button></div>
      </div>
    </div>
    <div class="cl-dc">
      <h4>Chorus calls you on Discord</h4>
      <p class="muted sm">With a bot of your own, Chorus can come into a Discord voice channel and talk with you there, for example when your agents are done and you are not at the computer. Discord does not let bots ring a person directly: the bot joins the voice channel you are in, or joins its channel and sends you a message with the link. You can also write <b>call</b> to the bot.</p>
      <ol class="muted sm cl-steps">
        <li>Open the <a href="https://discord.com/developers/applications" target="_blank" rel="noopener">Discord Developer Portal</a>, press <b>New Application</b> (or take the one you use for the Discord status).</li>
        <li>Open <b>Bot</b> on the left, press <b>Reset Token</b>, copy the token and paste it here. Anyone with this token can act as the bot, so keep it to yourself.</li>
        <li>Press Connect. Then open the <b>invite link</b> that appears, choose your server and press Authorize. It asks only for: see channels, send messages, connect, speak.</li>
      </ol>
      <label class="field"><span>Bot token</span><input id="clDcToken" type="password" placeholder="kept encrypted on this computer" spellcheck="false" autocomplete="off"></label>
      <div class="row end"><span class="muted sm" id="clDcState"></span><button class="btn ghost sm" id="clDcOff" hidden>Disconnect</button><button class="btn primary sm" id="clDcGo">Connect</button></div>
      <div id="clDcMore" hidden>
        <p class="muted sm" id="clDcInvite"></p>
        <div class="cl-grid">
          <label class="field"><span>Server</span><select id="clDcGuild"></select></label>
          <label class="field"><span>Voice channel</span><select id="clDcChan"></select></label>
          <label class="field"><span>Your Discord user ID</span><input id="clDcUser" inputmode="numeric" placeholder="the bot's owner" spellcheck="false" autocomplete="off"></label>
        </div>
        <div class="row end"><button class="btn ghost sm" id="clDcRing">Call me on Discord now</button></div>
      </div>
    </div>
    <div class="cl-dc" id="clPh" hidden>
      <h4>When Chorus calls you</h4>
      <div class="cl-grid"><label class="field"><span>Ring me</span><select id="clPhone"><option value="auto">Automatic: on my phone (Element) when it is set up, else Discord</option><option value="element">On my phone (Element)</option><option value="discord">On Discord</option></select></label></div>
      ${tg('clDcFinish', 'Call me when my agents are done', 'The Helper reads you its report. If you do not pick up within 90 seconds, it sends the report as a message instead.')}
      ${tg('clDcAgents', 'Agents may call me', 'Claude Code and Codex in Chorus can ring you when you ask them to (“call me when you are done”, “call me if you need me”): Chorus says their question and gives them your spoken answer. At most one call per agent every 2 minutes.')}
    </div>` });
  const before = document.getElementById('dcPanel'); if (before) before.before(el); else wrap.append(el);
  const $s = id => document.getElementById(id);
  const put = body => post('/api/call/settings', body, 'PUT').then(v => { C.info = { ...C.info, ...v }; paintSettings(); }).catch(e => toast(e.message, 'bad'));
  $s('clSetEar').onchange = e => setEar(e.target.checked);
  $s('clSetSounds').onchange = e => { P.sounds = e.target.checked; save(); };
  $s('clVoice').onchange = e => put({ voice: +e.target.value });
  $s('clLang').onchange = e => put({ lang: e.target.value });
  $s('clSens').onchange = e => put({ sensitivity: e.target.value });
  $s('clSpeed').oninput = e => { $s('clSpeedV').textContent = (+e.target.value).toFixed(2) + '×'; };
  $s('clSpeed').onchange = e => put({ speed: +e.target.value });
  $s('clBrain').onchange = e => { const [kind, a, b] = e.target.value.split('|'); put(kind === 'work' ? { brain: 'work', model: a } : { brain: 'chat', provider: a, chatModel: b || '' }); };
  let sample = null;
  $s('clSample').onclick = async () => {
    try {
      if (sample) { sample.pause(); sample = null; }
      const r = await fetch('/api/call/sample', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ lang: C.info && C.info.settings.lang !== 'auto' ? C.info.settings.lang : (navigator.language || 'en').slice(0, 2) }) });
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'Could not play the voice');
      const url = URL.createObjectURL(await r.blob()); sample = new Audio(url); sample.onended = () => URL.revokeObjectURL(url); await sample.play();
    } catch (e) { toast(e.message, 'bad'); }
  };
  $s('clTeach').onclick = teach;
  $s('clForget').onclick = () => post('/api/call/learn', {}, 'DELETE').then(v => { C.info = { ...C.info, ...v }; paintSettings(); toast('Forgotten', 'ok'); }).catch(e => toast(e.message, 'bad'));
  $s('clDcGo').onclick = async () => {
    const tok = $s('clDcToken').value.trim();
    if (!tok && !(C.info && C.info.discord && C.info.discord.hasToken)) return toast('Paste the bot token first', 'bad');
    if (DCbusy) return; DCbusy = true; $s('clDcGo').disabled = true; $s('clDcState').textContent = 'Connecting…';
    try { C.info = { ...C.info, ...(await post('/api/call/discord', { token: tok })) }; $s('clDcToken').value = ''; toast('The Discord bot is connected', 'ok'); }
    catch (e) { toast(e.message, 'bad'); }
    DCbusy = false; $s('clDcGo').disabled = false; await load();
  };
  $s('clDcOff').onclick = () => post('/api/call/discord', {}, 'DELETE').then(v => { C.info = { ...C.info, ...v }; paintSettings(); }).catch(e => toast(e.message, 'bad'));
  $s('clDcGuild').onchange = e => put({ discord: { guild: e.target.value, channel: '' } });
  $s('clDcChan').onchange = e => put({ discord: { channel: e.target.value } });
  $s('clDcUser').onchange = e => { const v = e.target.value.trim(); if (v && !/^\d{15,22}$/.test(v)) return toast('A Discord user ID is a long number (Discord → Settings → Advanced → Developer Mode, then right-click yourself → Copy User ID)', 'bad'); put({ discord: { user: v } }); };
  $s('clDcFinish').onchange = e => put({ discord: { onFinish: e.target.checked } });
  $s('clDcAgents').onchange = e => put({ discord: { agents: e.target.checked } });
  $s('clDcRing').onclick = async () => { const b = $s('clDcRing'); b.disabled = true; try { await post('/api/call/discord/ring', {}); } catch (e) { toast(e.message, e.message.startsWith('You did not pick up') ? '' : 'bad'); } b.disabled = false; load(); };
  // your phone (Element / Matrix)
  $s('clMxGo').onclick = async () => {
    const user = $s('clMxBot').value.trim(), password = $s('clMxPass').value;
    if (!password) return toast(C.info && C.info.matrix && C.info.matrix.hasLogin ? 'Enter the password again to log in anew' : 'Enter Chorus’s Matrix account and its password', 'bad');
    if (MXbusy) return; MXbusy = true; $s('clMxGo').disabled = true; $s('clMxState').textContent = 'Logging in…';
    try { C.info = { ...C.info, ...(await post('/api/call/matrix', { user, password })) }; $s('clMxPass').value = ''; toast('Chorus is logged in to Matrix', 'ok'); }
    catch (e) { toast(e.message, 'bad'); }
    MXbusy = false; $s('clMxGo').disabled = false; await load();
  };
  $s('clMxOff').onclick = () => post('/api/call/matrix', {}, 'DELETE').then(v => { C.info = { ...C.info, ...v }; paintSettings(); }).catch(e => toast(e.message, 'bad'));
  $s('clMxUser').onchange = async e => {
    const v = e.target.value.trim();
    if (v && !/^@[^:\s]+:[^\s]+$/.test(v)) return toast('A Matrix account looks like @name:matrix.org (Element → tap your picture → it is under your name)', 'bad');
    $s('clMxChat').textContent = v ? 'Inviting you…' : '';
    try { C.info = { ...C.info, ...(await post('/api/call/matrix/user', { user: v }, 'PUT')) }; if (v) toast('Chorus invited you. Accept the chat in Element.', 'ok'); }
    catch (er) { toast(er.message, 'bad'); }
    paintSettings();
  };
  $s('clMxRing').onclick = async () => { const b = $s('clMxRing'); b.disabled = true; try { await post('/api/call/matrix/ring', {}); } catch (e) { toast(e.message, /did not pick up|declined/.test(e.message) ? '' : 'bad'); } b.disabled = false; load(); };
  $s('clPhone').onchange = e => put({ phone: e.target.value });
  paintSettings();
  return true;
}
async function teach() {
  const b = document.getElementById('clTeach'), st = document.getElementById('clTeachState');
  if (b.disabled || !window.BFv2 || !BFv2.openMic) return;
  b.disabled = true; const chunks = []; let close = null;
  try {
    st.textContent = 'Say “Hey Chorus” now…';
    close = await BFv2.openMic(x => chunks.push(new Float32Array(x)));
    await new Promise(r => setTimeout(r, 3000));
    close(); close = null; st.textContent = 'Listening to it…';
    const n = chunks.reduce((a, c) => a + c.length, 0), pcm = new Int16Array(n); let o = 0;
    for (const c of chunks) for (let i = 0; i < c.length; i++) pcm[o++] = Math.max(-32768, Math.min(32767, c[i] * 32767));
    let s = ''; const u = new Uint8Array(pcm.buffer); for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000));
    const r = await post('/api/call/learn', { pcm: btoa(s) });
    st.textContent = r.heard ? 'Heard “' + r.heard + '”. Chorus wakes on that too now.' : 'Did not hear anything. Try again.';
    await load();
  } catch (e) { st.textContent = ''; toast(e.message || 'The microphone is blocked', 'bad'); }
  finally { if (close) close(); b.disabled = false; }
}
function paintSettings() {
  const $s = id => document.getElementById(id), I = C.info;
  if ($s('clSet') && C.old) $s('clSetEarState').textContent = RESTART;
  if (!$s('clSet') || !I) return;
  const set = I.settings || {};
  $s('clSetEar').checked = !!P.ear; $s('clSetSounds').checked = !!P.sounds;
  const wakeM = (I.models || []).find(m => m.id === 'wake') || {};
  $s('clSetEarState').textContent = !P.ear ? '' : !wakeM.installed ? 'The wake word model is not on this computer yet. Get it below.' : C.earOn ? 'Listening on this device.' : C.earOther ? 'Another Chorus window on this computer is listening already.' : C.call ? 'Paused during the call.' : 'Starting…';
  $s('clSetEarState').className = 'cl-st ' + (C.earOn ? 'ok' : '');
  const miss = (I.models || []).filter(m => !m.installed), mb = miss.reduce((a, m) => a + m.mb, 0), busy = miss.some(m => m.progress != null);
  $s('clModels').innerHTML = (I.models || []).map(m => `<div class="cl-m"><b>${E(m.name)}</b><span class="muted sm">${E(m.purpose)} · ${m.mb} MB</span><span class="pill ${m.installed ? 'on' : m.error ? 'bad' : ''}">${m.installed ? 'On this computer' : m.error ? 'Failed' : m.progress != null ? Math.round(m.progress * 100) + '%' : 'Not here yet'}</span></div>${m.error ? '<p class="err sm">' + E(m.error) + '</p>' : ''}`).join('')
    + (I.stt && I.stt.state !== 'ready' ? `<div class="cl-m"><b>${E(I.stt.model || 'Parakeet')}</b><span class="muted sm">Understands what you say · ${I.stt.mb} MB</span><span class="pill">${I.stt.state === 'downloading' ? Math.round(I.stt.progress * 100) + '%' : 'Settings → Voice'}</span></div>` : '')
    + (miss.length ? `<div class="row end"><button class="btn primary sm" id="clGet" ${busy ? 'disabled' : ''}>${busy ? 'Downloading…' : 'Download (' + mb + ' MB, once)'}</button></div>` : '');
  const g = $s('clGet'); if (g) g.onclick = () => post('/api/call/models', {}).then(v => { C.info = { ...C.info, ...v }; paintSettings(); }).catch(e => toast(e.message, 'bad'));
  const fill = (sel, opts, val) => { const html = opts.map(([v, l]) => `<option value="${E(v)}">${E(l)}</option>`).join(''); if (sel.dataset.h !== html) { sel.dataset.h = html; sel.innerHTML = html; } sel.value = val; };
  const VO = ['Voice 1', 'Voice 2', 'Voice 3', 'Voice 4', 'Voice 5', 'Voice 6', 'Voice 7', 'Voice 8', 'Voice 9', 'Voice 10'];
  fill($s('clVoice'), VO.slice(0, I.voices || 10).map((n, i) => [String(i), n]), String(set.voice || 0));
  const LN = { auto: 'Automatic: the language you speak', de: 'German', en: 'English', fr: 'French', es: 'Spanish', it: 'Italian', pt: 'Portuguese', nl: 'Dutch', pl: 'Polish' };
  fill($s('clLang'), (I.langs || ['auto']).map(l => [l, LN[l] || l]), set.lang || 'auto');
  if (document.activeElement !== $s('clSpeed')) $s('clSpeed').value = set.speed || 1.05; $s('clSpeedV').textContent = (+(set.speed || 1.05)).toFixed(2) + '×';
  $s('clSens').value = set.sensitivity || 'normal';
  const brains = [...(I.helperModels || []).map(([v, l]) => ['work|' + v, 'Helper with agents · ' + l]), ...(I.providers || []).filter(p => !/-sub$/.test(p.id)).map(p => ['chat|' + p.id + '|' + (p.model || ''), 'Chat only · ' + p.name + (p.model ? ' (' + p.model + ')' : '')])];
  fill($s('clBrain'), brains, set.brain === 'chat' && set.provider ? 'chat|' + set.provider + '|' + (set.chatModel || '') : 'work|' + (set.model || ''));
  $s('clForget').hidden = !set.learned;
  if (!$s('clTeach').disabled && set.learned && !$s('clTeachState').textContent) $s('clTeachState').textContent = 'Knows ' + set.learned + ' of your own pronunciation' + (set.learned === 1 ? '' : 's') + '.';
  // Discord
  const d = I.discord || {};
  $s('clDcState').textContent = d.available === false ? 'Not installed in this copy of Chorus' : !d.hasToken ? '' : d.connected ? 'Connected as ' + d.bot + (d.state === 'talking' ? ' · on a call' : d.state === 'ringing' ? ' · ringing' : '') : d.error || 'Connecting…';
  $s('clDcState').style.color = d.connected ? 'var(--sage)' : d.error ? 'var(--red)' : '';
  $s('clDcGo').textContent = d.hasToken ? 'Connect again' : 'Connect'; $s('clDcOff').hidden = !d.hasToken; $s('clDcMore').hidden = !d.hasToken;
  if (d.hasToken) {
    const gs = d.guilds || [];
    $s('clDcInvite').innerHTML = (gs.length ? 'The bot is in ' + gs.length + ' server' + (gs.length === 1 ? '' : 's') + '. ' : '<b>The bot is in no server yet.</b> ') + (d.invite ? '<a href="' + E(d.invite) + '" target="_blank" rel="noopener">Invite it to a server</a> you are in too, then press Connect again.' : '');
    const gsel = (set.discord && set.discord.guild) || (gs[0] && gs[0].id) || '', cur = gs.find(x => x.id === gsel) || gs[0];
    fill($s('clDcGuild'), gs.length ? gs.map(x => [x.id, x.name || x.id]) : [['', 'No server yet']], cur ? cur.id : '');
    fill($s('clDcChan'), cur && cur.channels.length ? cur.channels.map(c => [c.id, c.name]) : [['', 'No voice channel']], (set.discord && set.discord.channel) || (cur && cur.channels[0] ? cur.channels[0].id : ''));
    if (document.activeElement !== $s('clDcUser')) $s('clDcUser').value = (set.discord && set.discord.user) || '';
    $s('clDcUser').placeholder = d.owner ? d.owner.name + ' (the bot’s owner)' : 'your user ID';
    $s('clDcRing').disabled = !d.connected || d.state !== 'idle';
  }
  // your phone (Element / Matrix)
  const x = I.matrix || {};
  $s('clMxState').textContent = x.available === false ? 'Not installed in this copy of Chorus' : !x.hasLogin ? '' : x.error ? x.error : 'Logged in as ' + x.bot + (x.state === 'talking' ? ' · on a call' : x.state === 'ringing' ? ' · ringing' : '');
  $s('clMxState').style.color = x.hasLogin && !x.error ? 'var(--sage)' : x.error ? 'var(--red)' : '';
  $s('clMxGo').textContent = x.hasLogin ? 'Log in again' : 'Connect'; $s('clMxOff').hidden = !x.hasLogin; $s('clMxMore').hidden = !x.hasLogin;
  if (document.activeElement !== $s('clMxBot') && !$s('clMxBot').value) $s('clMxBot').value = x.bot || '';
  if (x.hasLogin) {
    if (document.activeElement !== $s('clMxUser')) $s('clMxUser').value = (set.matrix && set.matrix.user) || '';
    $s('clMxChat').innerHTML = !x.user ? 'Enter your account: Chorus then invites you to a private chat.'
      : x.encrypted ? '<b>The chat is end-to-end encrypted</b>, and Chorus cannot take part in encrypted calls. Enter your account again to get a new chat.'
      : x.inChat === 'join' ? '<span style="color:var(--sage)">Ready.</span> Chorus calls you in your chat with it.'
      : x.inChat === 'invite' ? '<b>Chorus invited you.</b> Open Element on your phone and accept the chat with Chorus.'
      : 'You are not in the chat with Chorus yet. Enter your account again to get a new invitation.';
    $s('clMxRing').disabled = !x.ready || x.state !== 'idle';
  }
  // when Chorus calls you
  const d0 = I.discord || {};
  $s('clPh').hidden = !(x.hasLogin || d0.hasToken);
  $s('clPhone').value = set.phone || 'auto';
  $s('clDcFinish').checked = !!(set.discord && set.discord.onFinish);
  $s('clDcAgents').checked = !(set.discord && set.discord.agents === false);
}
async function load() {
  if (!signedIn()) return;
  try { C.info = { ...(C.info || {}), ...(await api('/api/call')) }; C.remote = C.info.active && (C.info.active.via === 'discord' || C.info.active.via === 'element') ? C.info.active : null; C.old = false; }
  catch (e) { C.old = /not found/i.test(e.message); } // the server still runs the version from before calls existed
  paintSettings(); paint();
}
const RESTART = 'Restart Chorus once to switch on calls (tray icon → Quit, then open Chorus again).';

/* ───────────── start ───────────── */
if (typeof onMsg === 'function') { const prev = onMsg; onMsg = function (m) { prev(m); if (m.t === 'call') { if (m.models && C.info) C.info.models = m.models; if ('active' in m) C.remote = m.active && (m.active.via === 'discord' || m.active.via === 'element') ? m.active : null; paintSettings(); paint(); } }; }
if (typeof go === 'function') { const prevGo = go; go = function (v) { prevGo(v); if (v === 'settings') load(); }; }
const prevPal = window.BFPaletteExtra;
window.BFPaletteExtra = () => [...(typeof prevPal === 'function' ? prevPal() : []),
  { g: 'Actions', label: C.call ? 'Hang up the call with Chorus' : 'Call Chorus', hint: 'Talk with the Helper', run: () => C.call ? hangup() : start() },
  { g: 'Actions', label: P.ear ? 'Stop listening for “Hey Chorus”' : 'Listen for “Hey Chorus”', hint: 'Wake word on this device', run: () => setEar(!P.ear) }];
document.addEventListener('pointerdown', () => { if (A.ctx && A.ctx.state === 'suspended') A.ctx.resume().catch(() => {}); if (C.call && C.call.note === TAP_SOUND) { C.call.note = ''; paint(); } }, true);
let tries = 0, up = false;
const boot = setInterval(() => {
  const a = mount(), b = settings();
  if (a && signedIn()) { if (!up) { up = true; load().then(connect); } else connect(); }
  if ((a && b && up) || ++tries > 2400) { clearInterval(boot); setInterval(() => { if (!signedIn()) return; if (C.old) load().then(connect); else connect(); }, 5000); }
}, 500);
window.BFCall = { start, hangup, setEar, pilot: () => start(true), repaint: () => paint(), get state() { return { call: C.call, earOn: C.earOn, ear: P.ear, remote: C.remote, info: C.info, muted: C.muted }; } };
})();
