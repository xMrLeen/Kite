/* The bomb itself, for the timers in Chorus (public/bomb.js) and on the desktop (public/bomb-float.js): its picture, its time,
   and the fuse, as long as the time that is left, with the spark at its end. Nothing else: no task list, no server. */
'use strict';
window.BombArt = (() => {
  const NS = 'http://www.w3.org/2000/svg';
  const FUSE = 'M56 27C58 18 64 12 71 13S82 23 87 16S91 4 82 3';
  const BURST = (() => { const p = []; for (let i = 0; i < 22; i++) { const r = i % 2 ? 15 + (i * 7 % 5) : 31 + (i * 13 % 9), a = Math.PI * 2 * i / 22; p.push((38 + r * Math.cos(a)).toFixed(1) + ' ' + (50 + r * Math.sin(a)).toFixed(1)); } return 'M' + p.join('L') + 'Z'; })();
  const SV = p => '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' + p + '</svg>';
  const IC = {
    pause: SV('<path d="M9 6v12M15 6v12"/>'), play: SV('<path d="M8 5.5l10 6.5-10 6.5z"/>'), x: SV('<path d="M6 6l12 12M18 6L6 18"/>'), check: SV('<path d="M5 12.5l4.5 4.5L19 7.5"/>'),
    out: SV('<rect x="3" y="4" width="14" height="11" rx="2"/><path d="M13 20h8v-7M21 20l-6-6"/>'), // onto the desktop
    in: SV('<rect x="7" y="9" width="14" height="11" rx="2"/><path d="M3 3l7 7M3 9V3h6"/>'), // back into Chorus
  };
  const left = b => b.state === 'run' ? Math.max(0, b.end - Date.now()) : b.state === 'pause' ? b.left : 0;
  const clock = ms => { const s = Math.ceil(ms / 1000), hh = s / 3600 | 0, mm = (s % 3600) / 60 | 0, ss = s % 60; return (hh ? hh + ':' + String(mm).padStart(2, '0') : mm) + ':' + String(ss).padStart(2, '0'); };
  function defs() {
    if (document.getElementById('bmDefs')) return;
    const s = document.createElementNS(NS, 'svg');
    s.id = 'bmDefs'; s.setAttribute('width', '0'); s.setAttribute('height', '0'); s.setAttribute('aria-hidden', 'true'); s.style.position = 'absolute';
    s.innerHTML = '<defs><radialGradient id="bmBody" cx="35%" cy="32%" r="75%"><stop offset="0" stop-color="#4A4A51"/><stop offset=".45" stop-color="#1F1F23"/><stop offset="1" stop-color="#09090A"/></radialGradient>'
      + '<linearGradient id="bmCap" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#5A5A62"/><stop offset="1" stop-color="#26262A"/></linearGradient>'
      + '<radialGradient id="bmFire" cx="50%" cy="60%" r="60%"><stop offset="0" stop-color="#FFF1D2"/><stop offset=".45" stop-color="#F2C46B"/><stop offset="1" stop-color="#E0784F"/></radialGradient></defs>';
    document.body.append(s);
  }
  const picture = id => `<svg class="bm-svg" viewBox="0 0 96 84" aria-hidden="true">
    <mask id="bmM${id}" maskUnits="userSpaceOnUse" x="-10" y="-12" width="120" height="110"><path class="bm-mpath" d="${FUSE}" fill="none" stroke="#fff" stroke-width="6" stroke-linecap="round"/></mask>
    <g class="bm-fuse" mask="url(#bmM${id})"><path class="bm-cord" d="${FUSE}"/><path class="bm-twist" d="${FUSE}"/></g>
    <g class="bm-bomb">
      <rect class="bm-neck" x="-7.5" y="-5.5" width="15" height="11" rx="2" transform="translate(53 31) rotate(40)"/>
      <circle class="bm-body" cx="36" cy="52" r="24"/>
      <ellipse class="bm-shine" cx="27" cy="42" rx="7.5" ry="4.2" transform="rotate(-35 27 42)"/>
    </g>
    <g class="bm-spark"><g class="bm-smoke"><circle r="2.2"/><circle r="1.6"/></g>
      <path class="bm-rays" d="M0-6.5V-10M4.6-4.6l2.6-2.6M6.5 0H10M-4.6-4.6l-2.6-2.6M-6.5 0H-10M4.2 4.2l2.2 2.2M-4.2 4.2l-2.2 2.2"/>
      <path class="bm-flame" d="M0-7C3.4-3.6 4.4.2 0 4.4-4.4.2-3.4-3.6 0-7Z"/><circle class="bm-core" r="1.3"/></g>
    <path class="bm-burst" d="${BURST}"/>
  </svg>`;
  const E = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  // only the bomb and its time; the buttons (tools: [[action, title]]) show on hover
  function build(b, tools) {
    defs();
    const el = document.createElement('div');
    el.className = 'bm'; el.setAttribute('role', 'timer'); el.dataset.id = b.id;
    el.innerHTML = '<div class="bm-face bm-hit">' + picture(String(b.id).replace(/[^\w-]/g, '')) + '<b class="bm-time"></b></div>'
      + '<div class="bm-tools bm-hit"><span class="bm-title"></span><div class="bm-act">'
      + tools.map(([a, title]) => '<button type="button" data-a="' + a + '" title="' + E(title) + '" aria-label="' + E(title) + '">' + (a === 'more' ? '+5' : IC[a === 'done' ? 'check' : a] || '') + '</button>').join('') + '</div></div>';
    const q = s => el.querySelector(s);
    return { el, P: { time: q('.bm-time'), title: q('.bm-title'), mask: q('.bm-mpath'), spark: q('.bm-spark'), pause: q('[data-a=pause]'), len: 0 } };
  }
  function draw(el, P, b, hint) {
    const ms = left(b), r = Math.max(0, Math.min(1, ms / b.total)), cl = el.classList;
    for (const s of ['run', 'pause', 'boom', 'defused']) cl.toggle('st-' + s, b.state === s);
    cl.toggle('hot', b.state === 'run' && ms <= 10000);
    const time = b.state === 'boom' ? 'Time’s up' : b.state === 'defused' ? 'Defused' : clock(ms);
    if (P.time.textContent !== time) P.time.textContent = time;
    if (P.title.textContent !== b.title) { P.title.textContent = b.title; el.title = b.title + (hint ? '\n\n' + hint : ''); }
    if (P.pause) { const p = b.state === 'pause'; if (P.pause.dataset.p !== String(p)) { P.pause.dataset.p = p; P.pause.innerHTML = p ? IC.play : IC.pause; P.pause.title = p ? 'Keep burning' : 'Hold the fuse'; } }
    // the fuse burns from its far end towards the bomb: what is left of it is as long as the time that is left
    if (!P.len) P.len = P.mask.getTotalLength() || 60;
    const l = Math.max(0.01, P.len * r);
    P.mask.setAttribute('stroke-dasharray', l.toFixed(2) + ' ' + (P.len + 20));
    const pt = P.mask.getPointAtLength(l);
    P.spark.setAttribute('transform', 'translate(' + pt.x.toFixed(2) + ' ' + pt.y.toFixed(2) + ')');
  }
  function blast(el) { el.classList.remove('blast'); void el.offsetWidth; el.classList.add('blast'); setTimeout(() => el.classList.remove('blast'), 1100); }
  return { build, draw, blast, left, clock, IC };
})();
