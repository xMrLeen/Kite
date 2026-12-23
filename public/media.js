/* Music and Discord mute in the sidebar (public/media.css).
   - What plays on this computer: Spotify, a YouTube tab in a browser, any player Windows' media controls reach (lib/media.js), with its
     cover, play/pause, previous/next, seeking on the bar, and a search that opens in Spotify. No login is needed anywhere.
     The card follows what plays; the small player name switches between players when there are several.
     Nothing running: play starts Spotify and plays on where it left off.
     A volume slider for that player alone (its entry in Windows' volume mixer; a browser's is the whole browser's): drag, wheel,
     arrow keys; the speaker mutes it. Lyrics for what plays: public/lyrics.js (it adds its button to this card).
   - Discord: a mute button next to the music, once mute control is connected (Settings → General → Discord; lib/discord.js).
   - While you dictate (Chorus Voice): Discord mutes you and the music pauses, and both come back afterwards, but only what this
     changed (you muted yourself before? you stay muted). Each can be switched off.
   Preferences are kept on this device (localStorage). */
'use strict';
(function () {
const KEY = 'chorusMedia', DEF = { card: true, holdMusic: true, holdDiscord: true };
let P = DEF; try { P = { ...DEF, ...JSON.parse(localStorage[KEY] || '{}') }; } catch {}
const save = () => { try { localStorage[KEY] = JSON.stringify(P); } catch {} };
const SV = p => '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + p + '</svg>';
const IC = {
  play: '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M8 5.6v12.8c0 .8.9 1.3 1.6.8l9.6-6.4c.6-.4.6-1.2 0-1.6L9.6 4.8C8.9 4.3 8 4.8 8 5.6z"/></svg>',
  pause: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect fill="currentColor" x="6.5" y="5" width="4" height="14" rx="1.2"/><rect fill="currentColor" x="13.5" y="5" width="4" height="14" rx="1.2"/></svg>',
  prev: '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M18 6.6v10.8c0 .8-.9 1.2-1.5.8L9 12.8c-.5-.4-.5-1.2 0-1.6l7.5-5.4c.6-.4 1.5 0 1.5.8zM6 5.5h2v13H6z"/></svg>',
  next: '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M6 6.6v10.8c0 .8.9 1.2 1.5.8l7.5-5.4c.5-.4.5-1.2 0-1.6L7.5 5.8C6.9 5.4 6 5.8 6 6.6zM16 5.5h2v13h-2z"/></svg>',
  mic: SV('<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>'),
  micOff: SV('<path d="M15 10V6a3 3 0 0 0-5.7-1.3M9 9v2a3 3 0 0 0 4.6 2.5M5 11a7 7 0 0 0 11.5 5.4M19 11a7 7 0 0 1-.6 2.8M12 18v3M4 4l16 16"/>'),
  search: SV('<circle cx="11" cy="11" r="6.5"/><path d="M20 20l-4.2-4.2"/>'),
  note: SV('<path d="M9 18V6l10-2v12"/><circle cx="6.5" cy="18" r="2.5"/><circle cx="16.5" cy="16" r="2.5"/>'),
  spk: n => SV('<path d="M4 9.5h3.2L12 5.5v13l-4.8-4H4z"/>' + (n < 0 ? '<path d="M16 9.5l5 5M21 9.5l-5 5"/>' : (n > 0 ? '<path d="M15.5 9.5a3.5 3.5 0 0 1 0 5"/>' : '') + (n > 1 ? '<path d="M18 7a7 7 0 0 1 0 10"/>' : '')))
};
const E = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const mmss = ms => { const s = Math.max(0, Math.round(ms / 1000)); return (s / 60 | 0) + ':' + String(s % 60).padStart(2, '0'); };
const post = (path, body) => api(path, { method: 'POST', body });
const signedIn = () => { const a = document.getElementById('app'); return !!a && !a.hidden; }; // before that, a request would bring up the sign-in screen

let M = null, mAt = 0, D = null, card = null, timer = null, dcTimer = null, busy = false;

/* ── the card ── */
function mount() {
  if (card || !document.querySelector('.side-foot')) return !!card;
  card = h('div', { class: 'mz', id: 'mzCard', hidden: true, html: `
    <div class="mz-top">
      <button type="button" class="mz-art" id="mzArt" title="Open Spotify"><i>${IC.note}</i></button>
      <div class="mz-t"><b id="mzTitle">Music</b><small id="mzSub">Looking for what plays…</small></div>
      <button type="button" class="mz-src" id="mzSrc" hidden></button>
    </div>
    <div class="mz-bar" id="mzBar" title=""><i id="mzFill"></i></div>
    <div class="mz-row" id="mzRow">
      <button type="button" class="mz-b" id="mzPrev" aria-label="Previous song">${IC.prev}</button>
      <button type="button" class="mz-b mz-pp" id="mzPP" aria-label="Play">${IC.play}</button>
      <button type="button" class="mz-b" id="mzNext" aria-label="Next song">${IC.next}</button>
      <span class="mz-gap"></span>
      <button type="button" class="mz-b mz-dc" id="mzDc" hidden aria-label="Mute in Discord">${IC.mic}</button>
      <button type="button" class="mz-b" id="mzFind" aria-label="Search in Spotify" title="Search in Spotify">${IC.search}</button>
    </div>
    <div class="mz-vol" id="mzVol" hidden>
      <button type="button" class="mz-b mz-vb" id="mzVolB" aria-label="Mute">${IC.spk(2)}</button>
      <div class="mz-vr" id="mzVolR" role="slider" tabindex="0" aria-label="Volume" aria-valuemin="0" aria-valuemax="100"><i id="mzVolF"></i><b id="mzVolK"></b></div>
      <span class="mz-vn" id="mzVolN"></span>
    </div>
    <form class="mz-q" id="mzQ" hidden><input id="mzQIn" placeholder="Search in Spotify…" autocomplete="off" spellcheck="false" aria-label="Search in Spotify"></form>` });
  const talk = document.getElementById('v6Talk');
  if (talk) talk.after(card); else { card.classList.add('alone'); document.querySelector('.side-foot').before(card); }
  for (const b of card.querySelectorAll('button')) b.onmousedown = e => e.preventDefault(); // the focus stays in the terminal
  card.querySelector('#mzPP').onclick = () => cmd(M && M.on ? 'toggle' : 'play');
  card.querySelector('#mzPrev').onclick = () => cmd('prev');
  card.querySelector('#mzNext').onclick = () => cmd('next');
  card.querySelector('#mzArt').onclick = () => cmd('open');
  card.querySelector('#mzSrc').onclick = () => { // the next player; after the last one Chorus follows what plays again
    const list = (M && M.sources) || []; if (list.length < 2) return;
    const i = list.findIndex(x => x.id === M.appId), next = M.pinned && i === list.length - 1 ? null : list[(i + 1) % list.length];
    cmd('source', { id: next ? next.id : '' });
  };
  card.querySelector('#mzDc').onclick = () => dcMute('toggle');
  card.querySelector('#mzBar').onclick = e => {
    if (!M || !M.on || !M.canSeek || !M.dur) return;
    const r = e.currentTarget.getBoundingClientRect(), ms = Math.round(Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * M.dur);
    M.pos = ms; M.at = M.now; mAt = Date.now(); tick(); cmd('seek', { ms });
  };
  volWire();
  const q = card.querySelector('#mzQ'), qi = card.querySelector('#mzQIn');
  card.querySelector('#mzFind').onclick = () => { q.hidden = !q.hidden; card.querySelector('#mzRow').classList.toggle('q', !q.hidden); if (!q.hidden) qi.focus(); };
  qi.onkeydown = e => { if (e.key === 'Escape') { e.preventDefault(); q.hidden = true; card.querySelector('#mzRow').classList.remove('q'); } };
  q.onsubmit = e => { e.preventDefault(); const v = qi.value.trim(); if (!v) return; cmd('search', { q: v }); qi.value = ''; q.hidden = true; card.querySelector('#mzRow').classList.remove('q'); };
  return true;
}
async function cmd(c, extra) {
  try { const r = await post('/api/media', { cmd: c, ...extra }); take(r); }
  catch (e) { toast(e.message, 'bad'); }
  setTimeout(poll, 350); setTimeout(poll, 1200);
}
function take(r) { if (r) { M = r; mAt = Date.now(); paint(); } }
async function poll() {
  if (document.hidden || !P.card || !signedIn()) return;
  try { take(await api('/api/media')); } catch {}
}
let artKey = '';
function paint() {
  if (!card) return;
  card.hidden = !P.card || (M && M.ok === false);
  const on = M && M.on, $c = s => card.querySelector(s);
  card.classList.toggle('playing', !!(on && M.playing));
  $c('#mzTitle').textContent = on && M.title ? M.title : on ? (M.app || 'Music') : 'Music';
  $c('#mzSub').textContent = !M || !M.ready ? 'Looking for what plays…' : on ? (M.artist || M.album || (M.title ? '' : M.playing ? 'Playing' : 'Paused')) : M.starting ? 'Starting Spotify…' : M.running ? 'Nothing playing · press play' : 'Nothing playing · play starts Spotify';
  card.title = on && M.title ? M.title + (M.artist ? ' · ' + M.artist : '') + (M.app ? ' · ' + M.app : '') : '';
  // which player this is; with several, a click goes to the next one
  const src = $c('#mzSrc'), many = on && (M.sources || []).length > 1;
  src.hidden = !(on && M.app);
  if (on && M.app) {
    src.textContent = M.app; src.classList.toggle('many', !!many); src.classList.toggle('pin', !!M.pinned); src.disabled = !many;
    src.title = many ? (M.pinned ? 'Staying with ' + M.app : 'Following what plays') + ' · click for ' + (M.sources.filter(x => x.id !== M.appId).map(x => x.app).join(', ')) : 'Playing in ' + M.app;
    src.setAttribute('aria-label', many ? 'Player: ' + M.app + '. Switch to another player' : 'Player: ' + M.app);
  }
  const spotify = !on || /spotify/i.test(M.appId || '');
  $c('#mzArt').title = spotify ? 'Open Spotify' : ''; $c('#mzArt').style.cursor = spotify ? '' : 'default';
  const pp = $c('#mzPP'), playing = on && M.playing;
  if (pp.dataset.s !== String(playing)) { pp.dataset.s = String(playing); pp.innerHTML = playing ? IC.pause : IC.play; pp.setAttribute('aria-label', playing ? 'Pause' : 'Play'); }
  $c('#mzPrev').disabled = !on || M.canPrev === false; $c('#mzNext').disabled = !on || M.canNext === false;
  const art = $c('#mzArt'), k = on && M.art ? M.art : '';
  if (k !== artKey) {
    artKey = k; art.textContent = '';
    if (k) { const img = h('img', { alt: '', src: '/api/media/art?k=' + encodeURIComponent(k), decoding: 'async' }); img.onerror = () => { artKey = ''; art.innerHTML = '<i>' + IC.note + '</i>'; }; art.append(img); }
    else art.innerHTML = '<i>' + IC.note + '</i>';
  }
  $c('#mzBar').classList.toggle('seek', !!(on && M.canSeek));
  volPaint();
  tick();
}

/* ── the player's own volume (lib/appvol.cs via lib/media.ps1): Windows' volume mixer, one slider ──
   A div, not an <input>: the mouse never takes the focus out of the terminal; Tab + arrow keys still work. */
let vol = { at: 0, busy: false, want: null }; // at: when you last moved it (the server's older value must not jump it back)
function volShow(v, muted) {
  if (!card) return;
  const $c = s => card.querySelector(s), n = muted || v === 0 ? -1 : v < 50 ? 1 : 2, r = $c('#mzVolR');
  $c('#mzVolF').style.width = v + '%'; $c('#mzVolK').style.left = v + '%';
  r.setAttribute('aria-valuenow', String(v)); r.setAttribute('aria-valuetext', muted ? 'Muted' : v + '%');
  r.classList.toggle('muted', !!muted);
  $c('#mzVolN').textContent = muted ? '–' : String(v);
  const b = $c('#mzVolB');
  if (b.dataset.n !== String(n)) { b.dataset.n = String(n); b.innerHTML = IC.spk(n); }
  b.setAttribute('aria-label', muted ? 'Unmute' : 'Mute'); b.setAttribute('aria-pressed', muted ? 'true' : 'false');
}
function volPaint() {
  const box = card && card.querySelector('#mzVol'); if (!box) return;
  const has = !!(M && M.on && typeof M.vol === 'number');
  box.hidden = !has; if (!has) return;
  box.title = /chrome|brave|msedge|edge|firefox|opera|vivaldi/i.test(M.appId || '') ? M.app + ' volume, for every tab (as in Windows’ volume mixer)' : (M.app || 'Player') + ' volume (as in Windows’ volume mixer)';
  if (Date.now() - vol.at < 1600) return; // you are moving it right now
  volShow(M.vol, M.muted);
}
function volSend(v) { // one request at a time, and the last value always gets there
  vol.want = v; if (vol.busy) return;
  vol.busy = true;
  post('/api/media', { cmd: 'volume', v }).then(r => { if (r) { M = r; mAt = Date.now(); } }).catch(volErr)
    .finally(() => { vol.busy = false; if (vol.want !== v) volSend(vol.want); });
}
let volOld = 0; // a server from before the slider (the app was not restarted yet) answers "Unknown command"
function volErr(e) {
  if (!/unknown command/i.test(e.message)) return toast(e.message, 'bad');
  if (Date.now() - volOld > 10000) { volOld = Date.now(); toast('The volume slider works after one Chorus restart (tray → Quit, then start Chorus)', 'bad'); }
}
function volSet(v) {
  v = Math.max(0, Math.min(100, Math.round(v)));
  vol.at = Date.now(); if (M) { M.vol = v; if (v > 0 && M.muted) { M.muted = false; post('/api/media', { cmd: 'vmute', on: false }).catch(volErr); } }
  volShow(v, M && M.muted); volSend(v);
}
function volWire() {
  const r = card.querySelector('#mzVolR'), box = card.querySelector('#mzVol');
  const at = x => { const b = r.getBoundingClientRect(); return (x - b.left) / b.width * 100; };
  r.addEventListener('pointerdown', e => {
    if (e.button) return; e.preventDefault(); // no focus: typing goes on in the terminal
    r.classList.add('drag'); volSet(at(e.clientX));
    try { r.setPointerCapture(e.pointerId); } catch {}
    const mv = ev => volSet(at(ev.clientX));
    const up = () => { r.classList.remove('drag'); r.removeEventListener('pointermove', mv); r.removeEventListener('pointerup', up); r.removeEventListener('pointercancel', up); };
    r.addEventListener('pointermove', mv); r.addEventListener('pointerup', up); r.addEventListener('pointercancel', up);
  });
  r.addEventListener('keydown', e => {
    const cur = M && typeof M.vol === 'number' ? M.vol : 0;
    const k = { ArrowRight: 5, ArrowUp: 5, ArrowLeft: -5, ArrowDown: -5, PageUp: 10, PageDown: -10 }[e.key];
    if (k) { e.preventDefault(); volSet(cur + k); } else if (e.key === 'Home') { e.preventDefault(); volSet(0); } else if (e.key === 'End') { e.preventDefault(); volSet(100); }
  });
  box.addEventListener('wheel', e => { // the wheel over the row: 4 steps a notch
    if (!M || typeof M.vol !== 'number') return; e.preventDefault();
    volSet(M.vol + (e.deltaY < 0 ? 4 : -4));
  }, { passive: false });
  card.querySelector('#mzVolB').onclick = () => {
    if (!M || typeof M.vol !== 'number') return;
    const on = !M.muted; M.muted = on; vol.at = Date.now(); volShow(M.vol, on);
    post('/api/media', { cmd: 'vmute', on }).then(take).catch(volErr);
  };
}
function tick() {
  if (!card || !M) return;
  const fill = card.querySelector('#mzFill'), bar = card.querySelector('#mzBar');
  if (!M.on || !M.dur) { fill.style.width = '0%'; bar.title = ''; return; }
  const pos = Math.min(M.dur, M.pos + (M.playing ? (M.now - M.at) + (Date.now() - mAt) : 0));
  fill.style.width = (pos / M.dur * 100).toFixed(2) + '%';
  bar.title = mmss(pos) + ' / ' + mmss(M.dur);
}
function loop() {
  clearInterval(timer); timer = null;
  if (document.hidden || !P.card) return;
  poll(); timer = setInterval(() => { poll(); }, 1500);
}
setInterval(() => { if (!document.hidden && M && M.on && M.playing) tick(); }, 500);

/* ── Discord ── */
async function dcLoad() {
  if (!signedIn()) return;
  try { const d = await api('/api/discord'); D = d.voice || null; } catch { D = null; }
  dcPaint();
}
function dcPaint() {
  const b = card && card.querySelector('#mzDc');
  if (b) {
    const show = !!(D && D.setup);
    b.hidden = !show;
    if (show) {
      const m = !!(D.mute || D.deaf);
      b.classList.toggle('on', m); b.classList.toggle('off', !D.connected);
      b.innerHTML = m ? IC.micOff : IC.mic;
      b.title = !D.connected ? 'Discord: ' + (D.error || (D.running ? 'connecting…' : 'not running')) : D.deaf ? 'Deafened in Discord' : m ? (D.held ? 'Muted in Discord while you dictate' : 'Muted in Discord · click to unmute') : 'Mute me in Discord';
      b.setAttribute('aria-label', m ? 'Unmute in Discord' : 'Mute in Discord'); b.setAttribute('aria-pressed', m ? 'true' : 'false');
    }
  }
  const st = document.getElementById('mzDcState'); if (!st) return;
  const set = !!(D && D.setup);
  st.textContent = !D ? '' : D.authorizing ? 'Confirm in the Discord window…' : !set ? (D.error || 'Not connected') : D.connected ? 'Connected · ' + (D.mute ? 'you are muted' : 'you are not muted') : (D.error || (D.running ? 'Connecting…' : 'Waiting for Discord to start'));
  st.style.color = set && D.connected ? 'var(--green)' : D && D.error ? 'var(--red)' : '';
  document.getElementById('mzDcGo').textContent = set ? 'Connect again' : 'Connect';
  document.getElementById('mzDcOff').hidden = !set && !(D && D.secret);
}
async function dcMute(v) {
  try { D = await post('/api/discord/mute', { mute: v }); }
  catch (e) { toast(e.message, 'bad'); }
  dcPaint();
}
function dcLoop() { clearInterval(dcTimer); dcTimer = null; if (document.hidden) return; dcLoad(); dcTimer = setInterval(() => { if (D && (D.setup || D.authorizing)) dcLoad(); }, 3000); }

/* ── while you dictate ── */
let dict = false;
setInterval(() => {
  const on = !!(window.BFv2 && BFv2.V && BFv2.V.on) || !!document.querySelector('#v4Voice.on');
  if (on === dict) return; dict = on;
  const what = on ? 'hold' : 'release';
  if (P.holdDiscord && D && D.setup) post('/api/discord/mute', { auto: what }).then(r => { D = r; dcPaint(); }).catch(() => {});
  if (P.holdMusic) post('/api/media', { cmd: what }).then(take).catch(() => {});
}, 150);

/* ── Settings: a Music panel, and mute control inside the Discord panel ── */
function settings() {
  const wrap = document.querySelector('#view-settings .wrap'), dc = document.getElementById('dcPanel');
  if (!wrap || document.getElementById('mzPanel')) return !!document.getElementById('mzPanel');
  if (!dc) return false; // v4.js builds the Discord panel; wait for it
  const tg = (id, title, sub) => `<label class="toggle"><input type="checkbox" id="${id}"><span class="track"></span><span><b>${title}</b><br><span class="muted sm">${sub}</span></span></label>`;
  dc.after(h('div', { class: 'panel', id: 'mzPanel', html: `<h3>Music</h3>
    ${tg('mzSetCard', 'What plays, in the sidebar', 'Spotify, a YouTube video in your browser, any player on this computer: title, play/pause, skip. It steers them the way the media keys do, so no login is needed. With several players, click the player’s name to switch.')}
    ${tg('mzSetHold', 'Pause it while I dictate', 'Music or video plays on afterwards, if it was playing.')}
    <p class="muted sm">Saved right away, on this device.</p>` }));
  dc.querySelector('.row.end').after(h('div', { class: 'mz-dcset', html: `
    <h4>Mute button</h4>
    <p class="muted sm">Mute yourself in Discord from the sidebar, and by itself while you dictate. One-time setup in the same Discord app as above: under <b>OAuth2</b>, copy the <b>Client Secret</b> (Reset Secret shows it) and add <b>http://localhost</b> as a redirect. Then paste the secret here and press Connect: Discord asks once in its own window.</p>
    <label class="field"><span>Client Secret</span><input id="mzDcSecret" type="password" placeholder="kept encrypted on this computer" spellcheck="false" autocomplete="off"></label>
    ${tg('mzSetDc', 'Mute me in Discord while I dictate', 'Unmutes afterwards, unless you had muted yourself before.')}
    <div class="row end"><span class="muted sm" id="mzDcState"></span><button class="btn ghost sm" id="mzDcOff" hidden>Disconnect</button><button class="btn primary sm" id="mzDcGo">Connect</button></div>` }));
  const $s = id => document.getElementById(id);
  $s('mzSetCard').checked = P.card; $s('mzSetHold').checked = P.holdMusic; $s('mzSetDc').checked = P.holdDiscord;
  $s('mzSetCard').onchange = e => { P.card = e.target.checked; save(); paint(); loop(); };
  $s('mzSetHold').onchange = e => { P.holdMusic = e.target.checked; save(); };
  $s('mzSetDc').onchange = e => { P.holdDiscord = e.target.checked; save(); };
  $s('mzDcGo').onclick = async () => {
    const sec = $s('mzDcSecret').value.trim();
    if (!sec && !(D && D.secret)) return toast('Paste the Client Secret first', 'bad');
    if (busy) return; busy = true; $s('mzDcGo').disabled = true;
    D = { ...(D || {}), authorizing: true, error: '' }; dcPaint();
    try { D = await post('/api/discord/voice', { secret: sec }); $s('mzDcSecret').value = ''; toast('Discord mute control connected', 'ok'); }
    catch (e) { toast(e.message, 'bad'); await dcLoad(); }
    finally { busy = false; $s('mzDcGo').disabled = false; dcPaint(); }
  };
  $s('mzDcOff').onclick = async () => { try { D = await api('/api/discord/voice', { method: 'DELETE' }); } catch (e) { toast(e.message, 'bad'); } dcPaint(); };
  dcPaint();
  return true;
}

/* ── start: the sidebar and settings are built by other scripts after sign-in, so look until they are there ── */
let tries = 0, started = false;
const boot = setInterval(() => {
  const a = mount(), b = settings();
  if (a && !started && signedIn()) { started = true; paint(); loop(); dcLoop(); }
  if ((a && b && started) || ++tries > 2400) clearInterval(boot); // the sign-in screen can stay up a long time
}, 500);
document.addEventListener('visibilitychange', () => { if (started) { loop(); dcLoop(); } });
})();
