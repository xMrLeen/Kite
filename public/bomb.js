/* Bomb timers for todos (the Tasks board in v4.js): give a task a time (say 20 min) and a bomb appears above Chorus Voice and burns down.
   - Only the bomb and its time; its buttons show on hover. The picture is public/bomb-art.js.
   - The fuse gets shorter with the time that is left, the spark sits at its end; in the last 10 s the bomb trembles.
   - At zero it goes off: a bang, a toast, a desktop notification when Chorus is in the background. Then +5 min, Done or away.
   - Inside Chorus it is in front of everything: drag it anywhere (remembered), double-click puts it back above Chorus Voice.
   - In the desktop app it can also go onto the desktop, in front of every program (lib/desktop-bombs.js, public/bomb-float.js).
     This page still keeps the time and plays the bang; the desktop bomb only shows it and sends its clicks back here.
   - Several timers, several bombs. Kept in localStorage (this device); a task moved to Done defuses its bomb. */
'use strict';
(function () {
const A = window.BombArt, KEY = 'bfBombs';
const load = () => { try { const a = JSON.parse(localStorage[KEY] || '[]'); return Array.isArray(a) ? a.filter(b => b && b.id && b.total > 0 && /^(run|pause|boom)$/.test(b.state)) : []; } catch { return []; } };
let B = load();
const plain = ({ el, P, ...b }) => b;
const pref = (k, d) => { const v = localStorage[k]; return v == null ? d : v === '1'; };
const setPref = (k, v) => { try { localStorage[k] = v ? '1' : '0'; } catch {} };
const left = A.left, clock = A.clock;
const byTask = id => B.find(b => b.task === id);
const tasks = () => (window.BFv4 && BFv4.T && BFv4.T.tasks) || [];

/* ── on the desktop (Chorus desktop app only, once its main process answers) ── */
const D = window.chorusDesktop && typeof chorusDesktop.bombs === 'function' ? chorusDesktop : null;
let desk = false, sent = '';
if (D) D.bombsReady().then(ok => { desk = !!ok; if (desk) B.forEach(b => { if (b.el) { b.el.remove(); b.el = null; } }); tick(); }); // rebuilt with their "onto the desktop" button
const outside = b => desk && b.out;
function syncDesk(force) {
  if (!desk) return;
  const list = JSON.stringify(B.filter(b => b.out).map(plain));
  if (list !== sent || force) { sent = list; D.bombs(JSON.parse(list)); }
}
if (D && D.onBombAct) D.onBombAct((id, a, d) => {
  const b = B.find(x => x.id === id); if (!b) return;
  if (a === 'moved') { b.sx = d.x; b.sy = d.y; save(); return; }
  act(b, a);
});
// where a bomb shown in this window is on the screen, so it goes onto the desktop right where it was
function onScreen(b) {
  const r = b.el.getBoundingClientRect(), side = (outerWidth - innerWidth) / 2;
  return { x: Math.round(screenX + side + r.left), y: Math.round(screenY + outerHeight - innerHeight - side + r.top) };
}

const save = () => { try { localStorage[KEY] = JSON.stringify(B.map(plain)); } catch {} syncDesk(); };

/* ── the bomb in this window ── */
function spot(i, b) { // above Chorus Voice (stacked when there are several), or bottom right where there is no sidebar
  const t = document.getElementById('v6Talk'), r = t && t.offsetParent ? t.getBoundingClientRect() : null, face = b.el.querySelector('.bm-face'), hgt = (face && face.offsetHeight) || 104;
  if (r && r.width) return { x: Math.max(8, r.left + r.width / 2 - b.el.offsetWidth / 2), y: r.top - 8 - hgt - (hgt + 6) * i };
  return { x: innerWidth - 190, y: innerHeight - 170 - hgt - (hgt + 6) * i };
}
const clamp = (b, x, y) => { const w = b.el.offsetWidth || 150, hh = (b.el.querySelector('.bm-face') || b.el).offsetHeight || 104; return { x: Math.max(4, Math.min(innerWidth - w - 4, x)), y: Math.max(4, Math.min(innerHeight - hh - 4, y)) }; };
function place(b) {
  const free = B.filter(o => o.el && o.x == null && !outside(o)), s = b.x != null ? { x: b.x, y: b.y } : spot(free.indexOf(b), b), p = clamp(b, s.x, s.y);
  b.el.style.left = p.x + 'px'; b.el.style.top = p.y + 'px';
}
const replace = () => B.forEach(o => o.el && !outside(o) && o.x == null && place(o));
function build(b) {
  const tools = [['pause', 'Hold the fuse'], ['more', '5 more minutes'], ['done', 'Mark the task done']];
  if (desk) tools.push(['out', 'Onto the desktop: in front of every program']);
  tools.push(['x', 'Stop and remove']);
  const { el, P } = A.build(b, tools);
  b.el = el; b.P = P;
  document.body.append(el);
  el.addEventListener('click', e => { const a = e.target.closest('[data-a]'); if (a) act(b, a.dataset.a); });
  el.addEventListener('dblclick', e => { if (e.target.closest('button')) return; b.x = b.y = null; save(); replace(); });
  drag(b);
  b.hidden = null; show(b);
}
// in this window or on the desktop
function show(b) {
  const out = outside(b);
  if (b.hidden === out) return;
  b.hidden = out; b.el.hidden = out;
  if (!out) { place(b); A.draw(b.el, b.P, b, 'Drag to move · double-click: back above Chorus Voice'); }
  replace();
}
function drag(b) {
  const el = b.el;
  el.addEventListener('pointerdown', e => {
    if (e.button || e.target.closest('button')) return;
    const r = el.getBoundingClientRect(), dx = e.clientX - r.left, dy = e.clientY - r.top, x0 = e.clientX, y0 = e.clientY;
    try { el.setPointerCapture(e.pointerId); } catch {}
    let moved = false;
    const mv = ev => {
      if (!moved && Math.abs(ev.clientX - x0) + Math.abs(ev.clientY - y0) < 4) return;
      moved = true; el.classList.add('drag');
      const p = clamp(b, ev.clientX - dx, ev.clientY - dy); b.x = p.x; b.y = p.y; el.style.left = p.x + 'px'; el.style.top = p.y + 'px';
    };
    const up = () => {
      el.removeEventListener('pointermove', mv); el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', up); el.classList.remove('drag');
      if (moved) { save(); replace(); } else el.classList.toggle('open'); // a tap shows the buttons (phones have no hover)
    };
    el.addEventListener('pointermove', mv); el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
  });
}

/* ── what happens ── */
const sound = { get on() { return pref('bfBombSound', true); }, set on(v) { setPref('bfBombSound', v); } };
let ac = null;
const audio = () => { try { ac = ac || new (window.AudioContext || window.webkitAudioContext)(); if (ac.state === 'suspended') ac.resume(); } catch {} return ac; };
function bang() {
  const a = sound.on && audio(); if (!a) return;
  const t = a.currentTime + 0.02, len = 1.4;
  const buf = a.createBuffer(1, a.sampleRate * len | 0, a.sampleRate), d = buf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / d.length, 3);
  const n = a.createBufferSource(); n.buffer = buf;
  const lp = a.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.setValueAtTime(2400, t); lp.frequency.exponentialRampToValueAtTime(90, t + len);
  const g = a.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.9, t + 0.012); g.gain.exponentialRampToValueAtTime(0.0001, t + len);
  n.connect(lp).connect(g).connect(a.destination); n.start(t);
  const o = a.createOscillator(), og = a.createGain(); o.type = 'sine'; o.frequency.setValueAtTime(110, t); o.frequency.exponentialRampToValueAtTime(32, t + 0.6);
  og.gain.setValueAtTime(0.0001, t); og.gain.exponentialRampToValueAtTime(0.85, t + 0.01); og.gain.exponentialRampToValueAtTime(0.0001, t + 0.7);
  o.connect(og).connect(a.destination); o.start(t); o.stop(t + 0.75);
}
function explode(b, late) {
  b.state = 'boom'; b.end = 0; b.boomAt = late ? 0 : Date.now(); save(); // boomAt: the desktop bomb blasts too
  if (!late) { A.blast(b.el); bang(); }
  toast('Time’s up: ' + b.title, 'bad');
  if (window.Notification && Notification.permission === 'granted' && (document.hidden || !document.hasFocus() || outside(b))) {
    try { const n = new Notification('Chorus · time’s up', { body: b.title, tag: 'bf-bomb-' + b.id, icon: '/brand/app-192.png', badge: '/brand/badge-96.png' }); n.onclick = () => { window.focus(); n.close(); }; } catch {}
  }
}
function remove(b) {
  B = B.filter(o => o !== b); save();
  if (b.el) { b.el.classList.add('out'); const el = b.el; setTimeout(() => el.remove(), 260); }
  replace(); chips();
}
function act(b, a) {
  if (a === 'x') return remove(b);
  if (a === 'pause') { if (b.state === 'run') { b.left = left(b); b.state = 'pause'; } else if (b.state === 'pause') { b.end = Date.now() + b.left; b.state = 'run'; } }
  if (a === 'more') { const ms = 5 * 60000; if (b.state === 'run') b.end += ms; else if (b.state === 'pause') b.left += ms; else { b.state = 'run'; b.end = Date.now() + ms; b.total = ms; } b.total = Math.max(b.total, left(b)); audio(); }
  if (a === 'done') { if (b.task) api('/api/tasks/' + b.task, { method: 'PATCH', body: { status: 'done' } }).catch(e => toast(e.message, 'bad')); return remove(b); }
  if (a === 'out' && desk) { const p = onScreen(b); b.sx = p.x; b.sy = p.y; b.out = true; setPref('bfBombOut', true); }
  if (a === 'in') { b.out = false; setPref('bfBombOut', false); }
  if (a === 'show') { window.focus(); return; }
  save(); show(b); if (!outside(b)) A.draw(b.el, b.P, b); chips();
}
function start(t, min, out) {
  const ms = Math.round(min * 60000); if (!(ms >= 1000)) return;
  audio(); // a click: from now on the bang may play
  let b = byTask(t.id);
  if (b) Object.assign(b, { state: 'run', end: Date.now() + ms, total: ms, left: 0, title: t.title, boomAt: 0 });
  else { b = { id: Math.random().toString(36).slice(2, 9), task: t.id, title: t.title, total: ms, end: Date.now() + ms, state: 'run', x: null, y: null }; B.push(b); build(b); }
  b.el.classList.remove('blast', 'out');
  if (out && desk && !b.out) { b.out = true; const p = onScreen(b); b.sx = p.x; b.sy = p.y; } // appears on the desktop where it would have sat in here
  else if (out === false) b.out = false;
  save(); show(b); A.draw(b.el, b.P, b); chips();
  if (window.Notification && Notification.permission === 'default') try { Notification.requestPermission(); } catch {}
}

/* ── on the task cards: the timer button opens this, a running timer shows its time ── */
let pop = null;
function closePick() { if (pop) { pop.remove(); pop = null; document.removeEventListener('pointerdown', away, true); document.removeEventListener('keydown', esc1, true); } }
const away = e => { if (pop && !pop.contains(e.target) && !e.target.closest('[data-a=timer]')) closePick(); };
const esc1 = e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closePick(); } };
function pick(anchor, t) {
  if (pop && pop.dataset.task === t.id) return closePick();
  closePick();
  const cur = byTask(t.id);
  pop = h('div', { class: 'bm-pick', role: 'dialog', 'aria-label': 'Timer', 'data-task': t.id });
  const inp = h('input', { type: 'number', min: '1', max: '600', step: '1', placeholder: 'min', 'aria-label': 'Minutes' });
  const onDesk = desk ? h('input', { type: 'checkbox', ...(pref('bfBombOut', true) ? { checked: '' } : {}), onchange: e => setPref('bfBombOut', e.target.checked) }) : null;
  const begin = m => { closePick(); start(t, m, onDesk ? onDesk.checked : undefined); };
  pop.append(...[
    h('div', { class: 'bm-ph' }, h('b', {}, 'Timer'), h('span', {}, t.title)),
    h('div', { class: 'bm-pre' }, [5, 10, 15, 20, 25, 30, 45, 60].map(m => h('button', { type: 'button', onclick: () => begin(m) }, String(m)))),
    h('form', { class: 'bm-own', onsubmit: e => { e.preventDefault(); const v = parseFloat(String(inp.value).replace(',', '.')); if (v > 0 && v <= 600) begin(v); else inp.focus(); } }, inp, h('span', {}, 'minutes'), h('button', { class: 'btn primary sm', type: 'submit' }, 'Start')),
    cur ? h('div', { class: 'bm-cur' }, h('span', {}, cur.state === 'boom' ? 'Went off' : clock(left(cur)) + ' left'), h('span', { class: 'sp' }),
      cur.state !== 'boom' ? h('button', { type: 'button', class: 'btn ghost sm', onclick: () => { act(cur, 'pause'); closePick(); } }, cur.state === 'pause' ? 'Go on' : 'Pause') : null,
      h('button', { type: 'button', class: 'btn ghost sm', onclick: () => { remove(cur); closePick(); } }, 'Stop')) : null,
    onDesk ? h('label', { class: 'bm-snd' }, onDesk, 'On the desktop, in front of every program') : null,
    h('label', { class: 'bm-snd' }, h('input', { type: 'checkbox', ...(sound.on ? { checked: '' } : {}), onchange: e => { sound.on = e.target.checked; } }), 'Bang at zero')].filter(Boolean));
  document.body.append(pop);
  const r = anchor.getBoundingClientRect(), w = pop.offsetWidth, hh = pop.offsetHeight;
  pop.style.left = Math.max(8, Math.min(innerWidth - w - 8, r.right - w)) + 'px';
  pop.style.top = (r.bottom + 6 + hh > innerHeight - 8 ? Math.max(8, r.top - hh - 6) : r.bottom + 6) + 'px';
  setTimeout(() => inp.focus(), 30);
  document.addEventListener('pointerdown', away, true); document.addEventListener('keydown', esc1, true);
}
const chipText = b => b.state === 'boom' ? 'up' : clock(left(b));
function chip(taskId) { const b = byTask(taskId); return b ? '<span class="t-bomb' + (b.state === 'boom' ? ' boom' : b.state === 'pause' ? ' pause' : '') + '" data-task="' + esc(taskId) + '" title="Timer">' + esc(chipText(b)) + '</span>' : ''; }
function chips() {
  for (const card of document.querySelectorAll('.t-card[data-id]')) {
    const b = byTask(card.dataset.id), meta = card.querySelector('.t-meta'); if (!meta) continue;
    let c = meta.querySelector('.t-bomb');
    if (!b) { if (c) c.remove(); continue; }
    if (!c) { meta.insertAdjacentHTML('afterbegin', chip(b.task)); continue; }
    const tx = chipText(b); if (c.textContent !== tx) c.textContent = tx;
    c.classList.toggle('boom', b.state === 'boom'); c.classList.toggle('pause', b.state === 'pause');
  }
}

/* ── the clock (this page keeps it, also for the bombs on the desktop) ── */
function tick() {
  const list = tasks();
  for (const b of [...B]) {
    if (!b.el) build(b); else show(b);
    const t = b.task && list.find(x => x.id === b.task);
    if (t && t.title !== b.title) { b.title = t.title; save(); }
    if (t && t.status === 'done' && (b.state === 'run' || b.state === 'pause')) { b.state = 'defused'; save(); setTimeout(() => remove(b), 2600); }
    if (b.state === 'run' && b.end <= Date.now()) explode(b, Date.now() - b.end > 60000); // went off while Chorus was closed: no bang
    if (!outside(b)) A.draw(b.el, b.P, b, 'Drag to move · double-click: back above Chorus Voice');
  }
  chips();
}
setInterval(tick, 250);
setInterval(() => syncDesk(true), 5000); // a desktop bomb whose window was closed some other way comes back
addEventListener('resize', () => B.forEach(b => b.el && !outside(b) && place(b)));
setTimeout(tick, 600); // Chorus Voice is in the sidebar by then

window.BFBomb = { pick, chip, start, act, has: id => !!byTask(id), get list() { return B; }, get desk() { return desk; } };
})();
