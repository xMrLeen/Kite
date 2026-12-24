/* PC control by voice (lib/pilot.js): talk, and Claude works your PC live. The button next to "Call Kite" turns it on (or Ctrl+Alt+Space
   anywhere); the call card then shows Fast/Work and Voice/Text and takes typed commands too. The card at the top of the screen
   (drawn by lib/computer.cs) shows the same while Kite is in the background. Settings → PC control: the models and the keys.
   Uses public/call.js (window.BFCall) for the microphone and the voice. */
'use strict';
(function () {
const E = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// the sidebar's kite (line icon like the others) and the big one on the call card (filled, floats, its tail waves)
const IC = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><g class="pl-ico"><path d="M12 2.5 18.5 9.5 12 17 5.5 9.5Z"/><path d="M12 2.5V17M5.5 9.5h13" stroke-width="1.2" opacity=".6"/><path class="pl-ico-tail" d="M12 17c-1.6 1.3 1.6 2.4 0 3.8"/></g></svg>';
const KITE = '<span class="pl-kite" aria-hidden="true"><svg viewBox="0 0 40 52"><defs><linearGradient id="plKiteG" x1="0" y1="0" x2="1" y2="1"><stop offset="0" class="pl-g1"/><stop offset="1" class="pl-g2"/></linearGradient></defs>' +
  '<g class="pl-k"><g class="pl-tail"><path d="M20 34c-5 4 5 6 0 10s5 6 0 8" fill="none" stroke-width="1.6" stroke-linecap="round"/><path class="pl-bow" d="M16 40l4 2-4 2zM24 40l-4 2 4 2zM16 48l4 2-4 2zM24 48l-4 2 4 2z"/></g>' +
  '<path d="M20 2 34 15 20 34 6 15Z" fill="url(#plKiteG)"/><path d="M20 3.5V32.5M7.5 15h25" stroke="#fff" stroke-opacity=".45" stroke-width="1.2" fill="none"/><path d="M20 2 6 15h14Z" fill="#fff" opacity=".18"/></g></svg></span>';
const signedIn = () => { const a = document.getElementById('app'); return !!a && !a.hidden; };
const V = { info: null, btn: null, bar: null };

async function load() { try { V.info = await api('/api/pilot'); paint(); paintSettings(); } catch {} }
async function put(b) { try { V.info = await api('/api/pilot', { method: 'PUT', body: b }); paint(); paintSettings(); } catch (e) { toast(e.message, 'bad'); } }
function toggle() {
  const on = V.info && V.info.on, live = window.BFCall && BFCall.state.call && BFCall.state.call.pilot;
  if (on || live) return api('/api/pilot/stop', { method: 'POST' }).then(r => { V.info = r; paint(); }).catch(e => toast(e.message, 'bad'));
  if (!window.BFCall) return toast('Calls are not loaded yet.', 'bad');
  BFCall.pilot();
}

function mount() {
  if (V.btn) return true;
  const side = document.querySelector('.cl-side'), panel = document.getElementById('clPanel');
  if (!side || !panel) return false;
  V.btn = h('button', { type: 'button', class: 'cl-ear pl-btn', id: 'plGo', 'aria-pressed': 'false', html: IC + '<span class="sx-lbl">PC control</span>', onclick: toggle });
  side.append(V.btn);
  V.bar = h('div', { class: 'pl-bar', id: 'plBar', html: `
    <div class="pl-seg" role="group" aria-label="Mode"><i class="pl-thumb"></i><button type="button" data-mode="fast" title="Fast: quick hands, short answers, good for games (Ctrl+Alt+M)">Fast</button><button type="button" data-mode="work" title="Work: careful, checks every step (Ctrl+Alt+M)">Work</button></div>
    <div class="pl-seg" role="group" aria-label="Answers"><i class="pl-thumb"></i><button type="button" data-voice="1" title="Kite talks back (Ctrl+Alt+V)">Voice</button><button type="button" data-voice="0" title="Kite only writes on the card at the top of the screen (Ctrl+Alt+V)">Text</button></div>
    <form class="pl-type"><input id="plText" placeholder="Or type what Kite should do…" autocomplete="off" spellcheck="false"><button type="submit" class="pl-send" title="Send" aria-label="Send"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19V5M6 11l6-6 6 6"/></svg></button></form>` });
  panel.querySelector('.cl-row').before(V.bar);
  const orb = panel.querySelector('.cl-orb'); if (orb && !orb.querySelector('.pl-kite')) orb.insertAdjacentHTML('beforeend', KITE);
  V.bar.querySelectorAll('[data-mode]').forEach(b => b.onclick = () => put({ mode: b.dataset.mode }));
  V.bar.querySelectorAll('[data-voice]').forEach(b => b.onclick = () => put({ voice: b.dataset.voice === '1' }));
  V.bar.querySelector('form').onsubmit = e => {
    e.preventDefault(); const i = V.bar.querySelector('#plText'), text = i.value.trim(); if (!text) return;
    api('/api/pilot/say', { method: 'POST', body: { text } }).then(() => { i.value = ''; }).catch(er => toast(er.message, 'bad'));
  };
  return true;
}
function paint() {
  if (!V.btn) return;
  const x = V.info || {}, s = x.settings || {}, on = !!x.on;
  V.btn.classList.toggle('on', on); V.btn.setAttribute('aria-pressed', on ? 'true' : 'false');
  V.btn.title = on ? 'PC control is on · click to stop' + (x.keys ? ' (' + x.keys.toggle + ')' : '') : 'PC control: talk, and Claude works your PC' + (x.keys ? ' · ' + x.keys.toggle : '');
  V.bar.querySelectorAll('[data-mode]').forEach(b => b.classList.toggle('on', (s.mode || 'fast') === b.dataset.mode));
  V.bar.querySelectorAll('[data-voice]').forEach(b => b.classList.toggle('on', (s.voice !== false) === (b.dataset.voice === '1')));
  V.bar.querySelectorAll('.pl-seg').forEach(g => { const i = [...g.querySelectorAll('button')].findIndex(b => b.classList.contains('on')); g.dataset.i = String(Math.max(0, i)); }); // the thumb slides there
  if (x.error && !on) V.btn.title = x.error;
}

/* Settings → PC control */
function settings() {
  const wrap = document.querySelector('#view-settings .wrap');
  if (!wrap) return false; if (document.getElementById('plSet')) return true;
  const el = h('div', { class: 'panel', id: 'plSet', html: `<h3>PC control</h3>
    <p class="muted sm">Talk, and Claude works your PC live: it sees the screen, moves your real mouse pointer, types, and talks back. Turn it on with <b>PC control</b> in the sidebar, by writing or saying <b>“take over my PC”</b> or <b>“kontrolliere meinen PC”</b> to the Helper, or with <b>Ctrl+Alt+Space</b> anywhere. The first time each session a window asks you; <b>Esc</b> stops everything, and moving the mouse pauses what it is doing. A card at the top of the screen shows what it heard, says and does.</p>
    <label class="toggle"><input type="checkbox" id="plKeys"><span class="track"></span><span><b>Keyboard shortcuts</b><br><span class="muted sm">Ctrl+Alt+Space on/off, Ctrl+Alt+M Fast or Work, Ctrl+Alt+V Voice or Text (left Alt; AltGr keeps working as usual).</span></span></label>
    <div class="cl-grid">
      <label class="field"><span>Fast mode model</span><select id="plFast"></select></label>
      <label class="field"><span>Work mode model</span><select id="plWork"></select></label>
    </div>
    <p class="muted sm">Fast: quick pointer, short answers, small screenshots, several steps per turn, good for games and quick jobs. Work: careful, checks every step. Say “fast mode”, “work mode”, “text only” or “talk to me” to switch while it runs.</p>` });
  const calls = document.getElementById('clSet'); if (calls) calls.after(el); else wrap.append(el);
  el.querySelector('#plKeys').onchange = e => put({ hotkeys: e.target.checked });
  el.querySelector('#plFast').onchange = e => put({ fastModel: e.target.value });
  el.querySelector('#plWork').onchange = e => put({ workModel: e.target.value });
  paintSettings();
  return true;
}
function paintSettings() {
  const el = document.getElementById('plSet'); if (!el || !V.info) return;
  const s = V.info.settings || {}, opts = sel => (V.info.models || []).map(([id, n]) => `<option value="${E(id)}"${id === sel ? ' selected' : ''}>${E(n)}</option>`).join('');
  el.querySelector('#plKeys').checked = s.hotkeys !== false;
  el.querySelector('#plFast').innerHTML = opts(s.fastModel); el.querySelector('#plWork').innerHTML = opts(s.workModel);
}

if (typeof onMsg === 'function') { const prev = onMsg; onMsg = function (m) { prev(m); if (m.t === 'pilot') { const was = V.info && V.info.on; V.info = m; paint(); paintSettings(); if (was && !m.on && m.error) toast(m.error, 'bad'); } }; }
if (typeof go === 'function') { const prevGo = go; go = function (v) { prevGo(v); if (v === 'settings') { settings(); load(); } }; }
const prevPal = window.BFPaletteExtra;
window.BFPaletteExtra = () => [...(typeof prevPal === 'function' ? prevPal() : []),
  { g: 'Actions', label: V.info && V.info.on ? 'Stop PC control' : 'Start PC control', hint: 'Claude works your PC while you talk', run: toggle }];
let tries = 0;
const boot = setInterval(() => {
  const a = mount(), b = settings();
  if (a && signedIn() && !V.info) load();
  if ((a && b && V.info) || ++tries > 2400) clearInterval(boot);
}, 500);
})();
