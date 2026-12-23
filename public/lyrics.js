/* Chorus Lyrics: the line of what plays that is being sung right now, in white, while agents run or you code
   (engine and look: public/lyrics-core.js + lyrics.css).
   - On by default; the lyrics button in the music card (public/media.js) switches them, so do Settings → Music → Chorus Lyrics
     and the palette.
   - A free object: the mouse goes through it until it is on the words' box; then a thin frame and a row of buttons show (words
     earlier/later, kept per song; in front of every program / back into Chorus; hide). Grab the box to move it, pull its corner
     to scale it (prefs.fs, font px).
   - "In front of every program" (the default in the desktop app since 2026-11-19): the same object on the desktop, above every
     window like the bomb timers (lib/desktop-lyrics.js, public/lyrics-float.html). It runs on its own, so it keeps going while
     Chorus sits in the tray. Inside Chorus otherwise, and in a browser.
   - Where it sits in Chorus is kept per device (localStorage.chorusLyrics); left, middle or right sets the text alignment. */
'use strict';
(function () {
const L = window.ChorusLyrics; if (!L) return;
const D = window.chorusDesktop || null;
let P = L.prefs(), el = null, V = null, E = null, running = false, desk = null; // desk: true = the desktop strip shows, false = it cannot
const signedIn = () => { const a = document.getElementById('app'); return !!a && !a.hidden; };
const wide = () => window.innerWidth >= 760;
const say = (m, k) => { if (typeof toast === 'function') toast(m, k); };

function save(change) { P = L.savePrefs(change); apply(); }

/* ── where the words go ── */
async function apply() {
  const wantDesk = P.on && P.where === 'desktop';
  if (D && D.lyrics) {
    const r = await D.lyrics({ on: wantDesk, prefs: { fs: L.fsOf(P), size: P.size, plate: P.plate } }); // size: for an app older than fs
    desk = wantDesk ? !!(r && r.on) : null;
  } else desk = wantDesk ? false : null;
  const inApp = P.on && (P.where !== 'desktop' || desk === false) && signedIn() && wide() && !document.hidden;
  if (inApp) {
    mount();
    el.style.setProperty('--ls', L.fsOf(P) + 'px'); // no plate in here: Chorus is dark, the words float on it (the plate is for the desktop)
    if (!running) { running = true; E.start(); }
    requestAnimationFrame(spot);
  } else if (running) { running = false; E.stop(); if (el) el.classList.remove('on', 'noted', 'near'); }
  paintButton(); paintSettings();
}
function mount() {
  if (el) return;
  el = document.createElement('div'); el.id = 'lyrApp';
  document.body.append(el);
  V = L.view(el, { where: 'app', onAct });
  E = L.engine({ onState: st => { V.show(st); paintButton(st); } });
}
function onAct(a, e) {
  if (a === 'grip') return drag(e);
  if (a === 'size') return scale(e);
  if (a === 'earlier') return E && E.nudge(250);
  if (a === 'later') return E && E.nudge(-250);
  if (a === 'off') { save({ on: false }); return say('Chorus Lyrics off · the lyrics button in the music card brings them back'); }
  if (a === 'where') {
    if (!(D && D.lyrics)) return say('In front of every program works in the Chorus desktop app', 'bad');
    save({ where: 'desktop' });
    setTimeout(() => { if (desk === false) say('The desktop part is not loaded yet: restart Chorus once (tray → Quit, then start it)', 'bad'); else say('Chorus Lyrics are on the desktop now, in front of every program'); }, 300);
  }
}

/* ── position: kept as a share of the window; the side it is on sets the alignment ── */
function spot() {
  if (!el || !running) return;
  const w = el.offsetWidth, h = el.offsetHeight, vw = window.innerWidth, vh = window.innerHeight;
  let x, y;
  if (P.pos && Number.isFinite(P.pos.x) && Number.isFinite(P.pos.y)) { x = P.pos.x * vw; y = P.pos.y * vh; }
  else { x = vw - w - 34; y = 132; } // top right, under the header with room for the buttons above: terminal text and chat start on the left, the prompt boxes sit at the bottom
  x = Math.max(8, Math.min(vw - w - 8, x)); y = Math.max(44, Math.min(vh - h - 8, y));
  el.style.left = Math.round(x) + 'px'; el.style.top = Math.round(y) + 'px';
  const c = (x + w / 2) / vw; el.dataset.align = c < 0.38 ? 'left' : c > 0.62 ? 'right' : 'center';
  V.place();
}
function drag(e) {
  const r = el.getBoundingClientRect(), ox = e.clientX - r.left, oy = e.clientY - r.top;
  el.classList.add('drag');
  const mv = ev => {
    const vw = window.innerWidth, vh = window.innerHeight;
    const x = Math.max(8, Math.min(vw - r.width - 8, ev.clientX - ox)), y = Math.max(44, Math.min(vh - r.height - 8, ev.clientY - oy));
    el.style.left = x + 'px'; el.style.top = y + 'px';
    const c = (x + r.width / 2) / vw; el.dataset.align = c < 0.38 ? 'left' : c > 0.62 ? 'right' : 'center';
  };
  const up = () => {
    window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up);
    el.classList.remove('drag');
    const b = el.getBoundingClientRect(); P = L.savePrefs({ pos: { x: b.left / window.innerWidth, y: b.top / window.innerHeight } });
    V.place();
  };
  window.addEventListener('pointermove', mv); window.addEventListener('pointerup', up); window.addEventListener('pointercancel', up);
}
function scale(e) { // pull the corner: bigger or smaller; the side it sits on stays put (same math as public/lyrics-float.js)
  const r = el.getBoundingClientRect(), sx = e.clientX, sy = e.clientY, fs0 = L.fsOf(P), side = el.dataset.align || 'right';
  const kx = side === 'right' ? -1 : side === 'center' ? 2 : 1;
  let fs = fs0;
  el.classList.add('sizing');
  const mv = ev => {
    const byX = kx * (ev.clientX - sx) / 22, byY = (ev.clientY - sy) / 3.3; // the box is 22 × 3.3 font sizes (lyrics.css)
    const n = Math.max(L.FS_MIN, Math.min(L.FS_MAX, Math.round(fs0 + (Math.abs(byX) > Math.abs(byY) ? byX : byY))));
    if (n === fs) return;
    fs = n; el.style.setProperty('--ls', fs + 'px');
    const w = el.offsetWidth, x = side === 'right' ? r.right - w : side === 'center' ? r.left + r.width / 2 - w / 2 : r.left;
    el.style.left = Math.round(Math.max(8, Math.min(window.innerWidth - w - 8, x))) + 'px';
    V.place();
  };
  const up = () => {
    window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up);
    el.classList.remove('sizing');
    const b = el.getBoundingClientRect(); P = L.savePrefs({ fs, pos: { x: b.left / window.innerWidth, y: b.top / window.innerHeight } });
    spot(); paintSettings();
  };
  window.addEventListener('pointermove', mv); window.addEventListener('pointerup', up); window.addEventListener('pointercancel', up);
}
let rsT = 0; // narrower than a phone: no overlay; wider again: back
window.addEventListener('resize', () => { if (running && wide()) spot(); clearTimeout(rsT); rsT = setTimeout(() => { if (started && P.on && (P.where !== 'desktop' || desk === false) && running !== wide()) apply(); }, 250); });

/* ── near the words: they fade and the buttons show (the words themselves never catch the mouse) ── */
let near = false, raf = 0, mx = 0, my = 0;
function setNear(v) { if (v !== near && el) { near = v; el.classList.toggle('near', v); } }
document.addEventListener('mousemove', e => {
  mx = e.clientX; my = e.clientY;
  if (raf || !el || !running) return;
  raf = requestAnimationFrame(() => {
    raf = 0;
    if (el.classList.contains('drag') || el.classList.contains('sizing')) return;
    if (!el.classList.contains('on') && !el.classList.contains('noted')) return setNear(false);
    const b = el.querySelector('.lyr-reel').getBoundingClientRect();
    setNear(mx > b.left - 12 && mx < b.right + 12 && my > b.top - 46 && my < b.bottom + 12);
  });
}, { passive: true });
document.addEventListener('mouseleave', () => setNear(false));

/* ── the lyrics button in the music card ── */
const NOTE_IC = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 6.5h11M4 11h11M4 15.5h6"/><path d="M17 19.5V10l3-1"/><circle cx="15.2" cy="19.4" r="1.9"/></svg>';
let btn = null;
function mountButton() {
  if (btn) return true;
  const row = document.getElementById('mzRow'); if (!row) return false;
  btn = document.createElement('button'); btn.type = 'button'; btn.className = 'mz-b mz-lyr'; btn.id = 'mzLyr'; btn.innerHTML = NOTE_IC;
  btn.onmousedown = e => e.preventDefault();
  btn.onclick = () => { save({ on: !P.on }); if (P.on) say(P.where === 'desktop' && desk ? 'Chorus Lyrics on, in front of every program' : 'Chorus Lyrics on · they show when the song has timed lyrics'); };
  const dc = document.getElementById('mzDc'); if (dc) row.insertBefore(btn, dc); else row.append(btn);
  paintButton();
  return true;
}
function paintButton(st) {
  if (!btn) return;
  st = st || (E && E.state());
  btn.classList.toggle('on', !!P.on); btn.setAttribute('aria-pressed', P.on ? 'true' : 'false');
  const where = P.where === 'desktop' && desk ? ' (in front of every program)' : '';
  const what = !P.on || !st || !st.song ? '' : st.status === 'lines' ? '' : st.status === 'loading' ? ' · looking…' : st.status === 'none' ? ' · none found for this song' : st.status === 'plain' ? ' · only untimed lyrics for this song' : st.status === 'instrumental' ? ' · instrumental' : '';
  btn.title = (P.on ? 'Chorus Lyrics on' + where + what + ' · click to hide' : 'Show Chorus Lyrics');
  btn.setAttribute('aria-label', P.on ? 'Hide Chorus Lyrics' : 'Show Chorus Lyrics');
}

/* ── Settings → Music → Chorus Lyrics ── */
let setEl = null;
function mountSettings() {
  if (setEl) return true;
  const panel = document.getElementById('mzPanel'); if (!panel) return false;
  const tg = (id, title, sub) => `<label class="toggle"><input type="checkbox" id="${id}"><span class="track"></span><span><b>${title}</b><br><span class="muted sm">${sub}</span></span></label>`;
  setEl = document.createElement('div'); setEl.className = 'lyr-set';
  setEl.innerHTML = `<h4>Chorus Lyrics</h4>
    ${tg('lyrSetOn', 'Show the words while music plays', 'Only the line being sung right now, in white. Drag it anywhere and pull its corner to make it bigger or smaller; the mouse goes through it everywhere else. The words come from LRCLIB, a free lyrics database: only the song’s title and artist are sent there.')}
    ${tg('lyrSetDesk', 'In front of every program', 'A free object on the desktop that stays above every window, like the bomb timers, and keeps going while Chorus is in the tray. Off: only inside Chorus.')}
    ${tg('lyrSetPlate', 'Dark plate behind the words', 'On the desktop: easier to read over light windows. In Chorus the words float without one.')}
    <div class="row-size"><span>Size</span><input type="range" id="lyrSetFs" min="${L.FS_MIN}" max="${L.FS_MAX}" step="1" aria-label="Chorus Lyrics size"><span class="lyr-fsn" id="lyrSetFsN"></span><button type="button" class="lyr-demo" id="lyrSetDemo" title="Shows a sample line for a few seconds, so you can move and size it while nothing plays">Show it to place it</button></div>
    <div class="row-size"><span>Each line comes early by</span><span class="seg" role="group" aria-label="Each line comes early by"><button type="button" data-l="0">0 s</button><button type="button" data-l="250">¼ s</button><button type="button" data-l="500">½ s</button><button type="button" data-l="750">¾ s</button><button type="button" data-l="1000">1 s</button></span></div>
    <p class="muted sm">Still late or early? This moves every song. For one song alone, use the « » buttons that show above the words.</p>`;
  panel.append(setEl);
  const $ = id => document.getElementById(id);
  $('lyrSetOn').onchange = e => save({ on: e.target.checked });
  $('lyrSetDesk').onchange = e => { save({ where: e.target.checked ? 'desktop' : 'app' }); if (e.target.checked && !(D && D.lyrics)) say('In front of every program needs the Chorus desktop app', 'bad'); };
  $('lyrSetPlate').onchange = e => save({ plate: e.target.checked });
  $('lyrSetFs').oninput = e => { $('lyrSetFsN').textContent = e.target.value + ' px'; save({ fs: +e.target.value }); };
  $('lyrSetDemo').onclick = () => {
    if (!P.on) save({ on: true });
    if (P.where === 'desktop' && D && D.lyrics && desk !== false) D.lyrics({ demo: true }); // also when it is still opening (lib/desktop-lyrics.js)
    else { apply().then(() => { if (V && running) V.demo(); }); }
  };
  for (const b of setEl.querySelectorAll('.seg button[data-l]')) b.onclick = () => { save({ lead: +b.dataset.l }); if (E) E.refresh(); }; // the desktop one reads it at its next poll
  paintSettings();
  return true;
}
function paintSettings() {
  if (!setEl) return;
  const $ = id => document.getElementById(id), fs = L.fsOf(P);
  $('lyrSetOn').checked = !!P.on; $('lyrSetDesk').checked = P.where === 'desktop'; $('lyrSetPlate').checked = P.plate !== false;
  $('lyrSetDesk').disabled = !P.on; $('lyrSetPlate').disabled = !P.on || P.where !== 'desktop';
  if (document.activeElement !== $('lyrSetFs')) $('lyrSetFs').value = fs;
  $('lyrSetFsN').textContent = fs + ' px';
  for (const b of setEl.querySelectorAll('.seg button[data-l]')) b.setAttribute('aria-pressed', +b.dataset.l === +P.lead ? 'true' : 'false');
}

/* ── the desktop one says: back into Chorus / hide ── */
if (D && D.onLyricsAct) D.onLyricsAct(a => { P = L.prefs(); if (a === 'app') save({ where: 'app' }); else if (a === 'off') { save({ on: false }); say('Chorus Lyrics off · the lyrics button in the music card brings them back'); } });

/* ── command palette ── */
const prevPal = window.BFPaletteExtra;
window.BFPaletteExtra = () => [...(typeof prevPal === 'function' ? prevPal() : []),
  { g: 'Actions', label: P.on ? 'Hide Chorus Lyrics' : 'Show Chorus Lyrics', run: () => save({ on: !P.on }) },
  ...(D && D.lyrics ? [{ g: 'Actions', label: P.where === 'desktop' ? 'Chorus Lyrics back into Chorus' : 'Chorus Lyrics in front of every program', run: () => save({ on: true, where: P.where === 'desktop' ? 'app' : 'desktop' }) }] : [])];

/* ── once (2026-11-19): in the desktop app they now live in front of every program, and the size became a font size ── */
function upgrade() {
  if ((+P.v || 0) >= 2) return;
  P = L.savePrefs({ v: 2, fs: L.fsOf(P), ...(D && D.lyrics ? { where: 'desktop' } : {}) });
}

/* ── start: after sign-in; the music card and Settings are built by other scripts ── */
let tries = 0, started = false;
const boot = setInterval(() => {
  const a = mountButton(), b = mountSettings();
  if (!started && signedIn()) { started = true; upgrade(); apply(); }
  if ((a && b && started) || ++tries > 2400) clearInterval(boot);
}, 500);
document.addEventListener('visibilitychange', () => { if (started) apply(); });
window.addEventListener('storage', e => { if (e.key === 'chorusLyrics') { const was = P; P = L.prefs(); if (was.on !== P.on || was.where !== P.where || L.fsOf(was) !== L.fsOf(P) || was.plate !== P.plate) apply(); else paintSettings(); } });
window.BFLyrics = { prefs: () => P, set: save, state: () => E && E.state(), apply, demo: () => V && V.demo() };
})();
